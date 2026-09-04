import { connectMongo } from './db/mongo.js';
import * as models from './models/items.js';
import { createHnClient } from './services/hnClient.js';
import { createArticleExtractor } from './services/articleExtractor.js';
import { createLLMClient } from './services/llmClient.js';
import { createSummarizer } from './services/summarizer.js';
import { createAnthropicClient } from './services/anthropicClient.js';
import { createAnthropicSummarizer } from './services/anthropicSummarizer.js';
import { createSummarizerRouter } from './services/summarizerRouter.js';
import { createChatNotifier } from './services/chatNotifier.js';
import { createPipeline } from './pipeline.js';
import { logger } from './util/logger.js';

export const REQUIRED_ENV = ['MONGODB_URI', 'CHAT_WEBHOOK_HN'];

export function assertEnv() {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }
}

// Build the LLM summarizer backends from whichever providers are configured.
// Both present → the router round-robins between them and falls back on failure.
// `LLM_ONLY=openai|anthropic` restricts to a single backend (no fallback) — use
// it to isolate one provider for debugging. At least one must be configured.
function buildSummarizer() {
  const only = (process.env.LLM_ONLY || '').trim().toLowerCase();
  const want = (name) => !only || only === name;
  const backends = [];

  if (want('openai') && process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL && process.env.OPENAI_MODEL) {
    backends.push({
      name: 'openai',
      summarize: createSummarizer({
        client: createLLMClient(),
        model: process.env.OPENAI_MODEL,
      }),
    });
  }

  if (want('anthropic') && process.env.ANTHROPIC_AUTH_TOKEN && process.env.ANTHROPIC_BASE_URL && process.env.ANTHROPIC_MODEL) {
    backends.push({
      name: 'anthropic',
      summarize: createAnthropicSummarizer({
        client: createAnthropicClient(),
        model: process.env.ANTHROPIC_MODEL,
      }),
    });
  }

  if (backends.length === 0) {
    throw new Error(
      `No LLM backend configured${only ? ` for LLM_ONLY="${only}"` : ''}: set ` +
        'OPENAI_API_KEY/OPENAI_BASE_URL/OPENAI_MODEL and/or ' +
        'ANTHROPIC_AUTH_TOKEN/ANTHROPIC_BASE_URL/ANTHROPIC_MODEL',
    );
  }

  logger.info(
    `summarizer backends: ${backends.map((b) => b.name).join(' + ')}` +
      (only ? ` (LLM_ONLY=${only})` : ''),
  );
  return createSummarizerRouter({ backends, logger });
}

export async function buildPipeline() {
  assertEnv();

  // Build the summarizer first so a provider misconfig fails before touching Mongo.
  const summarizer = buildSummarizer();

  await connectMongo(process.env.MONGODB_URI, process.env.MONGODB_DB || 'hacker_news');
  await models.ensureIndexes();

  const timeoutMs = Number(process.env.FETCH_TIMEOUT_MS) || 10000;
  const maxContentChars = Number(process.env.MAX_CONTENT_CHARS) || 6000;

  return createPipeline({
    hnClient: createHnClient({ timeoutMs, source: process.env.HN_SOURCE || 'top' }),
    articleExtractor: createArticleExtractor({ timeoutMs, maxChars: maxContentChars }),
    summarizer,
    chatNotifier: createChatNotifier({ webhookUrl: process.env.CHAT_WEBHOOK_HN }),
    models,
    logger,
    batchLimit: Number(process.env.HN_BATCH_LIMIT) || 30,
    maxContentChars,
    concurrency: Number(process.env.FETCH_CONCURRENCY) || 3,
    minScore: Number(process.env.HN_MIN_SCORE) || 0,
  });
}
