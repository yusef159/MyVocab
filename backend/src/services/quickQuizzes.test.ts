import test from 'node:test';
import assert from 'node:assert/strict';
const helperUrl = new URL('../../../frontend/src/lib/quickQuiz.ts', import.meta.url);
const { selectQuickQuizWords } = await import(helperUrl.href);
const masteryUrl = new URL('../../../frontend/src/lib/wordMastery.ts', import.meta.url);
const { getMasteryLevel } = await import(masteryUrl.href);

function word(id: number, status: 'new' | 'known' | 'problem' = 'known', meanings = [`meaning ${id}`]) {
  return { id: String(id), english: `word ${id}`, status, arabicMeanings: meanings,
    exampleSentences: [], wrongCount: 0, correctCount: 0, streak: 0, interval: 1, createdAt: new Date() };
}

function riskWord(id: number, interval = 1, daysSinceReview = interval) {
  return { ...word(id), interval, daysSinceReview };
}

function masteryCounts(words: Array<{ interval: number }>) {
  return words.reduce<Record<string, number>>((counts, { interval }) => {
    const level = getMasteryLevel(interval).id;
    counts[level] = (counts[level] ?? 0) + 1;
    return counts;
  }, {});
}

test('at-risk quiz follows the daily goal and includes fewer words when availability is lower', () => {
  const risk = Array.from({ length: 60 }, (_, i) => riskWord(i));
  assert.equal(selectQuickQuizWords([], risk, 30).risk.length, 30);
  assert.equal(selectQuickQuizWords([], risk, 40).risk.length, 40);
  assert.deepEqual(selectQuickQuizWords([], risk.slice(0, 8), 40).risk, risk.slice(0, 8));
  assert.equal(selectQuickQuizWords([], [], 40).risk.length, 0);
});

test('a 20-card risk review takes the target mix and ranks mastered words by their own intervals', () => {
  const risk = [
    ...Array.from({ length: 25 }, (_, i) => riskWord(i, 1)),
    ...Array.from({ length: 25 }, (_, i) => riskWord(25 + i, 3)),
    ...Array.from({ length: 25 }, (_, i) => riskWord(50 + i, 6)),
    ...Array.from({ length: 22 }, (_, i) => riskWord(75 + i, 10)),
    riskWord(97, 40, 80),
    riskWord(98, 10, 30),
    riskWord(99, 12, 30),
  ];
  const selected: ReturnType<typeof riskWord>[] = selectQuickQuizWords([], risk, 20).risk;
  assert.deepEqual(masteryCounts(selected), { learning: 10, familiar: 5, strong: 3, mastered: 2 });
  assert.deepEqual(selected.filter(({ interval }) => interval >= 10).map(({ id }) => id), ['98', '99']);
  assert.equal(new Set(selected.map(({ id }) => id)).size, 20);
});

test('a risk review fills missing learning slots with the most overdue remaining words', () => {
  const risk = [
    ...Array.from({ length: 6 }, (_, i) => riskWord(i, 1)),
    ...Array.from({ length: 10 }, (_, i) => riskWord(6 + i, 3)),
    ...Array.from({ length: 10 }, (_, i) => riskWord(16 + i, 6, 12)),
    ...Array.from({ length: 10 }, (_, i) => riskWord(26 + i, 10)),
  ];
  const selected = selectQuickQuizWords([], risk, 20).risk;
  assert.deepEqual(masteryCounts(selected), { learning: 6, familiar: 5, strong: 7, mastered: 2 });
  assert.deepEqual(masteryCounts(selectQuickQuizWords([], risk, 4).risk), {
    learning: 1, familiar: 1, strong: 1, mastered: 1,
  });
});

test('problem quiz includes every problem word regardless of daily goal', () => {
  const problems = Array.from({ length: 65 }, (_, i) => word(i, 'problem'));
  assert.deepEqual(selectQuickQuizWords([...problems, word(100), word(101, 'new')], [], 30).problem, problems);
  assert.deepEqual(selectQuickQuizWords([word(1)], [], 30).problem, []);
});

