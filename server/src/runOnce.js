import 'dotenv/config';
import { buildPipeline } from './wire.js';
import { closeMongo } from './db/mongo.js';
import { logger } from './util/logger.js';

const pipeline = await buildPipeline();
try {
  const result = await pipeline.runOnce();
  logger.info(`once: ${JSON.stringify(result)}`);
  await closeMongo();
  process.exit(0);
} catch (err) {
  logger.error(`once failed: ${err.message}`);
  await closeMongo();
  process.exit(1);
}
