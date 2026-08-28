import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArticleExtractor } from '../src/services/articleExtractor.js';

test('extracts and cleans article content', async () => {
  const extractImpl = async () => ({ content: '<p>Hello <b>world</b></p>', source: 'example.com' });
  const extract = createArticleExtractor({ extractImpl });
  assert.deepEqual(await extract('https://x/1'), { text: 'Hello world', siteName: 'example.com' });
});

test('truncates long content to maxChars', async () => {
  const extractImpl = async () => ({ content: '<p>' + 'a'.repeat(100) + '</p>' });
  const extract = createArticleExtractor({ extractImpl, maxChars: 10 });
  const out = await extract('https://x/2');
  assert.equal(out.text, 'a'.repeat(10) + '…');
  assert.equal(out.siteName, null);
});

test('returns null when the extractor throws', async () => {
  const extract = createArticleExtractor({ extractImpl: async () => { throw new Error('pdf'); } });
  assert.equal(await extract('https://x/3'), null);
});

test('returns null when content is empty or missing', async () => {
  assert.equal(await createArticleExtractor({ extractImpl: async () => ({ content: '' }) })('u'), null);
  assert.equal(await createArticleExtractor({ extractImpl: async () => null })('u'), null);
  assert.equal(await createArticleExtractor({ extractImpl: async () => ({ content: '<p>   </p>' }) })('u'), null);
});
