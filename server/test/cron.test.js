import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardReentrancy, startCron } from '../src/cron.js';

const noopLogger = { info() {}, warn() {}, error() {} };

test('skips overlapping invocations', async () => {
  let running = 0;
  let runs = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const guarded = guardReentrancy(async () => {
    running += 1;
    runs += 1;
    await gate;
    running -= 1;
  }, noopLogger);

  const first = guarded();       // enters, awaits gate
  await guarded();               // should be skipped immediately
  assert.equal(running, 1);
  assert.equal(runs, 1);
  release();
  await first;

  await guarded();              // now allowed again
  assert.equal(runs, 2);
});

test('swallows task errors and logs them', async () => {
  const errors = [];
  const guarded = guardReentrancy(async () => { throw new Error('boom'); }, {
    ...noopLogger,
    error: (m) => errors.push(m),
  });
  await guarded();              // must not reject
  assert.equal(errors.length, 1);
  assert.match(errors[0], /boom/);
});

test('startCron schedules the passed task as-is (no internal guard wrap)', async () => {
  // New contract: startCron does not wrap. Caller passes an already-guarded fn.
  let calls = 0;
  const handle = startCron({ cronExpr: '* * * * * *', task: () => { calls += 1; } });
  await new Promise((r) => setTimeout(r, 1100));
  handle.stop();
  assert.ok(calls >= 1, `expected the task to fire at least once, got ${calls}`);
});
