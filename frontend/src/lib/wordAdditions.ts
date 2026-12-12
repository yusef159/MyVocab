// API responses contain ISO strings, while locally created words can carry Dates.
type WordCreation = { createdAt?: string | Date | null };

export function countWordAdditions(words: WordCreation[]) {
  const counts = new Map<string, number>();
  for (const { createdAt } of words) {
    const timestamp = typeof createdAt === 'string' ? new Date(createdAt) : createdAt;
    if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) continue;
    // Match the UTC calendar used by the Home charts.
    const date = timestamp.toISOString().slice(0, 10);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return Array.from(counts, ([date, count]) => ({ date, count }));
}
