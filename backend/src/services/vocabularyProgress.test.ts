import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Database from 'better-sqlite3';
import { addWord, getNewWordsLearned, getVocabularyProgress, initDatabase, recordReview, updateWordReviewCounts } from '../db/index.js';

test('vocabulary progress counts each first review for the selected cohort on its review date', () => {
  initDatabase();
  const connection = new Database(process.env.DB_PATH!);
  try {
    const setCreatedAt = connection.prepare('UPDATE words SET created_at = ? WHERE id = ?');
    const add = (date: string) => {
      const { id } = addWord({ english: randomUUID(), arabicMeanings: [], exampleSentences: [] });
      assert.ok(id);
      setCreatedAt.run(date, id);
      return id;
    };
    const insertReview = connection.prepare(
      'INSERT INTO word_review_events (id, word_id, result, delta, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const olderWord = add('2025-12-30T10:00:00.000Z');
    const reviewedWord = add('2026-01-02T10:00:00.000Z');
    const laterReview = add('2026-01-02T11:00:00.000Z');
    add('2026-01-03T10:00:00.000Z');
    insertReview.run(randomUUID(), olderWord, 'known', 1, '2026-01-03T10:00:00.000Z');
    insertReview.run(randomUUID(), reviewedWord, 'problem', -1, '2026-01-04T10:00:00.000Z');
    insertReview.run(randomUUID(), reviewedWord, 'known', 1, '2026-01-05T10:00:00.000Z');
    insertReview.run(randomUUID(), laterReview, 'known', 1, '2026-01-07T10:00:00.000Z');

    const recentActivity = [
      { date: '2026-01-02', added: 2, reviewed: 0 },
      { date: '2026-01-03', added: 1, reviewed: 0 },
      { date: '2026-01-04', added: 0, reviewed: 1 },
    ];
    assert.deepEqual(getVocabularyProgress('2026-01-01', '2026-01-06'), recentActivity);
    assert.deepEqual(getVocabularyProgress(null, '2026-01-06'), [
      { date: '2025-12-30', added: 1, reviewed: 0 },
      recentActivity[0],
      { date: '2026-01-03', added: 1, reviewed: 1 },
      recentActivity[2],
    ]);
    assert.deepEqual(getVocabularyProgress('2026-01-07', '2026-01-08'), []);

    assert.deepEqual(getNewWordsLearned('2026-01-01', '2026-01-06'), [
      { date: '2026-01-03', count: 1 },
      { date: '2026-01-04', count: 1 },
    ]);
    assert.deepEqual(getNewWordsLearned('2026-01-05', '2026-01-06'), []);
    assert.deepEqual(getNewWordsLearned('2026-01-07', '2026-01-08'), [{ date: '2026-01-07', count: 1 }]);
  } finally {
    connection.close();
  }
});

test('new words learned counts saved flashcard answers once for either result', () => {
  initDatabase();
  const add = () => addWord({ english: randomUUID(), arabicMeanings: [], exampleSentences: [] }).id!;
  const known = add();
  const problem = add();
  const edited = add();
  updateWordReviewCounts(edited, 4, 0);

  const knownReview = randomUUID();
  recordReview(known, 'known', knownReview);
  recordReview(known, 'known', knownReview);
  recordReview(problem, 'problem', randomUUID());
  recordReview(problem, 'known', randomUUID());

  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(getNewWordsLearned(today, today), [{ date: today, count: 2 }]);
});
