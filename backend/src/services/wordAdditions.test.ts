import test from 'node:test';
import assert from 'node:assert/strict';

const helper = new URL('../../../frontend/src/lib/wordAdditions.ts', import.meta.url);
const { countWordAdditions } = await import(helper.href);

test('additions use creation dates across UTC day boundaries regardless of reviews', () => {
  assert.deepEqual(countWordAdditions([
    { createdAt: new Date('2026-01-01T00:10:00+02:00'), status: 'known' },
    { createdAt: new Date('2025-12-31T23:59:59Z'), status: 'new' },
    { createdAt: new Date('2026-01-01T00:00:00Z'), status: 'problem' },
  ]), [{ date: '2025-12-31', count: 2 }, { date: '2026-01-01', count: 1 }]);
});

test('empty and invalid records produce no additions', () => {
  assert.deepEqual(countWordAdditions([]), []);
  assert.deepEqual(countWordAdditions([{ createdAt: new Date(NaN) }]), []);
});

test('Home handles JSON timestamps and skips missing or invalid dates', () => {
  const words = JSON.parse(JSON.stringify([
    { createdAt: new Date('2026-12-12T00:00:00Z') },
    { createdAt: '2026-12-11T23:30:00-02:00' },
    { createdAt: null }, {}, { createdAt: 'invalid' },
  ]));
  assert.deepEqual(countWordAdditions(words), [{ date: '2026-12-12', count: 2 }]);
});
