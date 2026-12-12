import type { WeatherDay, WeatherForecast } from './types.js';

interface CacheEntry {
  data: WeatherForecast;
  expiresAt: number;
}

const weatherCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

function mapMetSymbol(symbol?: string): WeatherDay['condition'] {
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

function getFallbackWeather(locationLabel: string): WeatherForecast {
  const now = new Date();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const d1 = dayNames[(now.getDay() + 1) % 7];
  const d2 = dayNames[(now.getDay() + 2) % 7];
  const isNight = now.getHours() >= 19 || now.getHours() < 6;
  const isPlateau = /plateau|jos/i.test(locationLabel);

  return {
    currentTemp: isPlateau ? (isNight ? 17 : 24) : isNight ? 27 : 30,
    condition: isNight ? 'clear_night' : 'partly_cloudy',
    locationLabel,
    provider: 'MET Norway',
    updatedAt: now.toISOString(),
    days: isPlateau
      ? [
          { label: 'Today', condition: isNight ? 'clear_night' : 'clear_day', high: 25, low: 15 },
          { label: d1, condition: 'clear_day', high: 26, low: 16 },
          { label: d2, condition: 'partly_cloudy', high: 25, low: 15 },
        ]
      : [
          { label: 'Today', condition: isNight ? 'clear_night' : 'clear_day', high: 30, low: 25 },
          { label: d1, condition: 'clear_day', high: 31, low: 25 },
          { label: d2, condition: 'partly_cloudy', high: 31, low: 26 },
        ],
  };
}

export async function getWeatherForecast(
  lat: number,
  lon: number,
  locationLabel: string
): Promise<WeatherForecast> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, locationLabel };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SmartHotelTV/1.0 (https://github.com/smart-hotel-tv)',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`MET Norway returned ${res.status}`);
    }

    const json = (await res.json()) as {
      properties?: {
        timeseries?: Array<{
          time: string;
          data: {
            instant: { details: { air_temperature: number } };
            next_1_hours?: { summary?: { symbol_code?: string } };
            next_6_hours?: { summary?: { symbol_code?: string } };
          };
        }>;
      };
    };

    const series = json.properties?.timeseries;
    if (!series || series.length === 0) {
      throw new Error('Empty weather timeseries');
    }

    const current = series[0];
    const currentTemp = Math.round(current.data.instant.details.air_temperature);
    const currentSymbol =
      current.data.next_1_hours?.summary?.symbol_code ||
      current.data.next_6_hours?.summary?.symbol_code;

    // Group next 3 dates for high/low forecast
    const byDate = new Map<string, { temps: number[]; symbol?: string }>();
    for (const entry of series) {
      const dateKey = entry.time.slice(0, 10);
      if (!byDate.has(dateKey)) {
        if (byDate.size >= 3) break;
        byDate.set(dateKey, { temps: [], symbol: undefined });
      }
      const bucket = byDate.get(dateKey)!;
      bucket.temps.push(entry.data.instant.details.air_temperature);
      if (!bucket.symbol) {
        bucket.symbol =
          entry.data.next_6_hours?.summary?.symbol_code ||
          entry.data.next_1_hours?.summary?.symbol_code;
      }
    }

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days: WeatherDay[] = Array.from(byDate.entries()).map(([dateStr, bucket], idx) => {
      const dateObj = new Date(`${dateStr}T12:00:00Z`);
      return {
        label: idx === 0 ? 'Today' : dayNames[dateObj.getUTCDay()],
        condition: mapMetSymbol(bucket.symbol),
        high: Math.round(Math.max(...bucket.temps)),
        low: Math.round(Math.min(...bucket.temps)),
      };
    });

    const forecast: WeatherForecast = {
      currentTemp,
      condition: mapMetSymbol(currentSymbol),
      locationLabel,
      provider: 'MET Norway',
      updatedAt: new Date().toISOString(),
      days: days.length === 3 ? days : getFallbackWeather(locationLabel).days,
    };

    weatherCache.set(key, { data: forecast, expiresAt: Date.now() + CACHE_TTL_MS });
    return forecast;
  } catch {
    const fallback = getFallbackWeather(locationLabel);
    weatherCache.set(key, { data: fallback, expiresAt: Date.now() + 5 * 60 * 1000 });
    return fallback;
  }
}
