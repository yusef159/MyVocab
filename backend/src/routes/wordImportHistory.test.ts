import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { addWord, getAllWords, initDatabase, recordReview, updateWordContent } from '../db/index.js';
import dataRouter from './data.js';

const entry = (english: string) => ({
  english,
  arabicMeanings: ['معنى'],
  exampleSentences: [`The word ${english} appeared in the text.`],
  englishMeaning: 'An explanation.',
  tags: ['Reading'],
});

test('word import history undoes and redoes complete Excel and JSON batches', async () => {
  initDatabase();
  const app = express();
  app.use(express.json());
  app.use('/api/data', dataRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api/data/words`;
  const post = (path: string, body: unknown) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const history = async (): Promise<{ undo: number | null; redo: number | null }> =>
    (await fetch(base + '/import-history')).json();
  const change = (action: 'undo' | 'redo', id: number) => post('/import-history', { action, id });

  try {
    addWord(entry('original'));
    assert.deepEqual(await history(), { undo: null, redo: null });
    assert.equal((await post('/import', [entry('original'), entry('diligent')])).status, 200);
    const { undo: excelId } = await history();
    assert.ok(excelId);
    assert.equal((await post('/import-json', [entry('resilient'), entry('wary')])).status, 200);
    const { undo: jsonId } = await history();
    assert.ok(jsonId && jsonId !== excelId);
    const beforeUndo = getAllWords();

    assert.deepEqual(await (await change('undo', jsonId)).json(), { count: 2 });
    assert.equal((await change('undo', jsonId)).status, 409);
    assert.deepEqual(await history(), { undo: excelId, redo: jsonId });
    assert.deepEqual(await (await change('undo', excelId)).json(), { count: 1 });
    assert.deepEqual(getAllWords().map(word => word.english), ['original']);

    assert.deepEqual(await (await change('redo', excelId)).json(), { count: 1 });
    assert.deepEqual(await (await change('redo', jsonId)).json(), { count: 2 });
    assert.deepEqual(getAllWords(), beforeUndo);

    const resilient = getAllWords().find(word => word.english === 'resilient')!;
    updateWordContent(resilient.id, { englishMeaning: 'An edited explanation.' });
    assert.equal((await change('undo', jsonId)).status, 409);
    assert.equal(getAllWords().length, 4);
    updateWordContent(resilient.id, { englishMeaning: resilient.englishMeaning });

    assert.equal((await change('undo', jsonId)).status, 200);
    assert.equal((await post('/import-json', [entry('original')])).status, 200);
    assert.equal((await history()).redo, jsonId);
    assert.equal((await post('/import-json', [entry('steadfast')])).status, 200);
    assert.equal((await history()).redo, null);

    const { undo: newestId } = await history();
    const steadfast = getAllWords().find(word => word.english === 'steadfast')!;
    recordReview(steadfast.id, 'known', 'review-after-import');
    assert.ok(newestId);
    assert.equal((await change('undo', newestId)).status, 409);
    assert.equal(getAllWords().find(word => word.id === steadfast.id)?.correctCount, 1);
  } finally {
    server.close();
  }
});
