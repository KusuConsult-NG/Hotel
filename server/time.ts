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

/** Grace period after the checkout deadline before an automatic purge (minutes). */
export function autoCheckoutGraceMs(): number {
  const raw = Number(process.env.AUTO_CHECKOUT_GRACE_MINUTES ?? 0);
  return Number.isFinite(raw) && raw > 0 ? raw * 60 * 1000 : 0;
}
