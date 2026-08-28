import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardReentrancy } from '../src/cron.js';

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
