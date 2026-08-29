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

test('fetchStoryIds returns the id array from topstories by default', async () => {
  const fetchImpl = fakeFetch([{ body: [3, 2, 1] }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchStoryIds(), [3, 2, 1]);
  assert.match(fetchImpl.calls[0], /\/topstories\.json$/);
});

test('source: "new" hits newstories, "best" hits beststories', async () => {
  const newFetch = fakeFetch([{ body: [1] }]);
  await createHnClient({ fetchImpl: newFetch, source: 'new' }).fetchStoryIds();
  assert.match(newFetch.calls[0], /\/newstories\.json$/);

  const bestFetch = fakeFetch([{ body: [1] }]);
  await createHnClient({ fetchImpl: bestFetch, source: 'best' }).fetchStoryIds();
  assert.match(bestFetch.calls[0], /\/beststories\.json$/);
});

test('an unknown source falls back to topstories', async () => {
  const fetchImpl = fakeFetch([{ body: [1] }]);
  await createHnClient({ fetchImpl, source: 'bogus' }).fetchStoryIds();
  assert.match(fetchImpl.calls[0], /\/topstories\.json$/);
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
  assert.deepEqual(await client.fetchStoryIds(), [1]);
  assert.equal(fetchImpl.calls.length, 2);
});

test('two consecutive failures throw', async () => {
  const fetchImpl = fakeFetch([new Error('a'), new Error('b')]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchStoryIds(), /failed after retry/);
});

test('non-ok HTTP status is treated as failure', async () => {
  const fetchImpl = fakeFetch([{ ok: false, status: 500 }, { ok: false, status: 500 }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchItem(1), /failed after retry/);
});

test('fetchStoryIds throws if body is not an array', async () => {
  const fetchImpl = fakeFetch([{ body: null }, { body: null }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchStoryIds(), /failed after retry/);
});
