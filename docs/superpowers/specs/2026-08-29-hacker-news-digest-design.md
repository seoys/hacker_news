# Hacker News 다이제스트 — 설계 문서

- 날짜: 2026-08-29
- 상태: 승인 대기 (사용자 리뷰)
- 위치: `hacker_news/` (독립 프로젝트, `eng/` 패턴 미러링)

## 1. 목적

Hacker News 신규 글을 주기적으로 수집해, 제목을 한국어로 번역하고 링크 본문을
LLM으로 한국어 요약한 뒤, 실행 회차마다 다이제스트 메시지 하나로 Slack
채널에 전송한다. 웹 UI는 만들지 않는다.

## 2. 범위

### 포함
- HN 신규 스토리 수집 (HN 공식 Firebase API)
- 이미 처리한 항목 중복 제거 (MongoDB 상태 기록)
- 외부 링크 HTML 본문 추출
- LLM 1회 호출로 한국어 제목 번역 + 한국어 요약 동시 생성
- 실행당 다이제스트 메시지 1건을 Slack incoming webhook으로 전송
- 서버 내부 크론 스케줄 (기본 30분)
- `/health` 엔드포인트 (Docker 헬스체크용)
- 단일 컨테이너 Docker 배포

### 제외 (YAGNI)
- 웹 UI / 조회 API / 인증
- 수동 트리거 엔드포인트
- PDF·비HTML 본문 파싱 (추출 실패로 처리)
- 재요약/편집 기능, 사용자별 상태
- 알림 채널 다중화 (webhook 1개 고정)

## 3. 접근 방식

채택: **HN 공식 API + 최소 Fastify + 내부 크론**.

- 크롤링은 HTML 파싱 대신 HN Firebase API (`topstories.json`(기본) / `newstories.json` /
  `beststories.json` `HN_SOURCE`로 선택, `item/{id}.json`) 사용. 결과 데이터(`url`, `title`, `by`,
  `time`, `kids`)는 동일하며 마크업 변경에 깨지지 않는다.
- `eng/server`의 `buildApp()` / `server.js` 분리 구조를 그대로 따른다. `app.js`와
  `pipeline.js`는 순수하게 주입된 협력자(services)로만 동작해 fake 주입 테스트가
  가능하고, `server.js`만 실제 I/O(Mongo, LLM 클라이언트, webhook, 크론)를 조립한다.

기각한 대안:
- **실제 HTML 크롤링 (Cheerio)**: HN 마크업 변경에 취약, 페이지네이션 직접 처리,
  rate-limit 위험. 댓글 링크는 어차피 `item?id=` 조합이라 이득이 없다.
- **HTTP 서버 없는 순수 크론 워커**: 헬스체크 불가, `eng` 패턴 이탈, 테스트
  부트스트랩을 새로 작성해야 한다.

## 4. 아키텍처

플레인 JS (ESM), Node 22, 테스트는 `node --test`. `eng/server`와 동일한 스택.

```
hacker_news/
├── CLAUDE.md, README.md, .gitignore, .dockerignore
├── Dockerfile, docker-compose.yml
├── docs/superpowers/specs/
└── server/
    ├── package.json
    └── src/
        ├── server.js        # 엔트리: .env 로드 → Mongo 연결 → 실제 deps 조립 → buildApp → 크론 스케줄 → listen
        ├── app.js           # buildApp({ deps }) → Fastify 인스턴스 (/health 만). 네트워크/DB/크론 없음
        ├── pipeline.js      # runOnce({ deps }) → 크롤 → 중복제거 → 본문추출 → 요약 → 다이제스트 전송
        ├── db/mongo.js      # 지연 초기화 싱글턴 (connectMongo / getDb / closeMongo)
        ├── models/items.js  # items 컬렉션 접근
        ├── services/
        │   ├── hnClient.js         # fetchNewestIds(), fetchItem(id) — HN Firebase API
        │   ├── articleExtractor.js # extract(url) → { text, siteName } | null
        │   ├── llmClient.js        # OpenAI 호환 클라이언트 (env)
        │   ├── summarizer.js       # OpenAI 백엔드: createSummarizer({client,model}) → summarize()
        │   ├── anthropicClient.js  # @anthropic-ai/sdk 클라이언트 (env)
        │   ├── anthropicSummarizer.js  # Anthropic 백엔드: createAnthropicSummarizer(...)
        │   ├── summarizerRouter.js # 여러 백엔드 round-robin + 폴백
        │   └── chatNotifier.js     # createChatNotifier({ webhookUrl }) → sendDigest(items)
        └── util/
            ├── pLimit.js           # 동시성 제한
            └── logger.js
```

계층 규칙 (`eng` 동일): `pipeline → models → db`. `services`는 주입되는 부수효과
협력자. 사용자 대면 로그/에러 메시지는 한국어.

## 5. 설정 (`.env`, `.env.example` 커밋)

| 변수 | 기본값 | 용도 |
|---|---|---|
| `MONGODB_URI` | — | Mongo 연결 문자열 |
| `MONGODB_DB` | `hacker_news` | DB 이름 |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | — | OpenAI 호환 백엔드 (선택) |
| `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` | — | Anthropic 백엔드 (선택). 둘 다 설정 시 round-robin + 폴백. **최소 1개 세트 필수** |
| `LLM_ONLY` | — | `openai`|`anthropic` — 단일 백엔드만 사용(폴백 없음), 디버깅용 |
| `CHAT_WEBHOOK_HN` | — | Slack incoming webhook URL (시크릿) |
| `HN_SOURCE` | `top` | HN 스토리 목록 소스: `top` / `new` / `best` |
| `HN_MIN_SCORE` | `0` | 이 점수 미만 항목은 요약 없이 스킵 (`0`=끄기) |
| `HN_CRON` | `*/30 * * * *` | 크론 식 |
| `HN_BATCH_LIMIT` | `30` | 회차당 LLM 요약 상한 |
| `FETCH_TIMEOUT_MS` | `10000` | 본문/HN fetch 타임아웃 (ms) |
| `LLM_TIMEOUT_MS` | `45000` | LLM 호출 타임아웃 (ms). 초과 시 라우터가 다른 백엔드로 폴백 |
| `MAX_CONTENT_CHARS` | `6000` | LLM에 넘길 본문 최대 길이 |
| `FETCH_CONCURRENCY` | `3` | 본문 fetch 동시성 |
| `PORT` | `9999` | `/health` 서버 포트 |

`CHAT_WEBHOOK_HN`와 `OPENAI_API_KEY`는 시크릿이므로 `.env`(gitignore)에만 두고
`.env.example`에는 빈 값으로 커밋한다.

## 6. 데이터 모델 — `items` 컬렉션

HN 스토리 id를 `_id`로 사용한다 (업서트 자연키 = 중복 방지).

```js
{
  _id: 44631024,            // HN item id (Number)
  hnId: 44631024,
  type: "story",
  title: "Original English title",
  titleKo: "번역된 한국어 제목",
  summaryKo: "한국어 요약 3~5문장",
  url: "https://example.com/article",  // 외부 링크 없으면 null (Ask/Show HN)
  by: "author",
  time: 1724900000,                    // HN 원본 unix time (초)
  hnUrl: "https://news.ycombinator.com/item?id=44631024",
  status: "sent",           // 상태 전이 참고
  extractOk: true,          // 본문 추출 성공 여부 (false면 제목만으로 요약)
  retryCount: 0,
  error: null,              // 마지막 실패 메시지
  firstSeenAt: Date,
  processedAt: Date,        // 요약 완료 시각
  sentAt: Date              // 다이제스트 전송 성공 시각
}
```

인덱스: `{ status: 1 }`, `{ firstSeenAt: -1 }`.

### 상태 전이

```
(신규) ──요약 성공──> summarized ──다이제스트 전송 성공──> sent ──(끝)
   │
   └──처리 중 예외──> failed (retryCount<3, 다음 실행에서 재시도)
                        │
                        └──retryCount>=3──> dead (포기)
```

- `summarized`: LLM 요약까지 끝났으나 아직 전송 안 됨.
- `sent`: 다이제스트 메시지 전송 성공 후 일괄 갱신.
- LLM 요약과 Chat 전송을 분리한다. webhook POST가 실패하면 항목은 `summarized`로
  남아 **다음 실행 다이제스트에 재포함**된다 (재요약 없이 전송만 재시도).

### models/items.js 인터페이스

- `selectToProcess(newestIds, limit)` → 처리 대상 id 배열.
  - 조건: `items`에 없는 id **또는** (`status:'failed'` **그리고** `retryCount<3`)인 id
  - 정렬: id 오름차순 (오래된 것부터)
  - 상한: `limit`개
- `upsertSummarized({ ...fields })` → 요약 결과 저장, `status:'summarized'`, `processedAt` 설정. `firstSeenAt`은 최초 1회만.
- `markFailed(id, error)` → `retryCount++`; 결과가 3 이상이면 `status:'dead'`, 아니면 `status:'failed'`. `error` 기록.
- `listPending()` → `status:'summarized'` 전체 (이번 회차 + 이전 전송 실패분), id 오름차순.
- `markSent(ids)` → 해당 id들을 `status:'sent'`, `sentAt` 설정.
- `skipNonStory(id, reason)` → 기록하지 않음 (no-op 로깅). deleted/dead/비-story 처리용.

## 7. 파이프라인 흐름 — `pipeline.runOnce({ deps })`

`server.js`의 크론이 `HN_CRON` 주기로 호출.

1. **크롤**: `hnClient.fetchStoryIds()` → 소스(`HN_SOURCE`, 기본 topstories)에서 id 배열 (최대
   500). 네트워크 실패 시 로그 남기고 **run 중단** (메시지 없음).
2. **중복 제거**: `models.selectToProcess(ids, HN_BATCH_LIMIT)`.
   - 500개 최신 목록 **전체**를 대상으로 이미 본 id 제거.
   - 남은 것 중 **오래된 것부터 최대 `HN_BATCH_LIMIT`(기본 30)개**.
   - `HN_BATCH_LIMIT`은 "한 회차에 LLM 돌릴 양"의 상한이지 수집 개수가 아니다.
3. **항목별 처리** (동시성 `FETCH_CONCURRENCY`, `pLimit`):
   1. `hnClient.fetchItem(id)` → `{ type, title, url, by, time, text, score, deleted, dead }`.
      `deleted` / `dead` / 비-story → 기록 없이 스킵.
   1a. `HN_MIN_SCORE > 0` 이고 `score < HN_MIN_SCORE` → 기록 없이 스킵 (LLM 호출 안 함).
   2. 본문 확보:
      - `url` 있음 → `articleExtractor.extract(url)`. 성공 시 `text`를
        `MAX_CONTENT_CHARS`로 컷. 실패(null) 시 `extractOk:false` + 제목만 사용.
      - `url` 없음 (Ask/Show HN) → HN item `text` 필드에서 HTML 태그 제거해 사용.
   3. `summarizer.summarize({ title, text, url })` → `{ titleKo, summaryKo }`.
   4. `models.upsertSummarized({ id, type, title, titleKo, summaryKo, url, by, time, hnUrl, extractOk })`.
   5. 이 항목 처리 중 예외 → `models.markFailed(id, err)`, run은 계속.
4. **다이제스트 전송**: `models.listPending()` → `status:'summarized'` 전부. 0건이면
   **아무것도 보내지 않는다**.
   - `chatNotifier.sendDigest(pending)` 성공 → `models.markSent(pendingIds)`.
   - 실패 → 로그만. 상태 유지 → 다음 run에서 재전송.
5. **run 요약 로그**: 처리 n건 / 전송 m건 / 실패 k건.

크론은 **비재진입**이다. `server.js`가 실행 중 플래그를 들고 있어, 이전 run이 끝나지
않았으면 이번 tick을 스킵한다.

### 백로그 동작 (합의된 트레이드오프)

- 30분 내 신규 글이 `HN_BATCH_LIMIT`를 넘으면 초과분은 다음 회차로 밀린다. 하루 상한
  30 × 48 = 1,440건으로 평상시 HN 유입량을 커버한다.
- 유입 폭증으로 백로그가 계속 쌓이면, 미처리 글이 500개 최신 목록 밖으로 밀려나
  누락될 수 있다. 대응: `HN_BATCH_LIMIT` 상향 또는 `HN_CRON` 주기 단축 (둘 다 env).
- "이미 봤음"의 기준은 상태 무관 (`sent` / `summarized` / `dead` 모두). 예외는
  `failed` 且 `retryCount<3` (재처리 대상).

## 8. 서비스 상세

### hnClient.js
- base `https://hacker-news.firebaseio.com/v0`, `fetch` 사용.
- `fetchStoryIds()` → `GET /{top,new,best}stories.json` (`source` 옵션, 기본 `top`) → Number 배열.
- `fetchItem(id)` → `GET /item/{id}.json` → 객체.
- `FETCH_TIMEOUT_MS` 타임아웃 (`AbortController`). 실패 시 1회 재시도 후 throw
  (`eng`의 `visionExtract` 재시도 패턴).

### articleExtractor.js
- `@extractus/article-extractor`의 `extract(url)` → `content`(HTML) → 태그 제거 →
  순수 텍스트로 정규화.
- User-Agent 헤더 지정, `FETCH_TIMEOUT_MS` 적용.
- PDF / 비HTML / 파싱 실패 / 빈 본문 → `null` 반환 (throw 아님).

### LLM 백엔드 (2종, 설정된 것만 활성)
공통 계약: `summarize({ title, text, url }) → { titleKo, summaryKo }` 형태의 bare async
함수. 파싱 실패 시 1회 재시도 후 throw. `summaryKo`는 2000자로 캡.

- **OpenAI 호환** — `llmClient.js`(`OPENAI_API_KEY`/`OPENAI_BASE_URL`로 OpenAI SDK 생성)
  + `summarizer.js`(`createSummarizer({client, model})`, `client.chat.completions.create`에
  `summarize_article` 도구 제공 + `tool_choice: 'auto'`).
- **Anthropic** — `anthropicClient.js`(`@anthropic-ai/sdk`, `ANTHROPIC_AUTH_TOKEN`/
  `ANTHROPIC_BASE_URL`을 env에서 자동 인식, Bearer 인증) + `anthropicSummarizer.js`
  (`createAnthropicSummarizer({client, model})`, `client.messages.create`에
  `summarize_article` 도구 + `tool_choice: {type:'auto'}`, `content[].type === 'tool_use'`
  블록에서 `input` 파싱).
- **강제 tool_choice 안 씀** — 일부 게이트웨이가 "thinking mode"에서 object/required
  `tool_choice`를 400으로 거부. 대신 시스템 프롬프트로 도구 사용을 지시하고,
  응답에 도구 호출이 없으면 `util/extractJson.js`로 텍스트에서
  `{titleKo, summaryKo}` JSON을 추출한다. 그래도 실패하면 재시도 → 라우터 폴백.

프롬프트 요지(양쪽 동일): "제목을 자연스러운 한국어로 번역하라. 본문을 한국어
3~5문장으로 요약하라. 본문이 없으면 제목만으로 추정 요약하되 추정임을 명시하라."

### summarizerRouter.js
- `createSummarizerRouter({ backends, logger })` → bare async `summarize(input)`.
- `backends`: `[{ name, summarize }]`. 호출마다 primary 백엔드를 rotate(round-robin),
  primary가 throw하면 회전 순서상 다음 백엔드로 폴백. 전부 실패하면 throw.
- 백엔드 1개면 폴백 없이 그 백엔드만. 동시 호출은 각기 다른 primary를 받음.
- `wire.js`가 `OPENAI_*` / `ANTHROPIC_*` 존재 여부로 backends를 구성. 둘 다 없으면
  `No LLM backend configured` throw.

### chatNotifier.js
- `createChatNotifier({ webhookUrl })` → `sendDigest(items)`.
- Slack incoming webhook: `POST`, `Content-Type: application/json`, body는 raw
  JSON `{ "text": "..." }`.
- 응답이 2xx가 아니면 응답 본문(예: `invalid_payload`, `no_text`)을 포함해 throw.
  성공 시 Slack은 200 + 본문 `ok`를 반환한다.
- 메시지가 너무 길면 (>3500자) 항목 경계로 나눠 여러 메시지를 순차 전송. 모든
  분할 전송이 성공해야 전체 성공으로 간주.

## 9. 다이제스트 메시지 형식

Slack 마크업: 링크 `<url|label>`, 볼드 `*bold*`, 줄바꿈 `\n`.

```
📰 *Hacker News 신규 5건* · 2026-08-29 14:30

*1. 한국어로 번역된 제목*
원문: <https://example.com/article|example.com> · <https://news.ycombinator.com/item?id=44631024|💬 HN>
한국어 요약 3~5문장…

**2. 또 다른 번역 제목**
원문: <https://news.ycombinator.com/item?id=44631099|💬 HN (외부 링크 없음)>
한국어 요약…
```

- 헤더의 건수/시각은 이번 전송 대상(`listPending()`) 기준.
- `extractOk:false` 항목은 요약 끝에 `(제목 기반 추정 요약)` 표기.
- `url`이 null이면 "원문" 줄에 HN 링크만 두고 `(외부 링크 없음)` 표기.

## 10. 에러 처리

| 지점 | 처리 |
|---|---|
| `fetchNewestIds` 실패 | 로그 + run 중단, 메시지 없음 |
| Mongo 연결 실패 (기동 시) | `server.js` 크래시 (프로세스 재시작 유도) |
| Mongo 오류 (run 중) | 로그 + 해당 tick 스킵 |
| 항목 fetch/추출/요약 실패 | 항목만 `failed` (retry<3) → `dead`, run 계속 |
| Chat webhook 실패 | 로그, `summarized` 유지 → 다음 run 재전송 |
| 크론 재진입 | 실행 중 플래그로 tick 스킵 |
| 비-story / deleted / dead 항목 | 기록 없이 스킵 |

## 11. 테스트 (`node --test`, `eng` 방식)

- `pipeline.test.js` — fake `hnClient` / `articleExtractor` / `summarizer` /
  `chatNotifier` + 테스트 Mongo. 검증: 신규 선별, `HN_BATCH_LIMIT` 상한,
  `failed`→재시도→`dead` 승격, 전송 실패 후 다음 run 재포함, 0건 무전송,
  `extractOk:false` 시 제목만 요약 경로.
- `hnClient.test.js` — `fetch` 스텁, 타임아웃/재시도.
- `articleExtractor.test.js` — HTML→텍스트 정규화, 실패 시 `null`.
- `summarizer.test.js` — 강제 tool-call 응답 파싱, 재시도.
- `chatNotifier.test.js` — `payload` 폼 인코딩, non-2xx/`success:false` throw, 분할 전송.
- `models.test.js` — 업서트/상태전이/`selectToProcess` 쿼리 (테스트 Mongo).
- `health.test.js` — `buildApp()`의 `/health`.
- 테스트 Mongo는 `server/.env.test` (gitignore). `set -a && source .env.test && set +a`
  후 `npm test`.

## 12. 배포

`eng`와 동일한 단일 컨테이너 방식. `Dockerfile`이 `server/`를 빌드하고 컨테이너는
`PORT`(기본 9999)에서 `/health`만 노출한다. 크론은 컨테이너 내부에서 돈다. MongoDB는
외부(별도 컨테이너 또는 NAS 패키지)에 이미 떠 있다고 가정하고 `MONGODB_URI`로 연결.

```bash
cp server/.env.example .env   # 실제 값 채우기
docker compose up -d --build
```

## 13. 오픈 이슈 / 향후

- HN API 스토리 목록은 500개 상한. 유입 폭증 시 누락 가능 (§7 참고).
- 요약 품질은 `OPENAI_MODEL` 선택에 좌우됨. 초기엔 저비용 모델로 시작해 조정.
- 필요 시 나중에 조회 API나 재전송 커맨드를 추가할 수 있으나 현재 범위 밖.
