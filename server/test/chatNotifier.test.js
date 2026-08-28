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

test('throws when webhookUrl is missing', () => {
  assert.throws(() => createChatNotifier({}), /webhookUrl/);
});

test('empty items: no request, returns sent 0', async () => {
  let called = 0;
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ success: true }) }; },
    now: NOW,
  });
  assert.deepEqual(await notifier.sendDigest([]), { sent: 0, messages: 0 });
  assert.equal(called, 0);
});

test('posts urlencoded payload and returns counts', async () => {
  const seen = [];
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async (url, opts) => {
      seen.push({ url, opts });
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    },
    now: NOW,
  });
  const res = await notifier.sendDigest([item(), item({ hnUrl: 'https://news.ycombinator.com/item?id=2' })]);
  assert.deepEqual(res, { sent: 2, messages: 1 });
  assert.equal(seen[0].url, 'https://hook');
  assert.equal(seen[0].opts.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.match(seen[0].opts.body, /^payload=/);
  const decoded = JSON.parse(decodeURIComponent(seen[0].opts.body.slice('payload='.length)));
  assert.match(decoded.text, /Hacker News 신규 2건/);
});

test('throws on non-ok HTTP response', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}) }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /502/);
});

test('throws when body reports success:false', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: false, error: { code: 404 } }) }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /success:false/);
});
