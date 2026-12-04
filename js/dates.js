const DAY_MS = 86_400_000;

/** Calendar dates are kept as strings to avoid the browser's timezone shifting them. */
export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function assertDate(value) {
  if (!isValidDate(value)) throw new TypeError(`无效日期：${String(value)}`);
  return value;
}

function dayNumber(value) {
  return Date.parse(`${assertDate(value)}T00:00:00.000Z`) / DAY_MS;
}

export function todayISO(timezone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type).value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

/** The starting calendar day counts as day one. */
export function daysTogether(start, today = todayISO()) {
  return Math.max(0, dayNumber(today) - dayNumber(start) + 1);
}

/** Negative values identify past, non-repeating dates. */
export function daysUntil(date, today = todayISO()) {
  return dayNumber(date) - dayNumber(today);
}

function occurrenceInYear(date, year) {
  const prefix = String(year).padStart(4, '0');
  const result = `${prefix}${date.slice(4)}`;
  // Celebrate leap-day anniversaries on February 28 in non-leap years.
  if (date.slice(5) === '02-29' && !isValidDate(result)) return `${prefix}-02-28`;
  return assertDate(result);
}

export function nextOccurrence(date, repeat = 'yearly', today = todayISO()) {
  assertDate(date);
  assertDate(today);
  if (repeat === 'once') return date;
  if (repeat !== 'yearly') throw new TypeError('纪念日重复方式必须为 yearly 或 once');
  // A future starting date must not recur before the event has first happened.
  if (date > today) return date;
  const year = Number(today.slice(0, 4));
  const thisYear = occurrenceInYear(date, year);
  return thisYear >= today ? thisYear : occurrenceInYear(date, year + 1);
}

export function formatDate(date) {
  assertDate(date);
  const [year, month, day] = date.split('-').map(Number);
  return `${year}年${month}月${day}日`;
}
