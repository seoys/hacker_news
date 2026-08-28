import { getDb } from '../db/mongo.js';

const COLLECTION = 'items';
const MAX_RETRY = 3;

function col() {
  return getDb().collection(COLLECTION);
}

export async function ensureIndexes() {
  await col().createIndex({ status: 1 });
  await col().createIndex({ firstSeenAt: -1 });
}

export async function selectToProcess(newestIds, limit) {
  const ids = newestIds.map(Number).filter((n) => Number.isInteger(n));
  const existing = await col()
    .find({ _id: { $in: ids } }, { projection: { _id: 1, status: 1, retryCount: 1 } })
    .toArray();
  const byId = new Map(existing.map((d) => [d._id, d]));
  const eligible = ids.filter((id) => {
    const d = byId.get(id);
    if (!d) return true;
    return d.status === 'failed' && (d.retryCount ?? 0) < MAX_RETRY;
  });
  eligible.sort((a, b) => a - b);
  return eligible.slice(0, limit);
}

export async function upsertSummarized(f) {
  const now = new Date();
  await col().updateOne(
    { _id: f.hnId },
    {
      $set: {
        hnId: f.hnId,
        type: f.type,
        title: f.title,
        titleKo: f.titleKo,
        summaryKo: f.summaryKo,
        url: f.url,
        by: f.by,
        time: f.time,
        hnUrl: f.hnUrl,
        extractOk: f.extractOk,
        status: 'summarized',
        error: null,
        retryCount: 0,
        processedAt: now,
      },
      $setOnInsert: { firstSeenAt: now },
    },
    { upsert: true },
  );
}

export async function markFailed(hnId, errorMessage) {
  const now = new Date();
  const existing = await col().findOne({ _id: hnId }, { projection: { retryCount: 1 } });
  const retryCount = (existing?.retryCount ?? 0) + 1;
  await col().updateOne(
    { _id: hnId },
    {
      $set: {
        hnId,
        status: retryCount >= MAX_RETRY ? 'dead' : 'failed',
        error: errorMessage,
        retryCount,
      },
      $setOnInsert: { firstSeenAt: now },
    },
    { upsert: true },
  );
}

export async function listPending() {
  return col().find({ status: 'summarized' }).sort({ _id: 1 }).toArray();
}

export async function markSent(hnIds) {
  if (!hnIds.length) return;
  await col().updateMany(
    { _id: { $in: hnIds } },
    { $set: { status: 'sent', sentAt: new Date() } },
  );
}
