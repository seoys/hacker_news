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

// Schedules `task` exactly as passed — it does NOT wrap it. The caller is
// responsible for reentrancy: pass an already-guarded fn (see guardReentrancy)
// so a startup run and the first tick can share one guard.
export function startCron({ cronExpr, task }) {
  const job = cron.schedule(cronExpr, task);
  return { stop: () => job.stop() };
}
