import 'dotenv/config';
import { buildApp } from './app.js';
import { startCron } from './cron.js';
import { buildPipeline } from './wire.js';
import { logger } from './util/logger.js';

async function main() {
  const pipeline = await buildPipeline();

  const app = buildApp({ logger: true });
  const port = Number(process.env.PORT) || 9999;
  await app.listen({ port, host: '0.0.0.0' });

  const cronExpr = process.env.HN_CRON || '*/30 * * * *';
  startCron({ cronExpr, task: () => pipeline.runOnce(), logger });
  logger.info(`hacker-news-digest up on :${port}, cron "${cronExpr}"`);

  if (process.env.RUN_ON_START === 'true') {
    pipeline.runOnce().catch((err) => logger.error(`initial run failed: ${err.message}`));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
