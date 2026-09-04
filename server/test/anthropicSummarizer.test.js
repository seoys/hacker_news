import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnthropicSummarizer } from '../src/services/anthropicSummarizer.js';

function toolResponse(input) {
  return { content: [{ type: 'tool_use', name: 'summarize_article', input }] };
}

function fakeClient(scriptedResponses) {
  let i = 0;
  const calls = [];
  return {
    calls,
    messages: {
      create: async (params) => {
        calls.push(params);
        const step = scriptedResponses[Math.min(i, scriptedResponses.length - 1)];
        i += 1;
        if (step instanceof Error) throw step;
        return step;
      },
    },
  };
}

test('returns trimmed titleKo and summaryKo from the tool_use block', async () => {
  const client = fakeClient([toolResponse({ titleKo: '  제목  ', summaryKo: ' 요약 ' })]);
  const summarize = createAnthropicSummarizer({ client, model: 'claude-sonnet-4-6' });
  assert.deepEqual(await summarize({ title: 'T', text: 'body', url: 'https://x' }), {
    titleKo: '제목',
    summaryKo: '요약',
  });
});

test('offers the summarize_article tool with tool_choice auto', async () => {
  const client = fakeClient([toolResponse({ titleKo: 'a', summaryKo: 'b' })]);
  await createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: '', url: null });
  const p = client.calls[0];
  assert.equal(p.model, 'm');
  assert.deepEqual(p.tool_choice, { type: 'auto' });
  assert.equal(p.tools[0].name, 'summarize_article');
  assert.equal(p.messages[0].role, 'user');
  assert.ok(typeof p.max_tokens === 'number' && p.max_tokens > 0);
});

test('falls back to JSON in a text block when there is no tool_use block', async () => {
  const client = fakeClient([{ content: [{ type: 'text', text: '{"titleKo": "제목", "summaryKo": "요약"}' }] }]);
  const out = await createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.deepEqual(out, { titleKo: '제목', summaryKo: '요약' });
});

test('caps an overlong summaryKo', async () => {
  const client = fakeClient([toolResponse({ titleKo: 'k', summaryKo: 'x'.repeat(5000) })]);
  const out = await createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.ok(out.summaryKo.length <= 2001);
  assert.ok(out.summaryKo.endsWith('…'));
});

test('retries once on a bad response then throws', async () => {
  const bad = { content: [{ type: 'text', text: 'nope' }] };
  const client = fakeClient([bad, bad]);
  await assert.rejects(
    () => createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
  assert.equal(client.calls.length, 2);
});

test('retry recovers when the second call is valid', async () => {
  const client = fakeClient([new Error('502 upstream'), toolResponse({ titleKo: 'x', summaryKo: 'y' })]);
  const out = await createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.deepEqual(out, { titleKo: 'x', summaryKo: 'y' });
});

test('rejects a tool_use block with the wrong name', async () => {
  const bad = { content: [{ type: 'tool_use', name: 'other', input: {} }] };
  const client = fakeClient([bad, bad]);
  await assert.rejects(
    () => createAnthropicSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
});
