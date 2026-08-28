import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapLimit } from '../src/util/pLimit.js';

test('mapLimit preserves input order', async () => {
  const out = await mapLimit([1, 2, 3, 4], 2, async (n) => n * 10);
  assert.deepEqual(out, [10, 20, 30, 40]);
});

test('mapLimit never exceeds the concurrency cap', async () => {
  let active = 0;
  let peak = 0;
  await mapLimit([...Array(10).keys()], 3, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
  });
  assert.ok(peak <= 3, `peak concurrency ${peak} exceeded 3`);
});

test('mapLimit handles empty input', async () => {
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
});
