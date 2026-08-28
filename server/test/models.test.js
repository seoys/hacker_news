import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { withTestDb, resetItems, teardown } from './helpers.js';
import {
  ensureIndexes,
  selectToProcess,
  upsertSummarized,
  markFailed,
  listPending,
  markSent,
} from '../src/models/items.js';

before(async () => {
  await withTestDb();
  await ensureIndexes();
});
beforeEach(resetItems);
after(teardown);

function baseFields(hnId) {
  return {
    hnId,
    type: 'story',
    title: `title ${hnId}`,
    titleKo: `제목 ${hnId}`,
    summaryKo: `요약 ${hnId}`,
    url: `https://example.com/${hnId}`,
    by: 'alice',
    time: 1724900000,
    hnUrl: `https://news.ycombinator.com/item?id=${hnId}`,
    extractOk: true,
  };
}

test('selectToProcess returns ids not yet in the collection, oldest first, capped', async () => {
  await upsertSummarized(baseFields(30));
  const out = await selectToProcess([50, 30, 10, 20], 2);
  assert.deepEqual(out, [10, 20]);
});

test('selectToProcess re-includes failed items with retryCount < 3', async () => {
  await markFailed(11, 'boom');   // retryCount 1 → failed
  await markFailed(12, 'boom');
  await markFailed(12, 'boom');
  await markFailed(12, 'boom');   // retryCount 3 → dead
  const out = await selectToProcess([11, 12], 10);
  assert.deepEqual(out, [11]);
});

test('upsertSummarized sets status summarized and keeps firstSeenAt stable', async () => {
  await upsertSummarized(baseFields(7));
  const first = await listPending();
  assert.equal(first.length, 1);
  assert.equal(first[0].status, 'summarized');
  const seenAt = first[0].firstSeenAt;
  await upsertSummarized({ ...baseFields(7), titleKo: '제목 7 v2' });
  const again = await listPending();
  assert.equal(again[0].titleKo, '제목 7 v2');
  assert.deepEqual(again[0].firstSeenAt, seenAt);
});

test('markFailed escalates to dead after 3 attempts', async () => {
  await markFailed(9, 'e1');
  await markFailed(9, 'e2');
  let doc = await withTestDb().then((db) => db.collection('items').findOne({ _id: 9 }));
  assert.equal(doc.status, 'failed');
  assert.equal(doc.retryCount, 2);
  await markFailed(9, 'e3');
  doc = await withTestDb().then((db) => db.collection('items').findOne({ _id: 9 }));
  assert.equal(doc.status, 'dead');
  assert.equal(doc.retryCount, 3);
});

test('listPending returns only summarized, sorted by id', async () => {
  await upsertSummarized(baseFields(40));
  await upsertSummarized(baseFields(20));
  await markFailed(99, 'x');
  const pending = await listPending();
  assert.deepEqual(pending.map((d) => d._id), [20, 40]);
});

test('markSent flips summarized items to sent', async () => {
  await upsertSummarized(baseFields(1));
  await upsertSummarized(baseFields(2));
  await markSent([1, 2]);
  assert.deepEqual(await listPending(), []);
  const doc = await withTestDb().then((db) => db.collection('items').findOne({ _id: 1 }));
  assert.equal(doc.status, 'sent');
  assert.ok(doc.sentAt instanceof Date);
});
