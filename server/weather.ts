import type { WeatherDay, WeatherForecast } from './types.js';

/**
 * MET Norway Locationforecast 2.0 client.
 *
 * Rules (AUD-014 / AUD-035):
 *  - Never fabricate values. If the provider has never answered for a location,
 *    return `status: 'unavailable'` with no temperatures.
 *  - If a refresh fails but an earlier live result exists, return it with
 *    `status: 'stale'` and its ORIGINAL `updatedAt`, so the TV can say
 *    "Updated hh:mm" honestly.
 *  - Bucket forecast days by the property's IANA timezone, not UTC.
 */

interface CacheEntry {
  data: WeatherForecast;
  expiresAt: number;
}

const liveCache = new Map<string, CacheEntry>();
/** Last successful forecast per key, kept for stale display after failures. */
const lastGood = new Map<string, WeatherForecast>();
/** Back-off so a failing provider is not hammered on every TV request. */
const failureBackoff = new Map<string, number>();

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FAILURE_BACKOFF_MS = 5 * 60 * 1000; // 5 minutes
/** Stale data older than this is no longer shown at all. */
const MAX_STALE_MS = 12 * 60 * 60 * 1000; // 12 hours

const USER_AGENT =
  process.env.WEATHER_USER_AGENT || 'SmartHotelTV/1.0 (+https://github.com/KusuConsult-NG/Hotel)';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (url, init) => fetch(url, init);

/** Test hook: replace the HTTP client (pass `null` to restore global fetch). */
export function __setWeatherFetch(fn: FetchLike | null): void {
  fetchImpl = fn ?? ((url, init) => fetch(url, init));
}

/** Test hook: clear all caches. */
export function __resetWeatherCache(): void {
  liveCache.clear();
  lastGood.clear();
  failureBackoff.clear();
}

export function mapMetSymbol(symbol?: string): WeatherDay['condition'] {
  if (!symbol) return 'clear_day';
  if (symbol.includes('rain') || symbol.includes('sleet') || symbol.includes('shower')) {
    return 'rain';
  }
  if (symbol.includes('cloudy') && !symbol.includes('partly')) {
    return 'cloudy';
  }
  if (symbol.includes('partly') || symbol.includes('fair')) {
    return 'partly_cloudy';
  }
  if (symbol.includes('night')) {
    return 'clear_night';
  }
  return 'clear_day';
}

function safeTimeZone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

function localDateKey(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

interface MetTimeseriesEntry {
  time: string;
  data: {
    instant: { details: { air_temperature: number } };
    next_1_hours?: { summary?: { symbol_code?: string } };
    next_6_hours?: { summary?: { symbol_code?: string } };
  };
}

/**
 * Pure parser for a MET Norway compact response. Exported for unit tests.
 * Throws when the response does not contain usable data.
 */
export function parseMetForecast(
  json: unknown,
  locationLabel: string,
  timeZone: string,
  fetchedAt: Date = new Date()
): WeatherForecast {
  const series = (json as { properties?: { timeseries?: MetTimeseriesEntry[] } })?.properties
    ?.timeseries;
  if (!Array.isArray(series) || series.length === 0) {
    throw new Error('Empty weather timeseries');
  }
  const tz = safeTimeZone(timeZone);

  const current = series[0];
  const rawTemp = current?.data?.instant?.details?.air_temperature;
  if (typeof rawTemp !== 'number' || !Number.isFinite(rawTemp)) {
    throw new Error('Weather response missing current temperature');
  }
  const currentSymbol =
    current.data.next_1_hours?.summary?.symbol_code ||
    current.data.next_6_hours?.summary?.symbol_code;

  const todayKey = localDateKey(fetchedAt.toISOString(), tz);
  const byDate = new Map<string, { temps: number[]; symbol?: string }>();
  for (const entry of series) {
    const temp = entry?.data?.instant?.details?.air_temperature;
    if (typeof temp !== 'number' || !Number.isFinite(temp)) continue;
    const dateKey = localDateKey(entry.time, tz);
    if (dateKey < todayKey) continue;
    if (!byDate.has(dateKey)) {
      if (byDate.size >= 3) break;
      byDate.set(dateKey, { temps: [], symbol: undefined });
    }
    const bucket = byDate.get(dateKey)!;
    bucket.temps.push(temp);
    if (!bucket.symbol) {
      bucket.symbol =
        entry.data.next_6_hours?.summary?.symbol_code ||
        entry.data.next_1_hours?.summary?.symbol_code;
    }
  }

  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });
  const days: WeatherDay[] = Array.from(byDate.entries()).map(([dateStr, bucket]) => ({
    date: dateStr,
    label: dateStr === todayKey ? 'Today' : weekday.format(new Date(`${dateStr}T12:00:00Z`)),
    condition: mapMetSymbol(bucket.symbol),
    high: Math.round(Math.max(...bucket.temps)),
    low: Math.round(Math.min(...bucket.temps)),
  }));

  return {
    status: 'live',
    currentTemp: Math.round(rawTemp),
    condition: mapMetSymbol(currentSymbol),
    locationLabel,
    provider: 'MET Norway',
    updatedAt: fetchedAt.toISOString(),
    timeZone: tz,
    days,
  };
}

function unavailable(locationLabel: string, timeZone: string, reason: string): WeatherForecast {
  return {
    status: 'unavailable',
    currentTemp: null,
    condition: null,
    locationLabel,
    provider: 'MET Norway',
    updatedAt: null,
    timeZone,
    days: [],
    error: reason,
  };
}

export async function getWeatherForecast(
  lat: number,
  lon: number,
  locationLabel: string,
  timeZone = 'UTC'
): Promise<WeatherForecast> {
  const tz = safeTimeZone(timeZone);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}|${tz}`;
  const now = Date.now();

  const cached = liveCache.get(key);
  if (cached && cached.expiresAt > now) {
    return { ...cached.data, locationLabel };
  }

  const fallbackFromLastGood = (reason: string): WeatherForecast => {
    const good = lastGood.get(key);
    if (good && good.updatedAt && now - new Date(good.updatedAt).getTime() <= MAX_STALE_MS) {
      return { ...good, status: 'stale', locationLabel, error: reason };
    }
    return unavailable(locationLabel, tz, reason);
  };

  const backoffUntil = failureBackoff.get(key);
  if (backoffUntil && backoffUntil > now) {
    return fallbackFromLastGood('Weather provider temporarily unreachable');
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!res.ok) {
      throw new Error(`MET Norway returned HTTP ${res.status}`);
    }
    const forecast = parseMetForecast(await res.json(), locationLabel, tz, new Date());
    liveCache.set(key, { data: forecast, expiresAt: now + CACHE_TTL_MS });
    lastGood.set(key, forecast);
    failureBackoff.delete(key);
    return forecast;
  } catch (err) {
    failureBackoff.set(key, now + FAILURE_BACKOFF_MS);
    const reason = err instanceof Error ? err.message : 'Weather fetch failed';
    return fallbackFromLastGood(reason);
  }
}
