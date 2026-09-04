# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hacker News 신규 글을 30분마다 수집 → 제목 한국어 번역 + 링크 본문 LLM 요약 →
실행 회차마다 다이제스트 1건을 Slack incoming webhook으로 전송하는 백엔드 서비스.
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
- `src/pipeline.js` — `createPipeline(deps).runOnce()`: `hnClient.fetchStoryIds()` (기본 topstories) → 중복 제거(`models.selectToProcess`) → 항목별: `HN_MIN_SCORE` 미만 스킵 → 본문 추출/요약 → `upsertSummarized` → `listPending` → `chatNotifier.sendDigest` → `markSent`.
- `src/models/items.js` — `items` 컬렉션. `_id` = HN 스토리 id (Number). 상태: `summarized` → `sent`, 실패 `failed`(retryCount<3) → `dead`.
- `src/db/mongo.js` — 지연 초기화 Mongo 싱글턴 (`connectMongo`/`getDb`/`closeMongo`).
- `src/services/hnClient.js` — HN Firebase API. `fetchStoryIds()`(`source`: top/new/best) + `fetchItem(id)`. 요청당 1회 재시도.
- `src/services/articleExtractor.js` — `@extractus/article-extractor`. 실패/빈 본문 시 `null` (throw 안 함).
- `src/services/llmClient.js` — OpenAI SDK 클라이언트 (OpenAI 호환 Chat Completions).
- `src/services/summarizer.js` — OpenAI 백엔드. `summarize_article` 도구 제공 + `tool_choice:'auto'` (일부 게이트웨이가 thinking mode에서 강제 tool_choice 거부) + `util/extractJson.js` 텍스트 폴백. → `{ titleKo, summaryKo }`, 1회 재시도, summaryKo 2000자 캡.
- `src/services/anthropicClient.js` / `anthropicSummarizer.js` — Anthropic 백엔드. `@anthropic-ai/sdk` Messages API, `tool_choice:{type:'auto'}` + 텍스트 폴백. env(`ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_BASE_URL`)로 게이트웨이 Bearer 인증.
- `src/util/extractJson.js` — 문자열에서 첫 JSON 객체 추출 (```json 펜스/산문 허용). LLM이 도구 대신 텍스트로 답할 때 폴백.
- `src/services/summarizerRouter.js` — 여러 백엔드를 round-robin + 실패 시 폴백으로 묶음. `wire.js`가 설정된 provider로 구성.
- `src/services/digestFormat.js` — `formatDigest(items, now)` → 메시지 문자열 배열 (순수). Slack 마크업: 링크 `<url|label>`, 볼드 `*text*`.
- `src/services/chatNotifier.js` — 다이제스트를 Slack incoming webhook에 JSON body(`{"text":...}`, `application/json`) POST. 200이면 성공, 4xx면 에러 본문 포함해 throw.
- `src/cron.js` — `guardReentrancy` (비재진입) + `startCron` (node-cron).

## LLM provider note

두 백엔드 지원: **OpenAI 호환 Chat Completions**(`OPENAI_*`)와 **Anthropic Messages API**(`ANTHROPIC_*`).
설정된 것만 활성화, 둘 다면 round-robin + 폴백. `llmClient.js`/`summarizer.js`는 OpenAI SDK
관례(Chat Completions, `tool_choice`), `anthropicSummarizer.js`는 Anthropic SDK 관례(Messages API,
`content[].type === 'tool_use'`)를 따른다 — 섞지 말 것.

## Docs

`docs/superpowers/specs/` 와 `docs/superpowers/plans/` 에 원 설계 스펙과 구현 계획이 있다.
현재 상태의 기준은 코드다.

## Commit Convention

한국어 선호: `[타입] 메시지` — `feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `build`. 관심사당 커밋 하나.
