import OpenAI from 'openai';

// timeout: a slow/hung gateway call must fail fast so summarizerRouter can fall
// back. maxRetries 0: the summarizer wrapper already retries once — we don't want
// the SDK's default 2 retries stacked on top (6 attempts = minutes per item).
export function createLLMClient() {
  return new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
    timeout: Number(process.env.LLM_TIMEOUT_MS) || 45000,
    maxRetries: 0,
  });
}
