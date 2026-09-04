// Anthropic Messages API backend for the summarizer. Same contract as the
// OpenAI-compatible summarizer (services/summarizer.js): a bare async function
// (input) => { titleKo, summaryKo }, retried once, throwing on the 2nd failure.

const SUMMARIZE_TOOL = {
  name: 'summarize_article',
  description: 'Translate the title to Korean and summarize the article in Korean.',
  input_schema: {
    type: 'object',
    properties: {
      titleKo: { type: 'string', description: '제목을 자연스러운 한국어로 번역한 결과' },
      summaryKo: { type: 'string', description: '본문을 한국어 3~5문장으로 요약한 결과' },
    },
    required: ['titleKo', 'summaryKo'],
  },
};

const SYSTEM_PROMPT =
  '너는 Hacker News 글을 한국어로 옮기는 어시스턴트다. ' +
  '제목은 자연스러운 한국어로 번역하고, 본문은 한국어 3~5문장으로 요약한다. ' +
  '본문이 주어지지 않으면 제목만으로 추정 요약하되 요약에 "추정"임을 밝힌다. ' +
  '반드시 summarize_article 함수를 호출해서 답한다.';

const MAX_SUMMARY_CHARS = 2000;

function parseToolResponse(response) {
  const block = (response.content || []).find(
    (b) => b.type === 'tool_use' && b.name === 'summarize_article',
  );
  if (!block) {
    throw new Error('No valid summarize_article tool_use block in response');
  }
  const args = block.input || {};
  const titleKo = typeof args.titleKo === 'string' ? args.titleKo.trim() : '';
  let summaryKo = typeof args.summaryKo === 'string' ? args.summaryKo.trim() : '';
  if (!titleKo || !summaryKo) {
    throw new Error('titleKo/summaryKo missing in tool_use input');
  }
  if (summaryKo.length > MAX_SUMMARY_CHARS) {
    summaryKo = summaryKo.slice(0, MAX_SUMMARY_CHARS).trimEnd() + '…';
  }
  return { titleKo, summaryKo };
}

export function createAnthropicSummarizer({ client, model }) {
  async function callOnce({ title, text, url }) {
    const hasBody = Boolean(text && text.trim());
    const userText = [
      `제목: ${title}`,
      url ? `링크: ${url}` : '링크: (외부 링크 없음)',
      '',
      hasBody ? `본문:\n${text}` : '본문 없음. 제목만으로 추정 요약할 것.',
    ].join('\n');

    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      tools: [SUMMARIZE_TOOL],
      tool_choice: { type: 'tool', name: 'summarize_article' },
      messages: [{ role: 'user', content: userText }],
    });
    return parseToolResponse(response);
  }

  return async function summarize(input) {
    try {
      return await callOnce(input);
    } catch (first) {
      try {
        return await callOnce(input);
      } catch (second) {
        throw new Error(
          `Anthropic summarization failed after retry: ${second.message}`,
          { cause: second },
        );
      }
    }
  };
}
