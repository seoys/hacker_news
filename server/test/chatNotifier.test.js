import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatNotifier } from '../src/services/chatNotifier.js';

const NOW = () => new Date('2026-08-29T05:30:00Z');

function item(over = {}) {
  return {
    titleKo: '제목',
    summaryKo: '요약.',
    url: 'https://example.com/a',
    hnUrl: 'https://news.ycombinator.com/item?id=1',
    extractOk: true,
    ...over,
  };
}

const okResponse = { ok: true, status: 200, text: async () => 'ok' };

test('throws when webhookUrl is missing', () => {
  assert.throws(() => createChatNotifier({}), /webhookUrl/);
});

test('empty items: no request, returns sent 0', async () => {
  let called = 0;
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => { called += 1; return okResponse; },
    now: NOW,
  });
  assert.deepEqual(await notifier.sendDigest([]), { sent: 0, messages: 0 });
  assert.equal(called, 0);
});

test('posts JSON body and returns counts', async () => {
  const seen = [];
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async (url, opts) => {
      seen.push({ url, opts });
      return okResponse;
    },
    now: NOW,
  });
  const res = await notifier.sendDigest([item(), item({ hnUrl: 'https://news.ycombinator.com/item?id=2' })]);
  assert.deepEqual(res, { sent: 2, messages: 1 });
  assert.equal(seen[0].url, 'https://hook');
  assert.equal(seen[0].opts.headers['content-type'], 'application/json');
  const parsed = JSON.parse(seen[0].opts.body);
  assert.match(parsed.text, /Hacker News 신규 2건/);
});

test('throws on non-ok HTTP response, including the error body', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: false, status: 400, text: async () => 'invalid_payload' }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /400.*invalid_payload/);
});

test('tolerates a body that cannot be read on error', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: false, status: 500, text: async () => { throw new Error('no body'); } }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /500/);
});
