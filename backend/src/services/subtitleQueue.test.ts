import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWord, getAllWords, initDatabase } from '../db/index.js';
import {
  addSubtitleImport, importWordList, parseSubtitleBatches, processSubtitleTask, queueView, removeQueuedWord,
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

test('imports text files without requiring subtitle timestamps', async () => {
  initDatabase();
  assert.equal(addSubtitleImport('empty.txt', 'C1', '\uFEFF\r\n  '), false);
  assert.ok(addSubtitleImport('essay.TXT', 'C1', 'Her response\r\nwas unequivocal.'));

  await processSubtitleTask(async (_instructions, input) => {
    assert.deepEqual(input, {
      minimum: 'C1',
      cues: [{ index: 0, text: 'Her response was unequivocal.' }],
    });
    return { terms: [{ english: 'unequivocal', surface: 'unequivocal', cue: 0, level: 'C1' }] };
  });

  assert.equal(queueView().imports.at(-1)?.status, 'done');
  const [{ english, excerpt, source, timestamp }] = queueView().words;
  assert.deepEqual({ english, excerpt, source, timestamp }, {
    english: 'unequivocal',
    excerpt: 'Her response was unequivocal.',
    source: 'essay.TXT',
    timestamp: '',
  });
});

test('queues a prepared list directly and generates details only for selected entries', async () => {
  initDatabase();
  addWord({ english: 'fastidious', arabicMeanings: ['دقيق'], exampleSentences: ['She was fastidious.'] });
  const analysisJobs = queueView().imports.length;
  assert.match(importWordList('words.txt', 'valid\n\tMissing term').error ?? '', /line 2/);
  assert.equal(queueView().words.some(word => word.english === 'valid'), false);
  assert.deepEqual(importWordList('words.txt', '\uFEFF1. Red herring\tThat clue was a red herring.\r\n- assiduous\nASSIDUOUS\nfastidious'), { added: 2 });
  assert.deepEqual(importWordList('duplicate.txt', 'Assiduous\nFastidious'), { added: 0 });
  assert.equal(queueView().imports.length, analysisJobs);

  const imported = queueView().words.filter(word => word.source === 'words.txt');
  assert.deepEqual(imported.map(({ english, excerpt, timestamp, level }) => ({ english, excerpt, timestamp, level })), [
    { english: 'red herring', excerpt: 'That clue was a red herring.', timestamp: '', level: undefined },
    { english: 'assiduous', excerpt: '', timestamp: '', level: undefined },
  ]);
  const requests: unknown[] = [];
  const model = async (_instructions: string, input: unknown) => {
    requests.push(input);
    return {
      arabicMeanings: ['مجتهد'],
      exampleSentences: ['Her assiduous research paid off.'],
      englishMeaningOptions: ['Showing care and persistence.'],
    };
  };
  await processSubtitleTask(model);
  assert.deepEqual(requests, []);

  assert.ok(startSubtitleSession([imported[1].id]));
  await processSubtitleTask(model);
  assert.deepEqual(requests, [{ english: 'assiduous', excerpt: undefined }]);
  const session = queueView().session!;
  const suggestion = session.current?.suggestion;
  assert.deepEqual(suggestion?.exampleSentences, ['Her assiduous research paid off.']);
  assert.ok(saveQueuedWord(session.id, imported[1].id, {
    arabicMeanings: suggestion!.arabicMeanings,
    exampleSentences: suggestion!.exampleSentences,
    englishMeaning: suggestion!.englishMeaningOptions[0],
  }));
  assert.equal(queueView().session?.remaining, 0);
  assert.ok(queueView().words.some(word => word.id === imported[0].id));
});
