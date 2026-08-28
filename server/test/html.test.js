import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, truncate } from '../src/util/html.js';

test('htmlToText strips tags and collapses whitespace', () => {
  assert.equal(htmlToText('<p>Hello   <b>world</b></p>\n<p>bye</p>'), 'Hello world bye');
});

test('htmlToText removes script and style blocks', () => {
  assert.equal(htmlToText('<style>a{}</style><p>x</p><script>alert(1)</script>'), 'x');
});

test('htmlToText decodes common entities', () => {
  assert.equal(htmlToText('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &nbsp;f'), 'a & b <c> "d" \'e\' f');
});

test('htmlToText handles null/undefined', () => {
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(undefined), '');
});

test('truncate leaves short strings untouched', () => {
  assert.equal(truncate('hello', 10), 'hello');
});

test('truncate cuts long strings and adds ellipsis', () => {
  assert.equal(truncate('abcdefghij', 5), 'abcde…');
});

test('truncate coerces nullish to empty string', () => {
  assert.equal(truncate(null, 5), '');
});
