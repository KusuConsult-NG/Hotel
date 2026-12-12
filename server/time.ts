/**
 * Timezone helpers shared by the screen-priority engine, the scheduler and tests.
 * Implemented with Intl only (no external tz library).
 */

const DEFAULT_CHECKOUT_TIME = '11:00 AM';

/** Parse "11:00 AM", "11 AM", "12:30 pm", "11:00" or "23:15" into minutes after midnight. */
export function parseCheckoutTime(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const s = String(raw).trim().toUpperCase();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3];
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (hours === 12) hours = 0;
    if (meridiem === 'PM') hours += 12;
  } else if (hours > 23) {
    return null;
  }
  return hours * 60 + minutes;
}

function safeTimeZone(tz: string | undefined | null): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function tzOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Convert a wall-clock time in `timeZone` to an absolute Date. */
export function zonedWallTimeToInstant(
  dateStr: string,
  minutesAfterMidnight: number,
  timeZone: string
): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return null;
  const tz = safeTimeZone(timeZone);
  const naiveUtc = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Math.floor(minutesAfterMidnight / 60),
    minutesAfterMidnight % 60
  );
  if (Number.isNaN(naiveUtc)) return null;
  // Two passes handle DST transitions correctly for all but the skipped hour.
  let guess = naiveUtc - tzOffsetMs(new Date(naiveUtc), tz);
  guess = naiveUtc - tzOffsetMs(new Date(guess), tz);
  return new Date(guess);
}

/**
 * Absolute checkout deadline for a stay: checkout date + checkout time, in the
 * property timezone. Falls back to the property default time, then 11:00 AM.
 */
export function computeCheckoutDeadline(
  checkOutDate: string | undefined | null,
  checkoutTime: string | undefined | null,
  timeZone: string | undefined | null,
  defaultCheckoutTime?: string
): Date | null {
  if (!checkOutDate) return null;
  const minutes =
    parseCheckoutTime(checkoutTime) ??
    parseCheckoutTime(defaultCheckoutTime) ??
    parseCheckoutTime(DEFAULT_CHECKOUT_TIME)!;
  return zonedWallTimeToInstant(checkOutDate, minutes, safeTimeZone(timeZone));
}

/** YYYY-MM-DD for the given instant in the timezone. */
export function localDateInZone(instant: Date, timeZone: string | undefined | null): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/**
 * Calendar date (YYYY-MM-DD) `offsetDays` after today in the property timezone. Used for
 * date-picker defaults so a property in Lagos does not get "yesterday" near midnight UTC.
 */
export function zonedDateFromToday(timeZone: string | undefined | null, offsetDays = 0, now = new Date()): string {
  const [y, m, d] = localDateInZone(now, timeZone).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

/** Grace period after the checkout deadline before an automatic purge (minutes). */
export function autoCheckoutGraceMs(): number {
  const raw = Number(process.env.AUTO_CHECKOUT_GRACE_MINUTES ?? 0);
  return Number.isFinite(raw) && raw > 0 ? raw * 60 * 1000 : 0;
}

/** Strict YYYY-MM-DD validation (rejects 2026-02-30, 'aaa', etc.). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** True when `tz` is an IANA timezone accepted by Intl. */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalise an admin-entered date-time to an absolute ISO instant.
 * - Values with an explicit zone (`Z` / `+01:00`) are taken as-is.
 * - Zoneless values (`2026-12-12T18:00` from <input type="datetime-local">) are
 *   interpreted as wall-clock time in the PROPERTY timezone (AUD-036), never the
 *   browser's or the server's.
 * Returns null for empty input; throws RangeError for unparseable input.
 */
export function normalizeZonedDateTime(value: unknown, timeZone: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  const zoneless = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(s);
  if (zoneless) {
    if (!isValidIsoDate(zoneless[1])) throw new RangeError(`Invalid date-time "${s}"`);
    const h = Number(zoneless[2]);
    const m = Number(zoneless[3]);
    if (h > 23 || m > 59) throw new RangeError(`Invalid date-time "${s}"`);
    const instant = zonedWallTimeToInstant(zoneless[1], h * 60 + m, timeZone);
    if (!instant) throw new RangeError(`Invalid date-time "${s}"`);
    return new Date(instant.getTime() + Number(zoneless[4] || 0) * 1000).toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    throw new RangeError(`Invalid date-time "${s}" (expected ISO 8601)`);
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid date-time "${s}"`);
  return new Date(ms).toISOString();
}

/** Format an instant as `YYYY-MM-DDTHH:mm` wall time in `timeZone` (for datetime-local inputs). */
export function instantToZonedInput(iso: string | undefined | null, timeZone: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone(timeZone),
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
