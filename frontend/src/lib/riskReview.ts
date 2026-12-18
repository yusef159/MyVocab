import type { RiskWord } from '../types';
import { getMasteryLevel, type MasteryLevel } from './wordMastery';

const MASTERY_SHARES = {
  learning: 50,
  familiar: 25,
  strong: 15,
  mastered: 10,
} satisfies Record<Exclude<MasteryLevel['id'], 'new'>, number>;

export function selectRiskReviewWords(words: readonly RiskWord[], size: number): RiskWord[] {
  const count = Math.min(words.length, Math.floor(size));
  if (!count || count < 0) return [];
  if (count === words.length) return [...words];

  const ranked = [...words].sort((a, b) => b.daysSinceReview / b.interval - a.daysSinceReview / a.interval);
  const groups = Object.entries(MASTERY_SHARES).map(([level, share]) => ({
    level,
    target: count * share,
    slots: 0,
    words: [] as RiskWord[],
  }));
  for (const word of ranked) {
    const level = getMasteryLevel(word.interval).id;
    groups.find(group => group.level === level)?.words.push(word);
  }

  // Give every available level a spot when the deck has room for all of them.
  const available = groups.filter(group => group.words.length > 0);
  if (count >= available.length) {
    for (const group of available) group.slots = 1;
  }

  // Allocate each remaining spot to the level furthest below its target share.
  let slotsLeft = count - groups.reduce((total, group) => total + group.slots, 0);
  while (slotsLeft > 0) {
    const next = groups.reduce((best, group) => {
      const gap = group.target - group.slots * 100;
      const bestGap = best.target - best.slots * 100;
      return gap > bestGap ? group : best;
    });
    next.slots++;
    slotsLeft--;
  }

  // Fill unused slots with the most overdue words across all levels.
  const selected = new Set(groups.flatMap(group => group.words.slice(0, group.slots)));
  for (const word of ranked) {
    if (selected.size === count) break;
    selected.add(word);
  }
  return ranked.filter(word => selected.has(word));
}
