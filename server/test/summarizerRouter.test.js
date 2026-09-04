import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSummarizerRouter } from '../src/services/summarizerRouter.js';

const noopLogger = { info() {}, warn() {}, error() {} };

function backend(name, impl) {
  return { name, summarize: impl };
}

test('throws when no backends are given', () => {
  assert.throws(() => createSummarizerRouter({ backends: [] }), /at least one backend/);
});

test('single backend: used directly, no fallback', async () => {
  const calls = [];
  const summarize = createSummarizerRouter({
    backends: [backend('a', async (i) => { calls.push('a'); return { titleKo: i.title, summaryKo: 's' }; })],
    logger: noopLogger,
  });
  await summarize({ title: 'T1' });
  await summarize({ title: 'T2' });
  assert.deepEqual(calls, ['a', 'a']);
});

test('round-robin: primary rotates per call', async () => {
  const calls = [];
  const mk = (name) => backend(name, async () => { calls.push(name); return { titleKo: 'k', summaryKo: 's' }; });
  const summarize = createSummarizerRouter({ backends: [mk('a'), mk('b')], logger: noopLogger });
  await summarize({});
  await summarize({});
  await summarize({});
  await summarize({});
  assert.deepEqual(calls, ['a', 'b', 'a', 'b']);
});

test('fallback: on failure the next backend in rotation is used', async () => {
  const calls = [];
  const a = backend('a', async () => { calls.push('a'); throw new Error('a down'); });
  const b = backend('b', async () => { calls.push('b'); return { titleKo: 'k', summaryKo: 's' }; });
  const summarize = createSummarizerRouter({ backends: [a, b], logger: noopLogger });
  const out = await summarize({});
  assert.deepEqual(out, { titleKo: 'k', summaryKo: 's' });
  assert.deepEqual(calls, ['a', 'b']); // tried a, fell back to b
});

test('fallback the other direction when b is primary', async () => {
  const calls = [];
  const a = backend('a', async () => { calls.push('a'); return { titleKo: 'k', summaryKo: 's' }; });
  const b = backend('b', async () => { calls.push('b'); throw new Error('b down'); });
  const summarize = createSummarizerRouter({ backends: [a, b], logger: noopLogger });
  await summarize({}); // call 1 → primary a (ok)
  const out = await summarize({}); // call 2 → primary b (fails) → fall back to a
  assert.deepEqual(out, { titleKo: 'k', summaryKo: 's' });
  assert.deepEqual(calls, ['a', 'b', 'a']);
});

test('throws when every backend fails, carrying the last error', async () => {
  const a = backend('a', async () => { throw new Error('a boom'); });
  const b = backend('b', async () => { throw new Error('b boom'); });
  const summarize = createSummarizerRouter({ backends: [a, b], logger: noopLogger });
  await assert.rejects(() => summarize({}), /all summarizer backends failed: b boom/);
});

test('concurrent calls get distinct primaries', async () => {
  const calls = [];
  const mk = (name) => backend(name, async () => {
    calls.push(name);
    await new Promise((r) => setTimeout(r, 5));
    return { titleKo: 'k', summaryKo: 's' };
  });
  const summarize = createSummarizerRouter({ backends: [mk('a'), mk('b')], logger: noopLogger });
  await Promise.all([summarize({}), summarize({})]);
  assert.deepEqual([...calls].sort(), ['a', 'b']);
});
