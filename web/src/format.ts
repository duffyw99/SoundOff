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
