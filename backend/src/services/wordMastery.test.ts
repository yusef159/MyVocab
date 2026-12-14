import test from 'node:test';
import assert from 'node:assert/strict';
const helperUrl = new URL('../../../frontend/src/lib/wordMastery.ts', import.meta.url);
const { getMasteryLevel, summarizeWordMastery, summarizeSessionMastery } = await import(helperUrl.href);

test('mastery levels use the stored interval at every boundary, with 10+ mastered', () => {
  for (const [count, expected] of [
    [0, 'new'], [1, 'learning'], [2, 'learning'], [3, 'familiar'], [5, 'familiar'],
    [6, 'strong'], [9, 'strong'], [10, 'mastered'], [50, 'mastered'],
  ] as const) assert.equal(getMasteryLevel(count).id, expected);
});

test('distribution counts every word exactly once using interval', () => {
  const words = [0, 1, 2, 3, 5, 6, 9, 10, 25, 100].map(interval => ({ interval }));
  const summary = summarizeWordMastery(words);
  assert.deepEqual(summary.map((level: { count: number }) => level.count), [1, 2, 2, 2, 3]);
  assert.equal(summary.reduce((total: number, level: { count: number }) => total + level.count, 0), words.length);
  assert.equal(summary.reduce((total: number, level: { percent: number }) => total + level.percent, 0), 100);
});

test('historical correct counts do not affect mastery, and a shortened interval lowers the level', () => {
  const word = { correctCount: 100, interval: 8 };
  assert.equal(getMasteryLevel(word.interval).id, 'strong');
  word.interval = 4;
  assert.equal(getMasteryLevel(word.interval).id, 'familiar');
  const summary = summarizeWordMastery([word, { correctCount: 1, interval: 10 }]);
  assert.equal(summary.find((level: { id: string }) => level.id === 'familiar').count, 1);
  assert.equal(summary.find((level: { id: string }) => level.id === 'mastered').count, 1);
});

test('an empty vocabulary produces zero counts and valid percentages', () => {
  for (const level of summarizeWordMastery([])) {
    assert.equal(level.count, 0);
    assert.equal(level.percent, 0);
  }
});

test('session summary shows vocabulary totals and counts only session promotions', () => {
  const words = [0, 0, 1, 3, 5, 5, 6, 8, 9, 12, 15].map(interval => ({ interval }));
  const summary = summarizeSessionMastery([
    { before: 0, after: 0 }, { before: 0, after: 1 },
    { before: 2, after: 3 }, { before: 3, after: 5 },
    { before: 5, after: 6 }, { before: 6, after: 12 },
    { before: 10, after: 5 },
  ], words);
  assert.deepEqual([summary.advanced, summary.unchanged, summary.dropped], [4, 2, 1]);
  assert.deepEqual(summary.levels.map((level: { count: number; gained: number }) =>
    [level.count, level.gained]), [[2, 0], [1, 1], [3, 1], [3, 1], [2, 1]]);
});

test('gains and losses at the same level remain visible separately', () => {
  const { levels } = summarizeSessionMastery([
    { before: 3, after: 6 }, { before: 6, after: 3 },
    { before: 10, after: 2 }, { before: 6, after: 12 },
  ], []);
  assert.deepEqual(levels.map(({ gained, lost }: { gained: number; lost: number }) =>
    [gained, lost]), [[0, 0], [0, 0], [0, 0], [1, 1], [1, 1]]);
});
