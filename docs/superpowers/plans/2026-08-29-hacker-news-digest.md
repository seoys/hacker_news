# Hacker News 다이제스트 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hacker News 신규 글을 30분마다 수집해 제목을 한국어로 번역하고 링크 본문을 LLM으로 한국어 요약한 뒤, 실행 회차마다 다이제스트 메시지 하나를 Synology Chat 채널로 보내는 백엔드 서비스를 만든다.

**Architecture:** `eng/server`의 `buildApp()` / `server.js` 분리 구조를 미러링한다. 순수 오케스트레이터 `pipeline.runOnce()`는 주입된 협력자(services + models)로만 동작하고, `wire.js`/`server.js`만 실제 I/O(Mongo, OpenAI 호환 LLM, webhook, 크론)를 조립한다. 크롤링은 HTML 파싱 대신 HN Firebase API를 쓴다.

**Tech Stack:** Node 22, 플레인 JS (ESM), Fastify 5, `mongodb` 6 드라이버, `openai` 4 SDK, `@extractus/article-extractor` 8, `node-cron` 3, `dotenv` 16. 테스트는 내장 `node --test` + `node:assert/strict`.

**Spec:** `hacker_news/docs/superpowers/specs/2026-08-29-hacker-news-digest-design.md`

## Global Constraints

- 런타임: Node.js `>=22`. `package.json`에 `"type": "module"`, `"engines": { "node": ">=22" }`.
- 언어: 플레인 JavaScript (ESM). TypeScript 사용 안 함. lint 스크립트 없음 (`eng` 관례).
- 테스트 러너: `node --test --test-concurrency=1`. 외부 테스트 프레임워크 추가 금지.
- 모든 서비스 팩토리는 `create<Name>({ ...deps })` 형태로 부수효과 협력자를 주입받는다. 네트워크/DB 호출을 직접 하는 코드는 `wire.js`와 `server.js`에만 둔다.
- 사용자 대면 로그·다이제스트 텍스트는 한국어.
- LLM은 **OpenAI 호환 Chat Completions**이다. Anthropic SDK 관례를 쓰지 않는다.
- 시크릿(`OPENAI_API_KEY`, `CHAT_WEBHOOK_HN`)은 `.env`(gitignore)에만. `.env.example`은 빈 값으로 커밋.
- 프로젝트 루트는 `hacker_news/`이며 그 안에서 이미 `git init` 됨. 모든 경로는 `hacker_news/` 기준. 코드/테스트/`package.json`은 `hacker_news/server/`.
- `items` 컬렉션의 `_id`는 HN 스토리 id(Number). 상태값은 `summarized` → `sent`, 실패 경로 `failed`(retryCount<3) → `dead`. `MAX_RETRY = 3`.
- 커밋 컨벤션: `[타입] 메시지` (한국어). 타입: `feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `build`. 커밋 메시지 끝에 다음 줄 추가:
  ```
  Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
  ```

---

## File Structure

`hacker_news/` 기준.

| 파일 | 책임 |
|---|---|
| `server/package.json` | 의존성, `start` / `test` / `once` 스크립트 |
| `server/.env.example` | 환경변수 템플릿 (빈 값) |
| `server/.env.test` | 테스트용 Mongo 접속 정보 (gitignore, 커밋 안 함) |
| `.gitignore`, `.dockerignore` | 무시 규칙 |
| `Dockerfile`, `docker-compose.yml` | 단일 컨테이너 배포 |
| `CLAUDE.md`, `README.md` | 프로젝트 문서 |
| `server/src/util/logger.js` | 타임스탬프 콘솔 로거 |
| `server/src/util/html.js` | `htmlToText(html)`, `truncate(str, maxChars)` |
| `server/src/util/pLimit.js` | `mapLimit(items, concurrency, iterator)` |
| `server/src/db/mongo.js` | 지연 초기화 Mongo 싱글턴 (`connectMongo` / `getDb` / `closeMongo`) |
| `server/src/models/items.js` | `items` 컬렉션 접근 + 상태 전이 |
| `server/src/services/hnClient.js` | HN Firebase API (`fetchNewestIds`, `fetchItem`) |
| `server/src/services/articleExtractor.js` | URL → 본문 텍스트 추출 (실패 시 `null`) |
| `server/src/services/llmClient.js` | OpenAI 호환 클라이언트 생성 |
| `server/src/services/summarizer.js` | 강제 tool-call로 `{ titleKo, summaryKo }` 생성 |
| `server/src/services/digestFormat.js` | `formatDigest(items, now)` → 메시지 문자열 배열 (순수) |
| `server/src/services/chatNotifier.js` | 다이제스트를 Synology Chat webhook으로 전송 |
| `server/src/cron.js` | `guardReentrancy(task, logger)`, `startCron({ cronExpr, task, logger })` |
| `server/src/pipeline.js` | `createPipeline(deps)` → `runOnce()` 오케스트레이션 |
| `server/src/app.js` | `buildApp()` → Fastify 인스턴스 (`GET /health`) |
| `server/src/wire.js` | 실제 deps 조립 → `buildPipeline()`, `assertEnv()` |
| `server/src/server.js` | 엔트리: env 검증 → `buildPipeline` → `buildApp` → listen → `startCron` |
| `server/src/runOnce.js` | 수동 1회 실행 스크립트 (`npm run once`) |
| `server/test/helpers.js` | 테스트 Mongo 연결/초기화 헬퍼 |
| `server/test/*.test.js` | 파일별 테스트 |

---

## Task 1: 프로젝트 스캐폴드

**Files:**
- Create: `hacker_news/.gitignore`
- Create: `hacker_news/.dockerignore`
- Create: `hacker_news/server/package.json`
- Create: `hacker_news/server/.env.example`
- Create: `hacker_news/server/src/util/logger.js`
- Create: `hacker_news/server/test/smoke.test.js`

**Interfaces:**
- Consumes: (없음)
- Produces:
  - `logger` (named export from `src/util/logger.js`): `{ info(msg: string): void, warn(msg: string): void, error(msg: string): void }`
  - npm 스크립트: `npm test` → `node --test --test-concurrency=1`, `npm start` → `node src/server.js`, `npm run once` → `node src/runOnce.js`

- [ ] **Step 1: `hacker_news/.gitignore` 작성**

```
node_modules/
.env
.env.*
!.env.example
*.log
.DS_Store
dist/
```

- [ ] **Step 2: `hacker_news/.dockerignore` 작성**

```
**/node_modules
.git
*.log
.env
.env.test
docs
```

- [ ] **Step 3: `hacker_news/server/package.json` 작성**

```json
{
  "name": "hacker-news-digest-server",
  "version": "0.1.0",
  "type": "module",
  "private": true,
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "start": "node src/server.js",
    "once": "node src/runOnce.js",
    "test": "node --test --test-concurrency=1"
  },
  "dependencies": {
    "@extractus/article-extractor": "^8.0.16",
    "dotenv": "^16.4.0",
    "fastify": "^5.0.0",
    "mongodb": "^6.9.0",
    "node-cron": "^3.0.3",
    "openai": "^4.68.0"
  }
}
```

- [ ] **Step 4: `hacker_news/server/.env.example` 작성**

```
MONGODB_URI=
MONGODB_DB=hacker_news
OPENAI_API_KEY=
OPENAI_BASE_URL=
OPENAI_MODEL=
CHAT_WEBHOOK_HN=
HN_CRON=*/30 * * * *
HN_BATCH_LIMIT=30
FETCH_TIMEOUT_MS=10000
MAX_CONTENT_CHARS=6000
FETCH_CONCURRENCY=3
PORT=9999
RUN_ON_START=false
```

- [ ] **Step 5: `hacker_news/server/src/util/logger.js` 작성**

```js
function ts() {
  return new Date().toISOString();
}

export const logger = {
  info: (msg) => console.log(`[${ts()}] INFO  ${msg}`),
  warn: (msg) => console.warn(`[${ts()}] WARN  ${msg}`),
  error: (msg) => console.error(`[${ts()}] ERROR ${msg}`),
};
```

- [ ] **Step 6: `hacker_news/server/test/smoke.test.js` 작성 (러너 고정용)**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logger } from '../src/util/logger.js';

test('logger has info/warn/error', () => {
  assert.equal(typeof logger.info, 'function');
  assert.equal(typeof logger.warn, 'function');
  assert.equal(typeof logger.error, 'function');
});
```

- [ ] **Step 7: 의존성 설치**

Run: `cd hacker_news/server && npm install`
Expected: `node_modules/` 생성, 에러 없음.

- [ ] **Step 8: 테스트 실행**

Run: `cd hacker_news/server && npm test`
Expected: PASS (1 test).

- [ ] **Step 9: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[chore] 서버 스캐폴드: package.json, env 템플릿, 로거

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 2: HTML 유틸 (`util/html.js`)

**Files:**
- Create: `hacker_news/server/src/util/html.js`
- Test: `hacker_news/server/test/html.test.js`

**Interfaces:**
- Consumes: (없음)
- Produces:
  - `htmlToText(html: string | null | undefined): string` — 태그 제거, 기본 엔티티 디코드, 공백 정규화
  - `truncate(str: string | null | undefined, maxChars: number): string` — 초과 시 잘라내고 `…` 추가

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/html.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, truncate } from '../src/util/html.js';

test('htmlToText strips tags and collapses whitespace', () => {
  assert.equal(htmlToText('<p>Hello   <b>world</b></p>\n<p>bye</p>'), 'Hello world bye');
});

test('htmlToText removes script and style blocks', () => {
  assert.equal(htmlToText('<style>a{}</style><p>x</p><script>alert(1)</script>'), 'x');
});

test('htmlToText decodes common entities', () => {
  assert.equal(htmlToText('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &nbsp;f'), 'a & b <c> "d" \'e\' f');
});

test('htmlToText handles null/undefined', () => {
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(undefined), '');
});

test('truncate leaves short strings untouched', () => {
  assert.equal(truncate('hello', 10), 'hello');
});

test('truncate cuts long strings and adds ellipsis', () => {
  assert.equal(truncate('abcdefghij', 5), 'abcde…');
});

test('truncate coerces nullish to empty string', () => {
  assert.equal(truncate(null, 5), '');
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/html.test.js`
Expected: FAIL (`Cannot find module '../src/util/html.js'`).

- [ ] **Step 3: 구현 — `hacker_news/server/src/util/html.js`**

```js
export function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(str, maxChars) {
  const s = String(str ?? '');
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars).trimEnd() + '…';
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/html.test.js`
Expected: PASS (7 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] HTML 텍스트 추출 유틸 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 3: 동시성 제한 유틸 (`util/pLimit.js`)

**Files:**
- Create: `hacker_news/server/src/util/pLimit.js`
- Test: `hacker_news/server/test/pLimit.test.js`

**Interfaces:**
- Consumes: (없음)
- Produces:
  - `mapLimit(items: T[], concurrency: number, iterator: (item: T, index: number) => Promise<R>): Promise<R[]>` — 결과는 입력 순서 유지, 동시에 실행되는 iterator 수는 `concurrency` 이하

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/pLimit.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapLimit } from '../src/util/pLimit.js';

test('mapLimit preserves input order', async () => {
  const out = await mapLimit([1, 2, 3, 4], 2, async (n) => n * 10);
  assert.deepEqual(out, [10, 20, 30, 40]);
});

test('mapLimit never exceeds the concurrency cap', async () => {
  let active = 0;
  let peak = 0;
  await mapLimit([...Array(10).keys()], 3, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
  });
  assert.ok(peak <= 3, `peak concurrency ${peak} exceeded 3`);
});

test('mapLimit handles empty input', async () => {
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/pLimit.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/util/pLimit.js`**

```js
export async function mapLimit(items, concurrency, iterator) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const idx = next;
      next += 1;
      results[idx] = await iterator(items[idx], idx);
    }
  }

  const workers = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/pLimit.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] mapLimit 동시성 제한 유틸 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 4: Mongo 연결 + `items` 모델

**Files:**
- Create: `hacker_news/server/src/db/mongo.js`
- Create: `hacker_news/server/src/models/items.js`
- Create: `hacker_news/server/test/helpers.js`
- Test: `hacker_news/server/test/models.test.js`
- Create: `hacker_news/server/.env.test` (커밋하지 않음 — gitignore 대상)

**Interfaces:**
- Consumes: (없음)
- Produces:
  - `connectMongo(uri: string, dbName?: string): Promise<Db>` — 이미 연결돼 있으면 기존 `Db` 반환
  - `getDb(): Db` — 미연결 시 throw
  - `closeMongo(): Promise<void>`
  - `models/items.js` named exports:
    - `ensureIndexes(): Promise<void>`
    - `selectToProcess(newestIds: number[], limit: number): Promise<number[]>` — `items`에 없거나 (`status:'failed'` 且 `retryCount<3`)인 id를, id 오름차순으로 최대 `limit`개
    - `upsertSummarized(f: { hnId: number, type: string, title: string, titleKo: string, summaryKo: string, url: string|null, by: string|null, time: number|null, hnUrl: string, extractOk: boolean }): Promise<void>` — `status:'summarized'`, `processedAt` 설정, `retryCount` 0, `error` null, `firstSeenAt`는 최초 삽입 시에만
    - `markFailed(hnId: number, errorMessage: string): Promise<void>` — `retryCount` 1 증가, 결과가 3 이상이면 `status:'dead'` 아니면 `'failed'`
    - `listPending(): Promise<ItemDoc[]>` — `status:'summarized'` 전체, `_id` 오름차순
    - `markSent(hnIds: number[]): Promise<void>` — 해당 문서 `status:'sent'`, `sentAt` 설정
  - `test/helpers.js` named exports: `withTestDb(): Promise<Db>`, `resetItems(): Promise<void>`, `teardown(): Promise<void>`

- [ ] **Step 1: `hacker_news/server/.env.test` 작성 (로컬 전용)**

```
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB=hacker_news_test
```

실제 테스트 Mongo 주소로 값 조정. 이 파일은 `.gitignore`의 `.env.*` 규칙으로 무시된다 (커밋 금지).

- [ ] **Step 2: `hacker_news/server/src/db/mongo.js` 작성**

```js
import { MongoClient } from 'mongodb';

let client;
let db;

export async function connectMongo(uri, dbName) {
  if (db) return db;
  client = new MongoClient(uri);
  await client.connect();
  db = dbName ? client.db(dbName) : client.db();
  return db;
}

export function getDb() {
  if (!db) throw new Error('MongoDB not connected. Call connectMongo() first.');
  return db;
}

export async function closeMongo() {
  if (client) {
    await client.close();
    client = undefined;
    db = undefined;
  }
}
```

- [ ] **Step 3: `hacker_news/server/test/helpers.js` 작성**

```js
import { connectMongo, getDb, closeMongo } from '../src/db/mongo.js';

export async function withTestDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI not set — load server/.env.test before running tests');
  }
  await connectMongo(uri, process.env.MONGODB_DB || 'hacker_news_test');
  return getDb();
}

export async function resetItems() {
  await getDb().collection('items').deleteMany({});
}

export async function teardown() {
  await closeMongo();
}
```

- [ ] **Step 4: 실패하는 테스트 작성 — `hacker_news/server/test/models.test.js`**

```js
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
```

- [ ] **Step 5: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && set -a && source .env.test && set +a && node --test test/models.test.js`
Expected: FAIL (`Cannot find module '../src/models/items.js'`).

- [ ] **Step 6: 구현 — `hacker_news/server/src/models/items.js`**

```js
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
```

- [ ] **Step 7: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && set -a && source .env.test && set +a && node --test test/models.test.js`
Expected: PASS (6 tests).

- [ ] **Step 8: `.env.test`가 스테이징되지 않았는지 확인 후 커밋**

```bash
cd hacker_news && git status --porcelain
# .env.test 가 목록에 없어야 함. 있으면: git rm --cached server/.env.test
git add -A && git commit -m "[feat] Mongo 연결 및 items 모델 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 5: HN API 클라이언트 (`services/hnClient.js`)

**Files:**
- Create: `hacker_news/server/src/services/hnClient.js`
- Test: `hacker_news/server/test/hnClient.test.js`

**Interfaces:**
- Consumes: (없음)
- Produces:
  - `createHnClient(opts?: { baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }): { fetchNewestIds(): Promise<number[]>, fetchItem(id: number): Promise<object|null> }`
  - 기본 `baseUrl`: `https://hacker-news.firebaseio.com/v0`
  - 각 요청은 실패 시 **1회 재시도** 후 throw. `fetchNewestIds`가 배열이 아니면 throw.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/hnClient.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHnClient } from '../src/services/hnClient.js';

function fakeFetch(script) {
  let i = 0;
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const step = script[Math.min(i, script.length - 1)];
    i += 1;
    if (step instanceof Error) throw step;
    return {
      ok: step.ok !== false,
      status: step.status ?? 200,
      json: async () => step.body,
    };
  };
  fn.calls = calls;
  return fn;
}

test('fetchNewestIds returns the id array', async () => {
  const fetchImpl = fakeFetch([{ body: [3, 2, 1] }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchNewestIds(), [3, 2, 1]);
  assert.match(fetchImpl.calls[0], /\/newstories\.json$/);
});

test('fetchItem hits the item endpoint', async () => {
  const fetchImpl = fakeFetch([{ body: { id: 42, type: 'story' } }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchItem(42), { id: 42, type: 'story' });
  assert.match(fetchImpl.calls[0], /\/item\/42\.json$/);
});

test('a failing request is retried once then succeeds', async () => {
  const fetchImpl = fakeFetch([new Error('network'), { body: [1] }]);
  const client = createHnClient({ fetchImpl });
  assert.deepEqual(await client.fetchNewestIds(), [1]);
  assert.equal(fetchImpl.calls.length, 2);
});

test('two consecutive failures throw', async () => {
  const fetchImpl = fakeFetch([new Error('a'), new Error('b')]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchNewestIds(), /failed after retry/);
});

test('non-ok HTTP status is treated as failure', async () => {
  const fetchImpl = fakeFetch([{ ok: false, status: 500 }, { ok: false, status: 500 }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchItem(1), /failed after retry/);
});

test('fetchNewestIds throws if body is not an array', async () => {
  const fetchImpl = fakeFetch([{ body: null }, { body: null }]);
  const client = createHnClient({ fetchImpl });
  await assert.rejects(() => client.fetchNewestIds(), /failed after retry/);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/hnClient.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/services/hnClient.js`**

```js
const DEFAULT_BASE = 'https://hacker-news.firebaseio.com/v0';

export function createHnClient({
  baseUrl = DEFAULT_BASE,
  timeoutMs = 10000,
  fetchImpl = fetch,
} = {}) {
  async function attempt(path) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, { signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson(path) {
    try {
      return await attempt(path);
    } catch (first) {
      try {
        return await attempt(path);
      } catch (second) {
        throw new Error(`HN ${path} failed after retry: ${second.message}`);
      }
    }
  }

  return {
    async fetchNewestIds() {
      return getJson('/newstories.json').then((ids) => {
        if (!Array.isArray(ids)) throw new Error('newstories.json did not return an array');
        return ids;
      }).catch((err) => {
        // normalize the "not an array" error through the retry wrapper's shape
        if (err.message.includes('did not return an array')) {
          throw new Error(`HN /newstories.json failed after retry: ${err.message}`);
        }
        throw err;
      });
    },
    async fetchItem(id) {
      return getJson(`/item/${id}.json`);
    },
  };
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/hnClient.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] HN Firebase API 클라이언트 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 6: 본문 추출기 (`services/articleExtractor.js`)

**Files:**
- Create: `hacker_news/server/src/services/articleExtractor.js`
- Test: `hacker_news/server/test/articleExtractor.test.js`

**Interfaces:**
- Consumes: `htmlToText`, `truncate` (from `src/util/html.js`)
- Produces:
  - `createArticleExtractor(opts?: { timeoutMs?: number, maxChars?: number, extractImpl?: (url: string, opts?: object, fetchOpts?: object) => Promise<{ content?: string, source?: string } | null>, userAgent?: string }): (url: string) => Promise<{ text: string, siteName: string|null } | null>`
  - 추출 실패 / 빈 본문 / 예외 → `null` 반환 (throw 하지 않음). 본문은 `maxChars`로 잘림.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/articleExtractor.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArticleExtractor } from '../src/services/articleExtractor.js';

test('extracts and cleans article content', async () => {
  const extractImpl = async () => ({ content: '<p>Hello <b>world</b></p>', source: 'example.com' });
  const extract = createArticleExtractor({ extractImpl });
  assert.deepEqual(await extract('https://x/1'), { text: 'Hello world', siteName: 'example.com' });
});

test('truncates long content to maxChars', async () => {
  const extractImpl = async () => ({ content: '<p>' + 'a'.repeat(100) + '</p>' });
  const extract = createArticleExtractor({ extractImpl, maxChars: 10 });
  const out = await extract('https://x/2');
  assert.equal(out.text, 'a'.repeat(10) + '…');
  assert.equal(out.siteName, null);
});

test('returns null when the extractor throws', async () => {
  const extract = createArticleExtractor({ extractImpl: async () => { throw new Error('pdf'); } });
  assert.equal(await extract('https://x/3'), null);
});

test('returns null when content is empty or missing', async () => {
  assert.equal(await createArticleExtractor({ extractImpl: async () => ({ content: '' }) })('u'), null);
  assert.equal(await createArticleExtractor({ extractImpl: async () => null })('u'), null);
  assert.equal(await createArticleExtractor({ extractImpl: async () => ({ content: '<p>   </p>' }) })('u'), null);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/articleExtractor.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/services/articleExtractor.js`**

```js
import { extract as defaultExtract } from '@extractus/article-extractor';
import { htmlToText, truncate } from '../util/html.js';

export function createArticleExtractor({
  timeoutMs = 10000,
  maxChars = 6000,
  extractImpl = defaultExtract,
  userAgent = 'Mozilla/5.0 (compatible; hacker-news-digest/1.0)',
} = {}) {
  return async function extract(url) {
    try {
      const article = await extractImpl(
        url,
        {},
        { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(timeoutMs) },
      );
      if (!article || !article.content) return null;
      const text = truncate(htmlToText(article.content), maxChars);
      if (!text) return null;
      return { text, siteName: article.source || null };
    } catch {
      return null;
    }
  };
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/articleExtractor.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] 링크 본문 추출기 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 7: LLM 클라이언트 + 요약기 (`services/llmClient.js`, `services/summarizer.js`)

**Files:**
- Create: `hacker_news/server/src/services/llmClient.js`
- Create: `hacker_news/server/src/services/summarizer.js`
- Test: `hacker_news/server/test/summarizer.test.js`

**Interfaces:**
- Consumes: (없음 — `client`는 주입)
- Produces:
  - `createLLMClient(): OpenAI` — `OPENAI_API_KEY` / `OPENAI_BASE_URL` 사용
  - `createSummarizer({ client, model }): (input: { title: string, text: string, url: string|null }) => Promise<{ titleKo: string, summaryKo: string }>`
  - 강제 tool-call `summarize_article` (`{ titleKo, summaryKo }`). 파싱 실패 시 **1회 재시도** 후 throw. 반환값의 `titleKo`/`summaryKo`는 trim됨.

- [ ] **Step 1: `hacker_news/server/src/services/llmClient.js` 작성**

```js
import OpenAI from 'openai';

export function createLLMClient() {
  return new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
  });
}
```

- [ ] **Step 2: 실패하는 테스트 작성 — `hacker_news/server/test/summarizer.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSummarizer } from '../src/services/summarizer.js';

function toolResponse(argsJson) {
  return {
    choices: [
      { message: { tool_calls: [{ function: { name: 'summarize_article', arguments: argsJson } }] } },
    ],
  };
}

function fakeClient(scriptedResponses) {
  let i = 0;
  const calls = [];
  return {
    calls,
    chat: {
      completions: {
        create: async (params) => {
          calls.push(params);
          const step = scriptedResponses[Math.min(i, scriptedResponses.length - 1)];
          i += 1;
          if (step instanceof Error) throw step;
          return step;
        },
      },
    },
  };
}

test('returns trimmed titleKo and summaryKo from the tool call', async () => {
  const client = fakeClient([toolResponse(JSON.stringify({ titleKo: '  제목  ', summaryKo: ' 요약 ' }))]);
  const summarize = createSummarizer({ client, model: 'm' });
  const out = await summarize({ title: 'T', text: 'body', url: 'https://x' });
  assert.deepEqual(out, { titleKo: '제목', summaryKo: '요약' });
});

test('forces the summarize_article tool', async () => {
  const client = fakeClient([toolResponse(JSON.stringify({ titleKo: 'a', summaryKo: 'b' }))]);
  await createSummarizer({ client, model: 'm' })({ title: 'T', text: '', url: null });
  const params = client.calls[0];
  assert.equal(params.tool_choice.function.name, 'summarize_article');
  assert.equal(params.model, 'm');
});

test('retries once on invalid JSON then throws', async () => {
  const client = fakeClient([toolResponse('not json'), toolResponse('still not json')]);
  await assert.rejects(
    () => createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
  assert.equal(client.calls.length, 2);
});

test('retry recovers when the second call is valid', async () => {
  const client = fakeClient([new Error('rate limit'), toolResponse(JSON.stringify({ titleKo: 'x', summaryKo: 'y' }))]);
  const out = await createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null });
  assert.deepEqual(out, { titleKo: 'x', summaryKo: 'y' });
});

test('rejects a response with the wrong tool name', async () => {
  const bad = { choices: [{ message: { tool_calls: [{ function: { name: 'other', arguments: '{}' } }] } }] };
  const client = fakeClient([bad, bad]);
  await assert.rejects(
    () => createSummarizer({ client, model: 'm' })({ title: 'T', text: 'b', url: null }),
    /failed after retry/,
  );
});
```

- [ ] **Step 3: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/summarizer.test.js`
Expected: FAIL (module not found).

- [ ] **Step 4: 구현 — `hacker_news/server/src/services/summarizer.js`**

```js
const SUMMARIZE_TOOL = {
  type: 'function',
  function: {
    name: 'summarize_article',
    description: 'Translate the title to Korean and summarize the article in Korean.',
    parameters: {
      type: 'object',
      properties: {
        titleKo: { type: 'string', description: '제목을 자연스러운 한국어로 번역한 결과' },
        summaryKo: { type: 'string', description: '본문을 한국어 3~5문장으로 요약한 결과' },
      },
      required: ['titleKo', 'summaryKo'],
    },
  },
};

const SYSTEM_PROMPT =
  '너는 Hacker News 글을 한국어로 옮기는 어시스턴트다. ' +
  '제목은 자연스러운 한국어로 번역하고, 본문은 한국어 3~5문장으로 요약한다. ' +
  '본문이 주어지지 않으면 제목만으로 추정 요약하되 요약에 "추정"임을 밝힌다. ' +
  '반드시 summarize_article 함수를 호출해서 답한다.';

function parseToolResponse(response) {
  const call = response.choices?.[0]?.message?.tool_calls?.[0];
  if (!call || call.function?.name !== 'summarize_article') {
    throw new Error('No valid summarize_article tool call in response');
  }
  let args;
  try {
    args = JSON.parse(call.function.arguments);
  } catch {
    throw new Error('Tool call arguments were not valid JSON');
  }
  const titleKo = typeof args.titleKo === 'string' ? args.titleKo.trim() : '';
  const summaryKo = typeof args.summaryKo === 'string' ? args.summaryKo.trim() : '';
  if (!titleKo || !summaryKo) {
    throw new Error('titleKo/summaryKo missing in tool call arguments');
  }
  return { titleKo, summaryKo };
}

export function createSummarizer({ client, model }) {
  async function callOnce({ title, text, url }) {
    const hasBody = Boolean(text && text.trim());
    const userText = [
      `제목: ${title}`,
      url ? `링크: ${url}` : '링크: (외부 링크 없음)',
      '',
      hasBody ? `본문:\n${text}` : '본문 없음. 제목만으로 추정 요약할 것.',
    ].join('\n');

    const response = await client.chat.completions.create({
      model,
      tools: [SUMMARIZE_TOOL],
      tool_choice: { type: 'function', function: { name: 'summarize_article' } },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userText },
      ],
    });
    return parseToolResponse(response);
  }

  return async function summarize(input) {
    try {
      return await callOnce(input);
    } catch (first) {
      try {
        return await callOnce(input);
      } catch (second) {
        throw new Error(`Summarization failed after retry: ${second.message}`);
      }
    }
  };
}
```

- [ ] **Step 5: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/summarizer.test.js`
Expected: PASS (5 tests).

- [ ] **Step 6: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] OpenAI 호환 요약기(제목 번역 + 한국어 요약) 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 8: 다이제스트 포맷터 (`services/digestFormat.js`)

**Files:**
- Create: `hacker_news/server/src/services/digestFormat.js`
- Test: `hacker_news/server/test/digestFormat.test.js`

**Interfaces:**
- Consumes: (없음 — 순수 함수)
- Produces:
  - `formatDigest(items: ItemDoc[], now?: Date, opts?: { maxChars?: number }): string[]`
  - `items`가 비면 `[]`. 아니면 첫 메시지는 헤더 `📰 **Hacker News 신규 N건** · YYYY-MM-DD HH:mm` (KST)로 시작. 블록을 그리디하게 이어붙이다 `maxChars`(기본 3500) 초과 시 새 메시지로 분리(분리 메시지엔 헤더 없음).
  - `ItemDoc` 필드 사용: `titleKo`, `summaryKo`, `url` (nullable), `hnUrl`, `extractOk`
  - 링크 마크업은 Synology Chat 형식 `<url|label>`. `url`이 있으면 `원문: <url|host> · <hnUrl|💬 HN>`, 없으면 `원문: <hnUrl|💬 HN (외부 링크 없음)>`. `extractOk === false`면 요약 끝에 ` (제목 기반 추정 요약)` 추가.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/digestFormat.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDigest } from '../src/services/digestFormat.js';

const NOW = new Date('2026-08-29T05:30:00Z'); // KST 14:30

function item(over = {}) {
  return {
    titleKo: '번역 제목',
    summaryKo: '한국어 요약.',
    url: 'https://www.example.com/post',
    hnUrl: 'https://news.ycombinator.com/item?id=1',
    extractOk: true,
    ...over,
  };
}

test('empty items produce no messages', () => {
  assert.deepEqual(formatDigest([], NOW), []);
});

test('single item: one message with KST header and link markup', () => {
  const [msg, ...rest] = formatDigest([item()], NOW);
  assert.equal(rest.length, 0);
  assert.match(msg, /^📰 \*\*Hacker News 신규 1건\*\* · 2026-08-29 14:30/);
  assert.match(msg, /\*\*1\. 번역 제목\*\*/);
  assert.match(msg, /원문: <https:\/\/www\.example\.com\/post\|example\.com> · <https:\/\/news\.ycombinator\.com\/item\?id=1\|💬 HN>/);
  assert.ok(msg.includes('한국어 요약.'));
});

test('item without url shows HN-only line', () => {
  const [msg] = formatDigest([item({ url: null, hnUrl: 'https://news.ycombinator.com/item?id=9' })], NOW);
  assert.match(msg, /원문: <https:\/\/news\.ycombinator\.com\/item\?id=9\|💬 HN \(외부 링크 없음\)>/);
});

test('extractOk false appends the estimated-summary note', () => {
  const [msg] = formatDigest([item({ extractOk: false })], NOW);
  assert.match(msg, /한국어 요약\. \(제목 기반 추정 요약\)/);
});

test('splits into multiple messages when maxChars is exceeded', () => {
  const many = Array.from({ length: 6 }, (_, i) =>
    item({ titleKo: `제목 ${i}`, summaryKo: 'x'.repeat(200) }),
  );
  const msgs = formatDigest(many, NOW, { maxChars: 400 });
  assert.ok(msgs.length > 1, `expected split, got ${msgs.length}`);
  assert.match(msgs[0], /^📰/);
  assert.ok(!msgs[1].startsWith('📰'));
  assert.ok(msgs.every((m) => m.length <= 400 || m.split('\n\n').length === 2));
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/digestFormat.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/services/digestFormat.js`**

```js
function fmtKst(now) {
  const d = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  );
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function itemBlock(item, index) {
  const lines = [`**${index}. ${item.titleKo}**`];
  if (item.url) {
    lines.push(`원문: <${item.url}|${hostOf(item.url)}> · <${item.hnUrl}|💬 HN>`);
  } else {
    lines.push(`원문: <${item.hnUrl}|💬 HN (외부 링크 없음)>`);
  }
  const note = item.extractOk === false ? ' (제목 기반 추정 요약)' : '';
  lines.push(`${item.summaryKo}${note}`);
  return lines.join('\n');
}

export function formatDigest(items, now = new Date(), { maxChars = 3500 } = {}) {
  if (!items || items.length === 0) return [];

  const header = `📰 **Hacker News 신규 ${items.length}건** · ${fmtKst(now)}`;
  const messages = [];
  let current = header;

  items.forEach((item, i) => {
    const block = itemBlock(item, i + 1);
    if (current && `${current}\n\n${block}`.length > maxChars) {
      messages.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${block}` : block;
  });

  if (current) messages.push(current);
  return messages;
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/digestFormat.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] Synology Chat 다이제스트 포맷터 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 9: Chat 알림기 (`services/chatNotifier.js`)

**Files:**
- Create: `hacker_news/server/src/services/chatNotifier.js`
- Test: `hacker_news/server/test/chatNotifier.test.js`

**Interfaces:**
- Consumes: `formatDigest` (from `src/services/digestFormat.js`)
- Produces:
  - `createChatNotifier({ webhookUrl: string, fetchImpl?: typeof fetch, now?: () => Date }): { sendDigest(items: ItemDoc[]): Promise<{ sent: number, messages: number }> }`
  - `webhookUrl` 없으면 생성 시 throw.
  - `items`가 비면 POST 없이 `{ sent: 0, messages: 0 }` 반환.
  - 각 메시지를 `Content-Type: application/x-www-form-urlencoded`, body `payload=<encodeURIComponent(JSON.stringify({ text }))>`로 POST.
  - 응답이 non-2xx면 throw. 응답 JSON에 `success === false`면 throw. 성공 시 `{ sent: items.length, messages: messages.length }`.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/chatNotifier.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatNotifier } from '../src/services/chatNotifier.js';

const NOW = () => new Date('2026-08-29T05:30:00Z');

function item(over = {}) {
  return {
    titleKo: '제목',
    summaryKo: '요약.',
    url: 'https://example.com/a',
    hnUrl: 'https://news.ycombinator.com/item?id=1',
    extractOk: true,
    ...over,
  };
}

test('throws when webhookUrl is missing', () => {
  assert.throws(() => createChatNotifier({}), /webhookUrl/);
});

test('empty items: no request, returns sent 0', async () => {
  let called = 0;
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ success: true }) }; },
    now: NOW,
  });
  assert.deepEqual(await notifier.sendDigest([]), { sent: 0, messages: 0 });
  assert.equal(called, 0);
});

test('posts urlencoded payload and returns counts', async () => {
  const seen = [];
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async (url, opts) => {
      seen.push({ url, opts });
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    },
    now: NOW,
  });
  const res = await notifier.sendDigest([item(), item({ hnUrl: 'https://news.ycombinator.com/item?id=2' })]);
  assert.deepEqual(res, { sent: 2, messages: 1 });
  assert.equal(seen[0].url, 'https://hook');
  assert.equal(seen[0].opts.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.match(seen[0].opts.body, /^payload=/);
  const decoded = JSON.parse(decodeURIComponent(seen[0].opts.body.slice('payload='.length)));
  assert.match(decoded.text, /Hacker News 신규 2건/);
});

test('throws on non-ok HTTP response', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}) }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /502/);
});

test('throws when body reports success:false', async () => {
  const notifier = createChatNotifier({
    webhookUrl: 'https://hook',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: false, error: { code: 404 } }) }),
    now: NOW,
  });
  await assert.rejects(() => notifier.sendDigest([item()]), /success:false/);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/chatNotifier.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/services/chatNotifier.js`**

```js
import { formatDigest } from './digestFormat.js';

export function createChatNotifier({ webhookUrl, fetchImpl = fetch, now = () => new Date() }) {
  if (!webhookUrl) throw new Error('webhookUrl is required');

  return {
    async sendDigest(items) {
      const messages = formatDigest(items ?? [], now());
      if (messages.length === 0) return { sent: 0, messages: 0 };

      for (const text of messages) {
        const body = 'payload=' + encodeURIComponent(JSON.stringify({ text }));
        const res = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        });
        if (!res.ok) {
          throw new Error(`Synology Chat webhook HTTP ${res.status}`);
        }
        let payload = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }
        if (payload && payload.success === false) {
          const code = payload.error?.code ?? '?';
          throw new Error(`Synology Chat webhook returned success:false (code ${code})`);
        }
      }

      return { sent: items.length, messages: messages.length };
    },
  };
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/chatNotifier.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] Synology Chat 다이제스트 전송기 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 10: 크론 래퍼 (`cron.js`)

**Files:**
- Create: `hacker_news/server/src/cron.js`
- Test: `hacker_news/server/test/cron.test.js`

**Interfaces:**
- Consumes: `node-cron`, `logger` 형태 `{ info, warn, error }` (주입)
- Produces:
  - `guardReentrancy(task: () => Promise<void>, logger): () => Promise<void>` — 이전 호출이 진행 중이면 이번 호출은 `logger.warn` 후 즉시 반환. `task`가 throw해도 삼키고 `logger.error`로 기록.
  - `startCron({ cronExpr: string, task: () => Promise<void>, logger }): { stop(): void }` — `cron.schedule(cronExpr, guardReentrancy(task, logger))`

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/cron.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardReentrancy } from '../src/cron.js';

const noopLogger = { info() {}, warn() {}, error() {} };

test('skips overlapping invocations', async () => {
  let running = 0;
  let runs = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const guarded = guardReentrancy(async () => {
    running += 1;
    runs += 1;
    await gate;
    running -= 1;
  }, noopLogger);

  const first = guarded();       // enters, awaits gate
  await guarded();               // should be skipped immediately
  assert.equal(running, 1);
  assert.equal(runs, 1);
  release();
  await first;

  await guarded();              // now allowed again
  assert.equal(runs, 2);
});

test('swallows task errors and logs them', async () => {
  const errors = [];
  const guarded = guardReentrancy(async () => { throw new Error('boom'); }, {
    ...noopLogger,
    error: (m) => errors.push(m),
  });
  await guarded();              // must not reject
  assert.equal(errors.length, 1);
  assert.match(errors[0], /boom/);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/cron.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/cron.js`**

```js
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
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/cron.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] 비재진입 크론 래퍼 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 11: 헬스 엔드포인트 (`app.js`)

**Files:**
- Create: `hacker_news/server/src/app.js`
- Test: `hacker_news/server/test/health.test.js`

**Interfaces:**
- Consumes: `fastify`
- Produces:
  - `buildApp(opts?: { logger?: boolean }): FastifyInstance` — `GET /health` → `200 { status: 'ok' }`. 네트워크/DB/크론 없음.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/health.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

test('GET /health returns ok', async () => {
  const app = buildApp();
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'ok' });
  await app.close();
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/health.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/app.js`**

```js
import Fastify from 'fastify';

export function buildApp({ logger = false } = {}) {
  const app = Fastify({ logger });
  app.get('/health', async () => ({ status: 'ok' }));
  return app;
}
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/health.test.js`
Expected: PASS (1 test).

- [ ] **Step 5: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] /health 엔드포인트 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 12: 파이프라인 오케스트레이션 (`pipeline.js`)

**Files:**
- Create: `hacker_news/server/src/pipeline.js`
- Test: `hacker_news/server/test/pipeline.test.js`

**Interfaces:**
- Consumes:
  - `mapLimit` (from `src/util/pLimit.js`), `htmlToText` (from `src/util/html.js`)
  - `hnClient`: `{ fetchNewestIds(): Promise<number[]>, fetchItem(id): Promise<object|null> }`
  - `articleExtractor`: `(url) => Promise<{ text, siteName } | null>`
  - `summarizer`: `({ title, text, url }) => Promise<{ titleKo, summaryKo }>`
  - `chatNotifier`: `{ sendDigest(items) => Promise<{ sent, messages }> }`
  - `models`: `{ selectToProcess, upsertSummarized, markFailed, listPending, markSent }` (Task 4 시그니처)
  - `logger`: `{ info, warn, error }`
- Produces:
  - `createPipeline(deps: { hnClient, articleExtractor, summarizer, chatNotifier, models, logger, batchLimit?: number, maxContentChars?: number, concurrency?: number }): { runOnce(): Promise<{ processed: number, sent: number, failed: number, aborted: boolean }> }`
  - 동작: `fetchNewestIds` 실패 → `logger.error` 후 `{ processed:0, sent:0, failed:0, aborted:true }`. 각 id에 대해 `fetchItem` → `deleted`/`dead`/`type!=='story'`면 스킵. `url` 있으면 `articleExtractor.extract`, 없으면 `htmlToText(item.text)`; 본문 없으면 `extractOk:false`. `summarizer.summarize` → `models.upsertSummarized`. 항목 처리 중 예외 → `models.markFailed(id, msg)` 후 계속. 처리 후 `models.listPending()`가 비어있지 않으면 `chatNotifier.sendDigest` → 성공 시 `models.markSent(pendingIds)`; 실패 시 `logger.error`만.

- [ ] **Step 1: 실패하는 테스트 작성 — `hacker_news/server/test/pipeline.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPipeline } from '../src/pipeline.js';

const noopLogger = { info() {}, warn() {}, error() {} };

function fakeModels() {
  const store = new Map();
  return {
    store,
    async selectToProcess(ids, limit) {
      return ids
        .filter((id) => {
          const d = store.get(id);
          return !d || (d.status === 'failed' && (d.retryCount ?? 0) < 3);
        })
        .sort((a, b) => a - b)
        .slice(0, limit);
    },
    async upsertSummarized(f) {
      store.set(f.hnId, { ...f, _id: f.hnId, status: 'summarized' });
    },
    async markFailed(id, msg) {
      const d = store.get(id) ?? { _id: id, retryCount: 0 };
      d.retryCount = (d.retryCount ?? 0) + 1;
      d.status = d.retryCount >= 3 ? 'dead' : 'failed';
      d.error = msg;
      store.set(id, d);
    },
    async listPending() {
      return [...store.values()].filter((d) => d.status === 'summarized').sort((a, b) => a._id - b._id);
    },
    async markSent(ids) {
      for (const id of ids) {
        const d = store.get(id);
        if (d) d.status = 'sent';
      }
    },
  };
}

function baseDeps(over = {}) {
  return {
    hnClient: {
      fetchNewestIds: async () => [1, 2],
      fetchItem: async (id) => ({ id, type: 'story', title: `T${id}`, url: `https://x/${id}`, by: 'a', time: 1 }),
    },
    articleExtractor: { extract: async () => ({ text: 'body', siteName: 'x' }) },
    summarizer: { summarize: async ({ title }) => ({ titleKo: `번역 ${title}`, summaryKo: '요약' }) },
    chatNotifier: {
      calls: [],
      async sendDigest(items) {
        this.calls.push(items);
        return { sent: items.length, messages: 1 };
      },
    },
    models: fakeModels(),
    logger: noopLogger,
    batchLimit: 30,
    concurrency: 2,
    ...over,
  };
}

test('happy path: summarizes all, sends one digest, marks sent', async () => {
  const deps = baseDeps();
  const res = await createPipeline(deps).runOnce();
  assert.deepEqual(res, { processed: 2, sent: 2, failed: 0, aborted: false });
  assert.equal(deps.chatNotifier.calls.length, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 2);
  assert.deepEqual(await deps.models.listPending(), []); // all flipped to sent
});

test('non-story items are skipped', async () => {
  const deps = baseDeps({
    hnClient: {
      fetchNewestIds: async () => [1, 2],
      fetchItem: async (id) => (id === 1
        ? { id: 1, type: 'comment' }
        : { id: 2, type: 'story', title: 'T2', url: 'https://x/2' }),
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 1);
});

test('deleted/dead items are skipped', async () => {
  const deps = baseDeps({
    hnClient: {
      fetchNewestIds: async () => [1, 2],
      fetchItem: async (id) => (id === 1
        ? { id: 1, type: 'story', deleted: true }
        : { id: 2, type: 'story', title: 'T2', url: 'https://x/2' }),
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
});

test('a summarizer failure marks that item failed but the run continues', async () => {
  const deps = baseDeps({
    summarizer: {
      summarize: async ({ title }) => {
        if (title === 'T1') throw new Error('llm down');
        return { titleKo: '번역', summaryKo: '요약' };
      },
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 1);
  assert.equal(res.failed, 1);
  assert.equal(deps.chatNotifier.calls[0].length, 1);
  assert.equal(deps.models.store.get(1).status, 'failed');
});

test('extract failure falls back to title-only summary with extractOk false', async () => {
  const seen = [];
  const deps = baseDeps({
    articleExtractor: { extract: async () => null },
    summarizer: {
      summarize: async (input) => {
        seen.push(input);
        return { titleKo: '번역', summaryKo: '요약' };
      },
    },
  });
  await createPipeline(deps).runOnce();
  assert.equal(seen[0].text, '');
  assert.equal(deps.models.store.get(1).extractOk, false);
});

test('items without url use the HN text field', async () => {
  const seen = [];
  const deps = baseDeps({
    hnClient: {
      fetchNewestIds: async () => [1],
      fetchItem: async () => ({ id: 1, type: 'story', title: 'Ask HN', url: undefined, text: '<p>hello <b>there</b></p>' }),
    },
    summarizer: {
      summarize: async (input) => { seen.push(input); return { titleKo: 'k', summaryKo: 's' }; },
    },
  });
  await createPipeline(deps).runOnce();
  assert.equal(seen[0].text, 'hello there');
  assert.equal(seen[0].url, null);
});

test('fetchNewestIds failure aborts without side effects', async () => {
  const deps = baseDeps({
    hnClient: { fetchNewestIds: async () => { throw new Error('offline'); }, fetchItem: async () => ({}) },
  });
  const res = await createPipeline(deps).runOnce();
  assert.deepEqual(res, { processed: 0, sent: 0, failed: 0, aborted: true });
  assert.equal(deps.chatNotifier.calls.length, 0);
});

test('digest send failure leaves items summarized (retried next run)', async () => {
  const deps = baseDeps({
    chatNotifier: {
      calls: [],
      async sendDigest(items) { this.calls.push(items); throw new Error('webhook 500'); },
    },
  });
  const res = await createPipeline(deps).runOnce();
  assert.equal(res.processed, 2);
  assert.equal(res.sent, 0);
  assert.equal((await deps.models.listPending()).length, 2);
});

test('pending from a previous run is included in this run’s digest', async () => {
  const deps = baseDeps();
  deps.models.store.set(99, { _id: 99, hnId: 99, status: 'summarized', titleKo: 'old', summaryKo: 's', url: null, hnUrl: 'h', extractOk: true });
  await createPipeline(deps).runOnce();
  const sentItems = deps.chatNotifier.calls[0].map((d) => d._id).sort((a, b) => a - b);
  assert.deepEqual(sentItems, [1, 2, 99]);
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `cd hacker_news/server && node --test test/pipeline.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: 구현 — `hacker_news/server/src/pipeline.js`**

```js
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
}) {
  async function processOne(id) {
    const item = await hnClient.fetchItem(id);
    if (!item || item.deleted || item.dead || item.type !== 'story') {
      logger.info(`skip ${id} (non-story/deleted/dead)`);
      return 'skipped';
    }

    let text = '';
    let extractOk = true;

    if (item.url) {
      const article = await articleExtractor.extract(item.url);
      if (article && article.text) {
        text = article.text;
      } else {
        extractOk = false;
      }
    } else {
      text = htmlToText(item.text || '').slice(0, maxContentChars);
      if (!text) extractOk = false;
    }

    const { titleKo, summaryKo } = await summarizer.summarize({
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
      let newestIds;
      try {
        newestIds = await hnClient.fetchNewestIds();
      } catch (err) {
        logger.error(`fetchNewestIds failed: ${err.message}`);
        return { processed: 0, sent: 0, failed: 0, aborted: true };
      }

      const toProcess = await models.selectToProcess(newestIds, batchLimit);
      logger.info(`newest=${newestIds.length} toProcess=${toProcess.length}`);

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
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

Run: `cd hacker_news/server && node --test test/pipeline.test.js`
Expected: PASS (9 tests).

- [ ] **Step 5: 전체 테스트 실행 (회귀 확인)**

Run: `cd hacker_news/server && set -a && source .env.test && set +a && npm test`
Expected: PASS (모든 파일).

- [ ] **Step 6: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] 크롤-요약-전송 파이프라인 오케스트레이션 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 13: 조립 + 엔트리포인트 (`wire.js`, `server.js`, `runOnce.js`)

**Files:**
- Create: `hacker_news/server/src/wire.js`
- Create: `hacker_news/server/src/server.js`
- Create: `hacker_news/server/src/runOnce.js`

**Interfaces:**
- Consumes: 이전 태스크의 모든 팩토리 + `connectMongo`, `closeMongo`, `models/items.js`, `buildApp`, `startCron`, `logger`
- Produces:
  - `wire.js`: `REQUIRED_ENV: string[]`, `assertEnv(): void` (누락 시 throw), `buildPipeline(): Promise<{ runOnce(): Promise<object> }>` — env 검증 → `connectMongo` → `ensureIndexes` → 실제 deps로 `createPipeline` 반환
  - `server.js`: 실행 엔트리 (`npm start`). env 검증 실패 시 `process.exit(1)`. `buildApp` listen + `startCron`. `RUN_ON_START === 'true'`면 기동 직후 `runOnce` 1회.
  - `runOnce.js`: `npm run once` — `buildPipeline().runOnce()` 후 `closeMongo()` 하고 종료 (성공 0, 실패 1).

- [ ] **Step 1: `hacker_news/server/src/wire.js` 작성**

```js
import { connectMongo } from './db/mongo.js';
import * as models from './models/items.js';
import { createHnClient } from './services/hnClient.js';
import { createArticleExtractor } from './services/articleExtractor.js';
import { createLLMClient } from './services/llmClient.js';
import { createSummarizer } from './services/summarizer.js';
import { createChatNotifier } from './services/chatNotifier.js';
import { createPipeline } from './pipeline.js';
import { logger } from './util/logger.js';

export const REQUIRED_ENV = [
  'MONGODB_URI',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'CHAT_WEBHOOK_HN',
];

export function assertEnv() {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }
}

export async function buildPipeline() {
  assertEnv();

  await connectMongo(process.env.MONGODB_URI, process.env.MONGODB_DB || 'hacker_news');
  await models.ensureIndexes();

  const timeoutMs = Number(process.env.FETCH_TIMEOUT_MS) || 10000;
  const maxContentChars = Number(process.env.MAX_CONTENT_CHARS) || 6000;

  return createPipeline({
    hnClient: createHnClient({ timeoutMs }),
    articleExtractor: createArticleExtractor({ timeoutMs, maxChars: maxContentChars }),
    summarizer: createSummarizer({ client: createLLMClient(), model: process.env.OPENAI_MODEL }),
    chatNotifier: createChatNotifier({ webhookUrl: process.env.CHAT_WEBHOOK_HN }),
    models,
    logger,
    batchLimit: Number(process.env.HN_BATCH_LIMIT) || 30,
    maxContentChars,
    concurrency: Number(process.env.FETCH_CONCURRENCY) || 3,
  });
}
```

- [ ] **Step 2: `hacker_news/server/src/server.js` 작성**

```js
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
```

- [ ] **Step 3: `hacker_news/server/src/runOnce.js` 작성**

```js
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
```

- [ ] **Step 4: env 누락 시 즉시 종료하는지 확인**

Run: `cd hacker_news/server && env -i PATH="$PATH" node src/server.js; echo "exit=$?"`
Expected: `Missing required env: ...` 출력, `exit=1`.

- [ ] **Step 5: 전체 테스트 실행 (회귀 확인)**

Run: `cd hacker_news/server && set -a && source .env.test && set +a && npm test`
Expected: PASS (모든 파일).

- [ ] **Step 6: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[feat] deps 조립 및 엔트리포인트(server, runOnce) 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 14: 배포 파일 + 프로젝트 문서

**Files:**
- Create: `hacker_news/Dockerfile`
- Create: `hacker_news/docker-compose.yml`
- Create: `hacker_news/README.md`
- Create: `hacker_news/CLAUDE.md`

**Interfaces:**
- Consumes: (없음)
- Produces: 배포 산출물 + 문서. 실행 코드 변경 없음.

- [ ] **Step 1: `hacker_news/Dockerfile` 작성**

```dockerfile
FROM node:22-slim

WORKDIR /app
COPY server/package.json ./
RUN npm install --omit=dev

COPY server/ ./

ENV PORT=9999
EXPOSE 9999
CMD ["node", "src/server.js"]
```

- [ ] **Step 2: `hacker_news/docker-compose.yml` 작성**

```yaml
services:
  hacker-news-digest:
    build: .
    restart: unless-stopped
    env_file: .env
    ports:
      - "9999:9999"
```

- [ ] **Step 3: `hacker_news/README.md` 작성**

```markdown
# Hacker News 다이제스트

Hacker News 신규 글을 30분마다 수집해 제목을 한국어로 번역하고 링크 본문을 LLM으로
요약한 뒤, 실행 회차마다 다이제스트 메시지 하나를 Synology Chat 채널로 보낸다.
웹 UI는 없다.

## 요구 사항

- Node.js 22 LTS
- 접근 가능한 MongoDB
- OpenAI 호환 Chat Completions API 키/프록시
- Synology Chat incoming webhook URL

## 설정

```bash
cd server
npm install
cp .env.example .env
# .env 에 실제 값 입력 (MONGODB_URI, OPENAI_*, CHAT_WEBHOOK_HN)
```

## 실행

```bash
cd server
npm start          # /health 서버 + 내부 크론 (HN_CRON, 기본 30분)
npm run once       # 파이프라인 1회만 실행하고 종료 (수동 확인용)
```

## 테스트

테스트에는 접근 가능한 MongoDB가 필요하다 (`server/.env.test`, gitignore).

```bash
cd server
set -a && source .env.test && set +a
npm test
```

## 동작

1. `newstories.json`에서 최신 스토리 id 목록(최대 500)을 받는다.
2. `items` 컬렉션에 이미 있는 id를 제외한다 (단, `failed` 且 retryCount<3은 재시도).
3. 오래된 것부터 최대 `HN_BATCH_LIMIT`(기본 30)개를 처리: 링크 본문 추출 → LLM으로
   한국어 제목 번역 + 요약 → `items`에 `summarized`로 저장.
4. `summarized` 항목 전체를 다이제스트 메시지 하나로 묶어 Synology Chat webhook에
   POST하고, 성공하면 `sent`로 표시한다. webhook 실패 시 다음 회차에서 재전송한다.

## 배포 (Docker)

```bash
cp .env.example .env   # 실제 값 입력
docker compose up -d --build
```

컨테이너는 `PORT`(기본 9999)에서 `/health`만 노출하고 크론은 내부에서 돈다. MongoDB는
외부에 이미 떠 있다고 가정하고 `MONGODB_URI`로 연결한다.

## LLM 공급자 주의

`eng` 프로젝트와 동일하게 **OpenAI 호환 Chat Completions API**를 쓴다 (Anthropic 아님).
`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`로 설정한다.
```

- [ ] **Step 4: `hacker_news/CLAUDE.md` 작성**

```markdown
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hacker News 신규 글을 30분마다 수집 → 제목 한국어 번역 + 링크 본문 LLM 요약 →
실행 회차마다 다이제스트 1건을 Synology Chat webhook으로 전송하는 백엔드 서비스.
웹 UI 없음. 백엔드는 `server/` 하나뿐.

## Commands

`server/` 기준:

```bash
npm install
npm start          # src/server.js — /health 서버 + 내부 크론
npm run once       # 파이프라인 1회 실행 후 종료
npm test           # node --test --test-concurrency=1 (테스트 MongoDB 필요)
```

단일 테스트 파일:

```bash
node --test test/pipeline.test.js
```

테스트 환경변수는 `server/.env.test` (gitignore). 로드 후 실행:

```bash
cd server
set -a && source .env.test && set +a
npm test
```

lint 스크립트는 없다.

## Architecture

계층: **pipeline → models → db**. `services/`는 주입되는 부수효과 협력자.

- `src/app.js` — `buildApp()` → Fastify 인스턴스, `GET /health`만. 네트워크/DB/크론 없음 → 테스트 가능.
- `src/wire.js` — `buildPipeline()`: env 검증 → Mongo 연결 → 인덱스 보장 → 실제 deps로 `createPipeline`. `server.js`와 `runOnce.js`가 공유.
- `src/server.js` — 실행 엔트리. `buildPipeline` + `buildApp` listen + `startCron`. `RUN_ON_START=true`면 기동 직후 1회 실행.
- `src/runOnce.js` — `npm run once`. 파이프라인 1회 실행 후 `closeMongo`.
- `src/pipeline.js` — `createPipeline(deps).runOnce()`: `newstories.json` → 중복 제거(`models.selectToProcess`) → 항목별 본문 추출/요약 → `upsertSummarized` → `listPending` → `chatNotifier.sendDigest` → `markSent`.
- `src/models/items.js` — `items` 컬렉션. `_id` = HN 스토리 id (Number). 상태: `summarized` → `sent`, 실패 `failed`(retryCount<3) → `dead`.
- `src/db/mongo.js` — 지연 초기화 Mongo 싱글턴 (`connectMongo`/`getDb`/`closeMongo`).
- `src/services/hnClient.js` — HN Firebase API. 요청당 1회 재시도.
- `src/services/articleExtractor.js` — `@extractus/article-extractor`. 실패/빈 본문 시 `null` (throw 안 함).
- `src/services/llmClient.js` — OpenAI SDK 클라이언트. **OpenAI 호환 Chat Completions, Anthropic 아님.**
- `src/services/summarizer.js` — 강제 tool-call `summarize_article` → `{ titleKo, summaryKo }`. 1회 재시도.
- `src/services/digestFormat.js` — `formatDigest(items, now)` → 메시지 문자열 배열 (순수). Synology Chat 링크 마크업 `<url|label>`.
- `src/services/chatNotifier.js` — 다이제스트를 webhook에 `payload=<json>` urlencoded POST.
- `src/cron.js` — `guardReentrancy` (비재진입) + `startCron` (node-cron).

## LLM provider note

`eng`와 동일하게 **OpenAI 호환 Chat Completions API**를 쓴다 (Anthropic/Claude 아님).
`llmClient.js` / `summarizer.js`를 수정할 때 Anthropic SDK 관례를 가정하지 말 것.

## Docs

`docs/superpowers/specs/` 와 `docs/superpowers/plans/` 에 원 설계 스펙과 구현 계획이 있다.
현재 상태의 기준은 코드다.

## Commit Convention

한국어 선호: `[타입] 메시지` — `feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `build`. 관심사당 커밋 하나.
```

- [ ] **Step 5: Docker 빌드 확인 (Docker 사용 가능한 경우)**

Run: `cd hacker_news && docker compose build`
Expected: 이미지 빌드 성공. (Docker 미설치 환경이면 이 스텝은 스킵하고 그 사실을 기록.)

- [ ] **Step 6: 최종 전체 테스트**

Run: `cd hacker_news/server && set -a && source .env.test && set +a && npm test`
Expected: PASS (전체).

- [ ] **Step 7: 커밋**

```bash
cd hacker_news && git add -A && git commit -m "[docs] Dockerfile, compose, README, CLAUDE.md 추가

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Manual Verification (계획 완료 후, 실제 크리덴셜 필요)

실제 `MONGODB_URI` / `OPENAI_*` / `CHAT_WEBHOOK_HN`를 `server/.env`에 넣은 뒤:

1. `cd hacker_news/server && npm run once`
2. 로그에 `run done: processed=N failed=0 sent=N` 확인.
3. Synology Chat 채널에 다이제스트 메시지 1건 도착 확인 (번역 제목 + 요약 + 링크).
4. 같은 명령을 다시 실행 → `toProcess=0`, 새 메시지 없음 (중복 제거 동작 확인).
5. `npm start` 후 `curl localhost:9999/health` → `{"status":"ok"}`.

---

## Self-Review (작성자 체크리스트 결과)

**1. Spec coverage**

| 스펙 항목 | 구현 태스크 |
|---|---|
| HN 신규 수집 (Firebase API) | Task 5 (`hnClient`), Task 12 (`runOnce`) |
| 중복 제거 (500 목록 대상, failed 재시도) | Task 4 (`selectToProcess`), Task 12 |
| 본문 HTML 추출, 실패 시 제목만 | Task 6 (`articleExtractor`), Task 12 |
| url 없는 항목은 HN `text` 사용 | Task 12 (+ Task 2 `htmlToText`) |
| LLM 1회 호출로 번역 + 요약 | Task 7 (`summarizer`) |
| MongoDB 저장 + 상태 전이 | Task 4 (`items` 모델) |
| 다이제스트 1건 전송, 0건이면 무전송 | Task 8 (`digestFormat`), Task 9 (`chatNotifier`), Task 12 |
| webhook 실패 시 다음 run 재전송 | Task 12 (`summarized` 유지), Task 12 테스트 |
| 30분 내부 크론, 비재진입 | Task 10 (`cron`), Task 13 (`server.js`) |
| `/health` 엔드포인트 | Task 11 (`app.js`) |
| 설정 env 목록 | Task 1 (`.env.example`), Task 13 (`wire.js` 검증) |
| 단일 컨테이너 Docker 배포 | Task 14 (`Dockerfile`, compose) |
| 테스트 (`node --test`, fake 주입, 테스트 Mongo) | 각 Task의 테스트 스텝 |
| fetchNewestIds 실패 → run 중단 | Task 12 (`aborted:true`) |
| 비-story/deleted/dead 스킵 | Task 12 |

갭 없음.

**2. Placeholder scan**: 각 코드 스텝에 실제 코드 포함. "적절히 처리" 류 문구 없음. 통과.

**3. Type consistency**: `createHnClient`/`createArticleExtractor`/`createSummarizer`/`createChatNotifier`/`createPipeline` 시그니처가 Task 5–12와 Task 13 `wire.js`에서 일치. `models` 함수명(`selectToProcess`, `upsertSummarized`, `markFailed`, `listPending`, `markSent`, `ensureIndexes`)이 Task 4 정의와 Task 12/13 사용처에서 일치. `formatDigest`가 Task 8에서 정의되고 Task 9에서만 소비됨. 상태 문자열(`summarized`/`sent`/`failed`/`dead`)과 `MAX_RETRY=3`이 Task 4·12에서 일관. 통과.
