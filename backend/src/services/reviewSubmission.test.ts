import test from 'node:test';
import assert from 'node:assert/strict';
const helperUrl = new URL('../../../frontend/src/lib/reviewSubmission.ts', import.meta.url);
const { createReviewSubmission } = await import(helperUrl.href);
const quickRecallUrl = new URL('../../../frontend/src/lib/quickRecall.ts', import.meta.url);
const { createQuickRecallWindow } = await import(quickRecallUrl.href);

test('session waits for saving, blocks rapid clicks, and completes only after success', async () => {
 const submit = createReviewSubmission(); let finish!: (value: boolean) => void;
 let calls = 0; let advances = 0;
 const first = submit('word', 'known', () => { calls++; return new Promise<boolean>(r => { finish = r; }); }, () => advances++);
 assert.equal(advances, 0);
 await submit('word', 'known', async () => { calls++; return true; }, () => advances++);
 assert.equal(calls, 1);
 finish(true); await first;
 assert.equal(advances, 1);
});

test('failed save retains review ID and original answer for a safe retry', async () => {
 const submit = createReviewSubmission(); let firstId = ''; let advances = 0;
 await submit('word', 'problem', async (review: {id: string}) => { firstId = review.id; return false; }, () => advances++);
 assert.equal(advances, 0);
 await submit('word', 'known', async (review: {id: string; result: string}) => {
  assert.equal(review.id, firstId); assert.equal(review.result, 'problem'); return true;
 }, () => advances++);
 assert.equal(advances, 1);
});

test('quick recall timing expires, stops on reveal and stays fixed during a save retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const window = createQuickRecallWindow(() => now);

  window.start(3);
  now = 3000;
  const recallMs = window.finish();
  assert.equal(recallMs, 3000);
  const submit = createReviewSubmission();
  let reviewId = '';
  assert.equal(await submit('word', 'known', (review: { id: string }) => {
    reviewId = review.id;
    return Promise.resolve(false);
  }, () => assert.fail('A failed save cannot advance'), recallMs), false);

  now = 50_000;
  assert.equal(await submit('word', 'known', async (review: { id: string; recallMs?: number }) => {
    assert.equal(review.id, reviewId);
    assert.equal(review.recallMs, 3000);
    return true;
  }, () => {}), true);

  window.start(5);
  t.mock.timers.tick(5001);
  assert.equal(window.finish(), undefined);
  window.start(2);
  window.stop();
  assert.equal(window.finish(), undefined);
});
