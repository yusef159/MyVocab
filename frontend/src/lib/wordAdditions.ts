import type { Word } from '../types';

// Match the UTC calendar used by the Home charts.
export function countWordAdditions(words: Pick<Word, 'createdAt'>[]) {
  const counts = new Map<string, number>();
  for (const { createdAt } of words) {
    if (!Number.isFinite(createdAt.getTime())) continue;
    const date = createdAt.toISOString().slice(0, 10);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return Array.from(counts, ([date, count]) => ({ date, count }));
}
