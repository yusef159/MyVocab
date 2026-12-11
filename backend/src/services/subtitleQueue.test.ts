import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWord, getAllWords, initDatabase } from '../db/index.js';
import {
  addSubtitleImport, parseSubtitleBatches, processSubtitleTask, queueView, removeQueuedWord,
  saveQueuedWord, startSubtitleSession, updateQueue,
} from './subtitleQueue.js';

test('parses SRT and VTT dialogue and keeps overlap for long files', () => {
  const srt = '1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>They persevered.</i> [music]\r\n';
  assert.deepEqual(parseSubtitleBatches(srt), [[{ timestamp: '00:00:01,000', text: 'They persevered.' }]]);
  const vtt = 'WEBVTT\n\nNOTE skip this\n\n1\n00:01.000 --> 00:02.000 align:start\nWe brushed it off.';
  assert.deepEqual(parseSubtitleBatches(vtt), [[{ timestamp: '00:01.000', text: 'We brushed it off.' }]]);
  const longFile = Array.from({ length: 2400 }, (_, index) =>
    `${index}\n00:00:01,000 --> 00:00:02,000\nLine ${index}.`).join('\n\n');
  const batches = parseSubtitleBatches(longFile);
  assert.equal(batches.length, 100);
  assert.equal(batches[1][0].text, batches[0].at(-1)?.text);
  assert.equal(batches.at(-1)?.at(-1)?.text, 'Line 2399.');
});

test('retries extraction, filters duplicates, saves selected words with sticky tags and discards late results', async () => {
  initDatabase();
  addWord({ english: 'persevere', arabicMeanings: ['ثابر'], exampleSentences: ['They persevered.'] });
  const subtitle = '1\n00:00:01,000 --> 00:00:02,000\nThey persevered and were audacious and meticulous.';
  assert.ok(addSubtitleImport('show.srt', 'B2', subtitle));
  await processSubtitleTask(async () => { throw new Error('temporary failure'); });
  assert.equal(queueView().imports[0].status, 'failed');
  updateQueue(queue => { queue.imports[0].status = 'pending'; });
  const model = async () => ({ terms: [
    { english: 'Persevere', surface: 'persevered', cue: 0, level: 'B2' },
    { english: 'audacious', surface: 'audacious', cue: 0, level: 'C1' },
    { english: 'AUDACIOUS', surface: 'audacious', cue: 0, level: 'C1' },
    { english: 'meticulous', surface: 'meticulous', cue: 0, level: 'C1' },
    { english: 'unsubstantiated', surface: 'unsubstantiated', cue: 0, level: 'C2' },
  ] });
  await processSubtitleTask(model);
  assert.equal(queueView().imports[0].status, 'done');
  assert.deepEqual(queueView().words.map(word => word.english), ['audacious', 'meticulous']);
  const [first, second] = queueView().words;
  assert.ok(startSubtitleSession([first.id, second.id]));
  assert.equal(startSubtitleSession([first.id]), false);

  await processSubtitleTask(async () => ({
    arabicMeanings: ['جريء'], exampleSentences: ['An audacious plan.'], englishMeaningOptions: ['Bold.'],
  }));
  updateQueue(queue => {
    queue.session!.tags = ['dog'];
    queue.words[0].draft = { english: 'Bold and daring.' };
  });
  const session = queueView().session!;
  assert.equal(session.current?.suggestion?.exampleSentences[0], session.current?.excerpt);
  assert.deepEqual(session.current?.draft, { english: 'Bold and daring.' });
  const details = { arabicMeanings: ['جريء'], exampleSentences: ['An audacious plan.'], englishMeaning: 'Bold and daring.' };
  assert.equal(saveQueuedWord(session.id, second.id, details), false);
  assert.ok(saveQueuedWord(session.id, first.id, details));
  assert.ok(saveQueuedWord(session.id, first.id, details));
  assert.equal(queueView().session?.completed, 1);
  assert.equal(queueView().session?.current?.id, second.id);
  assert.deepEqual(queueView().session?.tags, ['dog']);
  assert.deepEqual(getAllWords().filter(word => word.english === 'audacious').map(word => word.tags), [['dog']]);

  let finish!: (value: unknown) => void;
  const generating = processSubtitleTask(() => new Promise(resolve => { finish = resolve; }));
  updateQueue(queue => removeQueuedWord(queue, second.id));
  finish({ arabicMeanings: ['دقيق'], exampleSentences: [], englishMeaningOptions: ['Very careful.'] });
  await generating;
  assert.deepEqual(queueView().words, []);
  assert.equal(queueView().session?.remaining, 0);
  assert.equal(queueView().session?.total, 1);
});
