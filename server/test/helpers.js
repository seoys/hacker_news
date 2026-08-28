import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectMongo, getDb, closeMongo } from '../src/db/mongo.js';

let mem;

export async function withTestDb() {
  const envUri = process.env.MONGODB_URI;
  let uri;
  if (typeof envUri === 'string' && envUri.length > 0) {
    uri = envUri;
  } else {
    if (!mem) {
      mem = await MongoMemoryServer.create();
    }
    uri = mem.getUri();
  }
  await connectMongo(uri, process.env.MONGODB_DB || 'hacker_news_test');
  return getDb();
}

export async function resetItems() {
  await getDb().collection('items').deleteMany({});
}

export async function teardown() {
  await closeMongo();
  if (mem) {
    await mem.stop();
    mem = undefined;
  }
}
