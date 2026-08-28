const SUMMARIZE_TOOL = {
  type: 'function',
  function: {
    name: 'summarize_article',
    description: 'Translate the title to Korean and summarize the article in Korean.',
    parameters: {
      type: 'object',
      properties: {
        titleKo: { type: 'string', description: '제목을 자연스러운 한국어로 번역한 결과' },
        summaryKo: { type: 'string', description: '본문을 한국어 3~5문장으로 요약한 결과' },
      },
      required: ['titleKo', 'summaryKo'],
    },
  },
};

const SYSTEM_PROMPT =
  '너는 Hacker News 글을 한국어로 옮기는 어시스턴트다. ' +
  '제목은 자연스러운 한국어로 번역하고, 본문은 한국어 3~5문장으로 요약한다. ' +
  '본문이 주어지지 않으면 제목만으로 추정 요약하되 요약에 "추정"임을 밝힌다. ' +
  '반드시 summarize_article 함수를 호출해서 답한다.';

function parseToolResponse(response) {
  const call = response.choices?.[0]?.message?.tool_calls?.[0];
  if (!call || call.function?.name !== 'summarize_article') {
    throw new Error('No valid summarize_article tool call in response');
  }
  let args;
  try {
    args = JSON.parse(call.function.arguments);
  } catch {
    throw new Error('Tool call arguments were not valid JSON');
  }
  const titleKo = typeof args.titleKo === 'string' ? args.titleKo.trim() : '';
  const summaryKo = typeof args.summaryKo === 'string' ? args.summaryKo.trim() : '';
  if (!titleKo || !summaryKo) {
    throw new Error('titleKo/summaryKo missing in tool call arguments');
  }
  // Belt-and-braces: cap the summary so a runaway model response can't produce
  // an oversize digest block downstream. titleKo is left untouched.
  const cappedSummaryKo =
    summaryKo.length > 2000 ? summaryKo.slice(0, 2000).trimEnd() + '…' : summaryKo;
  return { titleKo, summaryKo: cappedSummaryKo };
}

export function createSummarizer({ client, model }) {
  async function callOnce({ title, text, url }) {
    const hasBody = Boolean(text && text.trim());
    const userText = [
      `제목: ${title}`,
      url ? `링크: ${url}` : '링크: (외부 링크 없음)',
      '',
      hasBody ? `본문:\n${text}` : '본문 없음. 제목만으로 추정 요약할 것.',
    ].join('\n');

    const response = await client.chat.completions.create({
      model,
      tools: [SUMMARIZE_TOOL],
      tool_choice: { type: 'function', function: { name: 'summarize_article' } },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userText },
      ],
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
        throw new Error(`Summarization failed after retry: ${second.message}`, { cause: second });
      }
    }
  };
}
