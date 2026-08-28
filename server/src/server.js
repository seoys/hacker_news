import 'dotenv/config';
import { buildApp } from './app.js';
import { guardReentrancy, startCron } from './cron.js';
import { buildPipeline } from './wire.js';
import { logger } from './util/logger.js';

async function main() {
  const pipeline = await buildPipeline();

  const app = buildApp({ logger: true });
  const port = Number(process.env.PORT) || 9999;
  await app.listen({ port, host: '0.0.0.0' });

  const cronExpr = process.env.HN_CRON || '*/30 * * * *';
  // One shared guarded task: the cron tick and the RUN_ON_START run go through
  // the same reentrancy guard, so they can never run concurrently.
  const task = guardReentrancy(() => pipeline.runOnce(), logger);
  startCron({ cronExpr, task });
  logger.info(`hacker-news-digest up on :${port}, cron "${cronExpr}"`);

  if (process.env.RUN_ON_START === 'true') {
    // guardReentrancy swallows errors, so this never rejects; .catch is belt-and-braces.
    task().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
