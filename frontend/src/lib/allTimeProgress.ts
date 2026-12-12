import type { DailyReviewCount } from '../db';

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function allTimeProgress(activity: DailyReviewCount[], today: string) {
  const rows = activity.filter(row => row.date <= today && row.count > 0);
  const first = rows.reduce((min, row) => row.date < min ? row.date : min, today);
  const start = new Date(first);
  const end = new Date(today);
  const days = (end.getTime() - start.getTime()) / 86400000 + 1;
  const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const bucketName = days <= 31 ? 'day' : months < 24 ? 'month' : 'year';
  const keyLength = { day: 10, month: 7, year: 4 }[bucketName];
  const counts = new Map<string, number>();
  let total = 0;
  for (const { date, count } of rows) {
    const key = date.slice(0, keyLength);
    counts.set(key, (counts.get(key) ?? 0) + count);
    total += count;
  }

  const cursor = new Date(start);
  if (bucketName !== 'day') cursor.setUTCDate(1);
  if (bucketName === 'year') cursor.setUTCMonth(0);
  const points = [];
  while (cursor <= end) {
    const key = cursor.toISOString().slice(0, keyLength);
    const label = bucketName === 'year' ? key : (bucketName === 'day' ? dayLabel : monthLabel).format(cursor);
    points.push({ label, count: counts.get(key) ?? 0 });
    if (bucketName === 'year') cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else if (bucketName === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  const best = points.reduce((a, b) => b.count > a.count ? b : a);
  return {
    points, total, bucketName, average: total / days, percentChange: null,
    bestLabel: total ? best.label : '—',
    periodLabel: total ? 'Since ' + start.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' }) : 'All time',
  };
}
