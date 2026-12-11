import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { getAllWords, getTags, initDatabase } from '../db/index.js';
import dataRouter from './data.js';

test('JSON word import validates the complete file before saving words', async () => {
  initDatabase();
  const app = express();
  app.use(express.json());
  app.use(dataRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const upload = (entries: unknown) => fetch(`http://127.0.0.1:${address.port}/words/import-json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entries),
  });

  try {
    const term = { english: 'red herring', arabicMeanings: ['تضليل'], exampleSentences: ['That clue was a red herring.'] };
    const invalidWords = [
      [{ ...term, english: ' ' }, /"english"/],
      [{ ...term, arabicMeanings: undefined }, /"arabicMeanings"/],
      [{ ...term, exampleSentences: [] }, /"exampleSentences"/],
      [{ ...term, english: 'cat', exampleSentences: ['A caterpillar crossed the path.'] }, /must contain "cat"/],
      [{ ...term, tags: 'Breaking Bad' }, /"tags" as an array/],
    ] as const;
    for (const [invalidWord, field] of invalidWords) {
      const response = await upload([term, invalidWord]);
      assert.equal(response.status, 400);
      const { error } = await response.json();
      assert.match(error, /^Entry 2\./);
      assert.match(error, field);
      assert.deepEqual(getAllWords(), []);
    }

    const response = await upload([
      { ...term, englishMeaning: ' Something that distracts from the real issue. ', tags: [' Breaking Bad ', 'breaking bad', 'C1'] },
      { english: "call one's bluff", arabicMeanings: ['يتحدى الادعاء'], exampleSentences: ['You can CALL ONE’S BLUFF.', 'Ask for evidence.'] },
      { ...term, tags: ['Unused'] },
    ]);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { added: 2, skipped: 1, skippedWords: ['red herring'] });
    const words = getAllWords();
    assert.equal(words.find(word => word.english === term.english)?.englishMeaning, 'Something that distracts from the real issue.');
    assert.deepEqual(words.find(word => word.english === term.english)?.tags, ['Breaking Bad', 'C1']);
    assert.deepEqual(getTags().map(tag => tag.name).sort(), ['Breaking Bad', 'C1']);
    assert.equal(words.find(word => word.english === "call one's bluff")?.englishMeaning, undefined);
  } finally {
    server.close();
  }
});
