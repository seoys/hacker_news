import { connectMongo } from './db/mongo.js';
import * as models from './models/items.js';
import { createHnClient } from './services/hnClient.js';
import { createArticleExtractor } from './services/articleExtractor.js';
import { createLLMClient } from './services/llmClient.js';
import { createSummarizer } from './services/summarizer.js';
import { createChatNotifier } from './services/chatNotifier.js';
import { createPipeline } from './pipeline.js';
import { logger } from './util/logger.js';

export const REQUIRED_ENV = [
  'MONGODB_URI',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'CHAT_WEBHOOK_HN',
];

export function assertEnv() {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }
}

export async function buildPipeline() {
  assertEnv();

  await connectMongo(process.env.MONGODB_URI, process.env.MONGODB_DB || 'hacker_news');
  await models.ensureIndexes();

  const timeoutMs = Number(process.env.FETCH_TIMEOUT_MS) || 10000;
  const maxContentChars = Number(process.env.MAX_CONTENT_CHARS) || 6000;

  return createPipeline({
    hnClient: createHnClient({ timeoutMs, source: process.env.HN_SOURCE || 'top' }),
    articleExtractor: createArticleExtractor({ timeoutMs, maxChars: maxContentChars }),
    summarizer: createSummarizer({ client: createLLMClient(), model: process.env.OPENAI_MODEL }),
    chatNotifier: createChatNotifier({ webhookUrl: process.env.CHAT_WEBHOOK_HN }),
    models,
    logger,
    batchLimit: Number(process.env.HN_BATCH_LIMIT) || 30,
    maxContentChars,
    concurrency: Number(process.env.FETCH_CONCURRENCY) || 3,
    minScore: Number(process.env.HN_MIN_SCORE) || 0,
  });
}
