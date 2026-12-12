import test from 'node:test';
import assert from 'node:assert/strict';

const helper = new URL('../../../frontend/src/lib/allTimeProgress.ts', import.meta.url);
const { allTimeProgress } = await import(helper.href);

test('all time includes older history, fills gaps and excludes future activity', () => {
  const result = allTimeProgress([
    { date: '2026-02-01', count: 3 },
    { date: '2023-12-31', count: 5 },
    { date: '2026-03-01', count: 8 },
  ], '2026-02-01');
  assert.equal(result.total, 8);
  assert.deepEqual(result.points.map((p: { count: number }) => p.count), [5, 0, 0, 3]);
  assert.equal(result.bestLabel, '2023');
});

test('short histories include leap days and handle month ends', () => {
  const rows = [{ date: '2024-01-31', count: 31 }];
  assert.equal(allTimeProgress(rows, '2024-03-01').average, 1);
  assert.equal(allTimeProgress(rows, '2024-03-02').points.length, 3);
  assert.equal(allTimeProgress([], '2024-03-02').total, 0);
});
