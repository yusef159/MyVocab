import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { addWord, getAllWords, initDatabase } from '../db/index.js';
import dataRouter from './data.js';

test('reading batches deduplicate, wait for review, and round-trip through backups', async () => {
  initDatabase();
  addWord({ english: 'existing', arabicMeanings: ['موجود'], exampleSentences: ['An existing record.'] });
  const app = express();
  app.use(express.json());
  app.use(dataRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  const request = (path: string, method = 'GET', body?: unknown) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  try {
    const inbox = '/reading-inbox';
    const phrase = { english: ' Take For Granted ', context: 'We take for granted the things we see each day.' };
    const batch = [phrase, { english: 'take for granted' }, { english: 'Existing' }, { english: 'dovetail' }];
    assert.equal((await request(inbox, 'POST', [phrase, { english: ' ' }])).status, 400);
    assert.deepEqual(await (await request(inbox)).json(), { entries: [] });
    const result = await request(inbox, 'POST', batch);
    assert.deepEqual(await result.json(), { added: 2, skipped: ['take for granted', 'Existing'] });
    const retry = await request(inbox, 'POST', batch);
    assert.equal((await retry.json()).added, 0);

    const { entries } = await (await request(inbox)).json();
    assert.deepEqual(entries.map((entry: { english: string }) => entry.english), ['take for granted', 'dovetail']);
    assert.equal(entries[0].context, phrase.context);
    assert.deepEqual(getAllWords().map(word => word.english), ['existing']);

    const backup = await (await request('/backup/export')).json();
    const finish = `${inbox}/${entries[0].id}/finish`;
    assert.equal((await request(finish, 'POST', { arabicMeanings: ['يعتبره أمرًا مسلّمًا به'] })).status, 400);
    const card = { arabicMeanings: ['يعتبره أمرًا مسلّمًا به'], exampleSentences: [phrase.context] };
    const saved = await (await request(finish, 'POST', card)).json();
    assert.ok(saved.id);
    assert.equal((await request(finish, 'POST', card)).status, 404);
    const word = getAllWords().find(item => item.id === saved.id);
    assert.deepEqual(word?.arabicMeanings, card.arabicMeanings);
    assert.equal(word?.status, 'new');

    assert.equal((await request(`${inbox}/${entries[1].id}`, 'DELETE')).status, 204);
    assert.deepEqual(await (await request(inbox)).json(), { entries: [] });
    assert.equal((await request('/backup/import', 'POST', backup)).status, 200);
    assert.deepEqual(await (await request(inbox)).json(), { entries });
    delete backup.readingInbox;
    assert.equal((await request('/backup/import', 'POST', backup)).status, 200);
    assert.deepEqual(await (await request(inbox)).json(), { entries: [] });
  } finally {
    server.close();
  }
});
