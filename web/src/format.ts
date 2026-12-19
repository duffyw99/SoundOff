const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5 minutes ago", "3 days ago". */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const diff = now.getTime() - Date.parse(iso);
  if (diff < MINUTE) return 'just now';
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (diff < HOUR) return plural(Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return plural(Math.floor(diff / HOUR), 'hour');
  return plural(Math.floor(diff / DAY), 'day');
}

const roundedDays = (iso: string, now: Date) => Math.round((Date.parse(iso) - now.getTime()) / DAY);

/** "12 days left", "5 hours left", "less than an hour left", "expired". */
export function timeLeft(iso: string, now: Date = new Date()): string {
  const diff = Date.parse(iso) - now.getTime();
  if (diff <= 0) return 'expired';
  if (diff < HOUR) return 'less than an hour left';
  if (diff < DAY) {
    const hours = Math.round(diff / HOUR);
    return `${hours} hour${hours === 1 ? '' : 's'} left`;
  }
  const days = roundedDays(iso, now);
  return `${days} day${days === 1 ? '' : 's'} left`;
}

/** True when a request expires within `withinDays` days (shown in red so it is not missed). */
export function endsSoon(iso: string, now: Date = new Date(), withinDays = 3): boolean {
  const diff = Date.parse(iso) - now.getTime();
  return diff > 0 && (diff < DAY || roundedDays(iso, now) <= withinDays);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** "Fri, Dec 11, 6:00 PM" in the viewer's own time zone. The year is added for other years. */
export function formatDateTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

const two = (n: number) => String(n).padStart(2, '0');

/** A date as the "YYYY-MM-DDTHH:mm" text a date-and-time field uses, in local time. */
export function toLocalInput(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Tomorrow at 6 PM local time: a sensible first suggestion for a league's start. */
export function suggestedStart(now: Date = new Date()): string {
  const start = new Date(now);
  start.setDate(start.getDate() + 1);
  start.setHours(18, 0, 0, 0);
  return toLocalInput(start);
}
