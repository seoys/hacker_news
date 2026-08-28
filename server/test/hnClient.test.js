import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHnClient } from '../src/services/hnClient.js';

function fakeFetch(script) {
  let i = 0;
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const step = script[Math.min(i, script.length - 1)];
    i += 1;
    if (step instanceof Error) throw step;
    return {
      ok: step.ok !== false,
      status: step.status ?? 200,
      json: async () => step.body,
    };
  };
  fn.calls = calls;
  return fn;
}

test('fetchNewestIds returns the id array', async () => {
  const fetchImpl = fakeFetch([{ body: [3, 2, 1] }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchNewestIds(), [3, 2, 1]);
  assert.match(fetchImpl.calls[0], /\/newstories\.json$/);
});

test('fetchItem hits the item endpoint', async () => {
  const fetchImpl = fakeFetch([{ body: { id: 42, type: 'story' } }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchItem(42), { id: 42, type: 'story' });
  assert.match(fetchImpl.calls[0], /\/item\/42\.json$/);
});

test('a failing request is retried once then succeeds', async () => {
  const fetchImpl = fakeFetch([new Error('network'), { body: [1] }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchNewestIds(), [1]);
  assert.equal(fetchImpl.calls.length, 2);
});

test('two consecutive failures throw', async () => {
  const fetchImpl = fakeFetch([new Error('a'), new Error('b')]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchNewestIds(), /failed after retry/);
});

test('non-ok HTTP status is treated as failure', async () => {
  const fetchImpl = fakeFetch([{ ok: false, status: 500 }, { ok: false, status: 500 }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchItem(1), /failed after retry/);
});

test('fetchNewestIds throws if body is not an array', async () => {
  const fetchImpl = fakeFetch([{ body: null }, { body: null }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchNewestIds(), /failed after retry/);
});
