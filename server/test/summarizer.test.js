import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSummarizer } from '../src/services/summarizer.js';

function toolResponse(argsJson) {
  return {
    choices: [
      { message: { tool_calls: [{ function: { name: 'summarize_article', arguments: argsJson } }] } },
    ],
  };
}

function fakeClient(scriptedResponses) {
  let i = 0;
  const calls = [];
  return {
    calls,
    chat: {
      completions: {
        create: async (params) => {
          calls.push(params);
          const step = scriptedResponses[Math.min(i, scriptedResponses.length - 1)];
          i += 1;
          if (step instanceof Error) throw step;
          return step;
        },
      },
    },
  };
}

test('returns trimmed titleKo and summaryKo from the tool call', async () => {
  const client = fakeClient([toolResponse(JSON.stringify({ titleKo: '  제목  ', summaryKo: ' 요약 ' }))]);
  const summarize = createSummarizer({ client, model: 'm' });
  const out = await summarize({ title: 'T', text: 'body', url: 'https://x' });
  assert.deepEqual(out, { titleKo: '제목', summaryKo: '요약' });
});

test('offers the summarize_article tool with tool_choice auto', async () => {
  const client = fakeClient([toolResponse(JSON.stringify({ titleKo: 'a', summaryKo: 'b' }))]);
  await createSummarizer({ client, model: 'm' })({ title: 'T', text: '', url: null });
  const params = client.calls[0];
  assert.equal(params.model, 'm');
  assert.equal(params.tool_choice, 'auto');
  assert.equal(params.tools[0].function.name, 'summarize_article');
});

test('falls back to JSON in message content when there is no tool call', async () => {
  const textResponse = {
    choices: [{ message: { content: '여기 결과입니다:\n```json\n{"titleKo":"제목","summaryKo":"요약"}\n```' } }],
  };
  const client = fakeClient([textResponse]);
  const out = await createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.deepEqual(out, { titleKo: '제목', summaryKo: '요약' });
});

test('retries once on invalid JSON then throws', async () => {
  const client = fakeClient([toolResponse('not json'), toolResponse('still not json')]);
  await assert.rejects(
    () => createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
  assert.equal(client.calls.length, 2);
});

test('retry recovers when the second call is valid', async () => {
  const client = fakeClient([new Error('rate limit'), toolResponse(JSON.stringify({ titleKo: 'x', summaryKo: 'y' }))]);
  const out = await createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.deepEqual(out, { titleKo: 'x', summaryKo: 'y' });
});

test('rejects a response with the wrong tool name', async () => {
  const bad = { choices: [{ message: { tool_calls: [{ function: { name: 'other', arguments: '{}' } }] } }] };
  const client = fakeClient([bad, bad]);
  await assert.rejects(
    () => createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
});
