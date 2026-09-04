import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPipeline } from '../src/pipeline.js';

const noopLogger = { info() {}, warn() {}, error() {} };

function fakeModels() {
  const store = new Map();
  return {
    store,
    async selectToProcess(ids, limit) {
      return ids
        .filter((id) => {
          const d = store.get(id);
          return !d || (d.status === 'failed' && (d.retryCount ?? 0) < 3);
        })
        .sort((a, b) => a - b)
        .slice(0, limit);
    },
    async upsertSummarized(f) {
      store.set(f.hnId, { ...f, _id: f.hnId, status: 'summarized' });
    },
    async markFailed(id, msg) {
      const d = store.get(id) ?? { _id: id, retryCount: 0 };
      d.retryCount = (d.retryCount ?? 0) + 1;
      d.status = d.retryCount >= 3 ? 'dead' : 'failed';
      d.error = msg;
      store.set(id, d);
    },
    async listPending() {
      return [...store.values()].filter((d) => d.status === 'summarized').sort((a, b) => a._id - b._id);
    },
    async markSent(ids) {
      for (const id of ids) {
        const d = store.get(id);
        if (d) d.status = 'sent';
      }
    },
  };
}

function baseDeps(over = {}) {
  return {
    hnClient: {
      fetchStoryIds: async () => [1, 2],
      fetchItem: async (id) => ({ id, type: 'story', title: `T${id}`, url: `https://x/${id}`, by: 'a', time: 1 }),
    },
    articleExtractor: async () => ({ text: 'body', siteName: 'x' }),
    summarizer: async ({ title }) => ({ titleKo: `번역 ${title}`, summaryKo: '요약' }),
    chatNotifier: {
      calls: [],
      async sendDigest(items) {
        this.calls.push(items);
        return { sent: items.length, messages: 1 };
      },
    },
    models: fakeModels(),
    logger: noopLogger,
    batchLimit: 30,
    concurrency: 2,
    ...over,
  };
}

test('happy path: summarizes all, sends one digest, marks sent', async () => {
  const deps = baseDeps();
  const res = await createPipeline(deps).runOnce();
  assert.deepEqual(res, { processed: 2, sent: 2, failed: 0, aborted: false });
  assert.equal(deps.chatNotifier.calls.length, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 2);
  assert.deepEqual(await deps.models.listPending(), []); // all flipped to sent
});

test('non-story items are skipped', async () => {
  const deps = baseDeps({
    hnClient: {
      fetchStoryIds: async () => [1, 2],
      fetchItem: async (id) => (id === 1
        ? { id: 1, type: 'comment' }
        : { id: 2, type: 'story', title: 'T2', url: 'https://x/2' }),
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 1);
});

test('deleted/dead items are skipped', async () => {
  const deps = baseDeps({
    hnClient: {
      fetchStoryIds: async () => [1, 2],
      fetchItem: async (id) => (id === 1
        ? { id: 1, type: 'story', deleted: true }
        : { id: 2, type: 'story', title: 'T2', url: 'https://x/2' }),
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
});

test('items below minScore are skipped without summarizing', async () => {
  const seen = [];
  const deps = baseDeps({
    minScore: 30,
    hnClient: {
      fetchStoryIds: async () => [1, 2],
      fetchItem: async (id) => ({
        id, type: 'story', title: `T${id}`, url: `https://x/${id}`,
        score: id === 1 ? 5 : 120,
      }),
    },
    summarizer: async (input) => { seen.push(input); return { titleKo: 'k', summaryKo: 's' }; },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);            // only id 2 (score 120)
  assert.equal(res.failed, 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].title, 'T2');
  assert.equal(deps.models.store.has(1), false); // low-score item left unrecorded
  assert.equal(deps.chatNotifier.calls[0].length, 1);
});

test('minScore=0 (default) processes regardless of score', async () => {
  const deps = baseDeps({
    hnClient: {
      fetchStoryIds: async () => [1],
      fetchItem: async (id) => ({ id, type: 'story', title: `T${id}`, url: `https://x/${id}`, score: 1 }),
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
});

test('a summarizer failure marks that item failed but the run continues', async () => {
  const deps = baseDeps({
    summarizer: async ({ title }) => {
      if (title === 'T1') throw new Error('llm down');
      return { titleKo: '번역', summaryKo: '요약' };
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
  assert.equal(res.failed, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 1);
  assert.equal(deps.models.store.get(1).status, 'failed');
});

test('extract failure falls back to title-only summary with extractOk false', async () => {
  const seen = [];
  const deps = baseDeps({
    articleExtractor: async () => null,
    summarizer: async (input) => {
      seen.push(input);
      return { titleKo: '번역', summaryKo: '요약' };
    },
  });
  await createPipeline(deps).runOnce();
  assert.equal(seen[0].text, '');
  assert.equal(deps.models.store.get(1).extractOk, false);
});

test('items without url use the HN text field', async () => {
  const seen = [];
  const deps = baseDeps({
    hnClient: {
      fetchStoryIds: async () => [1],
      fetchItem: async () => ({ id: 1, type: 'story', title: 'Ask HN', url: undefined, text: '<p>hello <b>there</b></p>' }),
    },
    summarizer: async (input) => { seen.push(input); return { titleKo: 'k', summaryKo: 's' }; },
  });
  await createPipeline(deps).runOnce();
  assert.equal(seen[0].text, 'hello there');
  assert.equal(seen[0].url, null);
});

test('fetchStoryIds failure aborts without side effects', async () => {
  const deps = baseDeps({
    hnClient: { fetchStoryIds: async () => { throw new Error('offline'); }, fetchItem: async () => ({}) },
  });
  const res = await createPipeline(deps).runOnce();
  assert.deepEqual(res, { processed: 0, sent: 0, failed: 0, aborted: true });
  assert.equal(deps.chatNotifier.calls.length, 0);
});

test('digest send failure leaves items summarized (retried next run)', async () => {
  const deps = baseDeps({
    chatNotifier: {
      calls: [],
      async sendDigest(items) { this.calls.push(items); throw new Error('webhook 500'); },
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 2);
  assert.equal(res.sent, 0);
  assert.equal((await deps.models.listPending()).length, 2);
});

test('pending from a previous run is included in this run’s digest', async () => {
  const deps = baseDeps();
  deps.models.store.set(99, { _id: 99, hnId: 99, status: 'summarized', titleKo: 'old', summaryKo: 's', url: null, hnUrl: 'h', extractOk: true });
  await createPipeline(deps).runOnce();
  const sentItems = deps.chatNotifier.calls[0].map((d) => d._id).sort((a, b) => a - b);
  assert.deepEqual(sentItems, [1, 2, 99]);
});
