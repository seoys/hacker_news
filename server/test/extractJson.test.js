import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonObject } from '../src/util/extractJson.js';

test('parses a bare JSON object', () => {
  assert.deepEqual(extractJsonObject('{"a":1,"b":"x"}'), { a: 1, b: 'x' });
});

test('parses JSON embedded in prose', () => {
  assert.deepEqual(
    extractJsonObject('결과: {"titleKo":"제목","summaryKo":"요약"} 끝'),
    { titleKo: '제목', summaryKo: '요약' },
  );
});

test('strips a ```json fence', () => {
  assert.deepEqual(
    extractJsonObject('```json\n{"k": "v"}\n```'),
    { k: 'v' },
  );
});

test('strips a bare ``` fence', () => {
  assert.deepEqual(extractJsonObject('```\n{"k": 2}\n```'), { k: 2 });
});

test('returns null for non-strings and empty input', () => {
  assert.equal(extractJsonObject(null), null);
  assert.equal(extractJsonObject(undefined), null);
  assert.equal(extractJsonObject(''), null);
  assert.equal(extractJsonObject('no json here'), null);
});

test('returns null for malformed JSON', () => {
  assert.equal(extractJsonObject('{"a": }'), null);
});

test('returns null when the object is actually an array', () => {
  assert.equal(extractJsonObject('[1,2,3]'), null);
});
