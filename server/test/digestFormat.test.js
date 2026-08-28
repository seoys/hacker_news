import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDigest } from '../src/services/digestFormat.js';

const NOW = new Date('2026-08-29T05:30:00Z'); // KST 14:30

function item(over = {}) {
  return {
    titleKo: '번역 제목',
    summaryKo: '한국어 요약.',
    url: 'https://www.example.com/post',
    hnUrl: 'https://news.ycombinator.com/item?id=1',
    extractOk: true,
    ...over,
  };
}

test('empty items produce no messages', () => {
  assert.deepEqual(formatDigest([], NOW), []);
});

test('single item: one message with KST header and link markup', () => {
  const [msg, ...rest] = formatDigest([item()], NOW);
  assert.equal(rest.length, 0);
  assert.match(msg, /^📰 \*\*Hacker News 신규 1건\*\* · 2026-08-29 14:30/);
  assert.match(msg, /\*\*1\. 번역 제목\*\*/);
  assert.match(msg, /원문: <https:\/\/www\.example\.com\/post\|example\.com> · <https:\/\/news\.ycombinator\.com\/item\?id=1\|💬 HN>/);
  assert.ok(msg.includes('한국어 요약.'));
});

test('item without url shows HN-only line', () => {
  const [msg] = formatDigest([item({ url: null, hnUrl: 'https://news.ycombinator.com/item?id=9' })], NOW);
  assert.match(msg, /원문: <https:\/\/news\.ycombinator\.com\/item\?id=9\|💬 HN \(외부 링크 없음\)>/);
});

test('extractOk false appends the estimated-summary note', () => {
  const [msg] = formatDigest([item({ extractOk: false })], NOW);
  assert.match(msg, /한국어 요약\. \(제목 기반 추정 요약\)/);
});

test('splits into multiple messages when maxChars is exceeded', () => {
  const many = Array.from({ length: 6 }, (_, i) =>
    item({ titleKo: `제목 ${i}`, summaryKo: 'x'.repeat(200) }),
  );
  const msgs = formatDigest(many, NOW, { maxChars: 400 });
  assert.ok(msgs.length > 1, `expected split, got ${msgs.length}`);
  assert.match(msgs[0], /^📰/);
  assert.ok(!msgs[1].startsWith('📰'));
  assert.ok(msgs.every((m) => m.length <= 400 || m.split('\n\n').length === 2));
});

test('a single oversize block is hard-capped and never yields a header-only message', () => {
  const headerText = '📰 **Hacker News 신규 1건** · 2026-08-29 14:30';
  const msgs = formatDigest([item({ summaryKo: 'x'.repeat(5000) })], NOW, { maxChars: 400 });
  assert.ok(msgs.length >= 1);
  assert.ok(
    msgs.every((m) => m.length <= 400),
    `oversize message(s): ${msgs.map((m) => m.length).join(',')}`,
  );
  // no message is just the header (or a header-only line with no block content)
  assert.ok(msgs.every((m) => m !== headerText));
  assert.ok(msgs.every((m) => m.includes('\n')));
  assert.match(msgs[0], /^📰/); // first message still carries the header
});
