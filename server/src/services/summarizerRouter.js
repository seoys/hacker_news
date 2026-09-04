// Routes each summarize() call across multiple LLM backends:
//   - round-robin: the primary backend rotates per call (item 1 → A, item 2 → B, …)
//   - fallback:   if a backend throws, the next one(s) in rotation are tried
// With a single backend it is just that backend, no fallback.
//
// `backends`: [{ name: string, summarize: (input) => Promise<{titleKo, summaryKo}> }]

export function createSummarizerRouter({ backends, logger }) {
  if (!Array.isArray(backends) || backends.length === 0) {
    throw new Error('createSummarizerRouter: at least one backend is required');
  }
  const n = backends.length;
  let cursor = 0;

  return async function summarize(input) {
    // Snapshot the rotation for this call, then advance for the next call.
    // Both steps are synchronous (before any await), so concurrent calls each
    // get a distinct starting backend.
    const start = cursor;
    cursor = (cursor + 1) % n;
    const order = Array.from({ length: n }, (_, i) => backends[(start + i) % n]);

    let lastErr;
    for (let i = 0; i < order.length; i += 1) {
      const backend = order[i];
      try {
        return await backend.summarize(input);
      } catch (err) {
        lastErr = err;
        const more = i < order.length - 1;
        logger?.warn(
          `summarizer backend "${backend.name}" failed: ${err.message}` +
            (more ? ` — falling back to "${order[i + 1].name}"` : ' — no more backends'),
        );
      }
    }
    throw new Error(
      `all summarizer backends failed: ${lastErr?.message}`,
      { cause: lastErr },
    );
  };
}
