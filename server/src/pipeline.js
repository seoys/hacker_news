import { mapLimit } from './util/pLimit.js';
import { htmlToText } from './util/html.js';

export function createPipeline({
  hnClient,
  articleExtractor,
  summarizer,
  chatNotifier,
  models,
  logger,
  batchLimit = 30,
  maxContentChars = 6000,
  concurrency = 3,
  minScore = 0,
}) {
  async function processOne(id) {
    const item = await hnClient.fetchItem(id);
    if (!item || item.deleted || item.dead || item.type !== 'story') {
      logger.info(`skip ${id} (non-story/deleted/dead)`);
      return 'skipped';
    }
    if (minScore > 0 && (item.score ?? 0) < minScore) {
      logger.info(`skip ${id} (score ${item.score ?? 0} < ${minScore})`);
      return 'skipped';
    }

    let text = '';
    let extractOk = true;

    if (item.url) {
      const article = await articleExtractor(item.url);
      if (article && article.text) {
        text = article.text;
      } else {
        extractOk = false;
      }
    } else {
      text = htmlToText(item.text || '').slice(0, maxContentChars);
      if (!text) extractOk = false;
    }

    const { titleKo, summaryKo } = await summarizer({
      title: item.title,
      text,
      url: item.url || null,
    });

    await models.upsertSummarized({
      hnId: id,
      type: item.type,
      title: item.title,
      titleKo,
      summaryKo,
      url: item.url || null,
      by: item.by || null,
      time: item.time || null,
      hnUrl: `https://news.ycombinator.com/item?id=${id}`,
      extractOk,
    });
    return 'ok';
  }

  return {
    async runOnce() {
      let storyIds;
      try {
        storyIds = await hnClient.fetchStoryIds();
      } catch (err) {
        logger.error(`fetchStoryIds failed: ${err.message}`);
        return { processed: 0, sent: 0, failed: 0, aborted: true };
      }

      const toProcess = await models.selectToProcess(storyIds, batchLimit);
      logger.info(`storyIds=${storyIds.length} toProcess=${toProcess.length}`);

      const outcomes = await mapLimit(toProcess, concurrency, async (id) => {
        try {
          return await processOne(id);
        } catch (err) {
          logger.error(`item ${id} failed: ${err.message}`);
          await models.markFailed(id, err.message);
          return 'failed';
        }
      });

      const processed = outcomes.filter((o) => o === 'ok').length;
      const failed = outcomes.filter((o) => o === 'failed').length;

      let sent = 0;
      const pending = await models.listPending();
      if (pending.length > 0) {
        try {
          const res = await chatNotifier.sendDigest(pending);
          sent = res.sent;
          await models.markSent(pending.map((p) => p.hnId ?? p._id));
        } catch (err) {
          logger.error(`digest send failed: ${err.message}`);
        }
      }

      logger.info(`run done: processed=${processed} failed=${failed} sent=${sent}`);
      return { processed, sent, failed, aborted: false };
    },
  };
}
