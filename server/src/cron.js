import cron from 'node-cron';

export function guardReentrancy(task, logger) {
  let running = false;
  return async function guarded() {
    if (running) {
      logger.warn('previous run still in progress — skipping this tick');
      return;
    }
    running = true;
    try {
      await task();
    } catch (err) {
      logger.error(`cron task threw: ${err.message}`);
    } finally {
      running = false;
    }
  };
}

export function startCron({ cronExpr, task, logger }) {
  const job = cron.schedule(cronExpr, guardReentrancy(task, logger));
  return { stop: () => job.stop() };
}
