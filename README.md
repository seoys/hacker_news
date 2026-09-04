# Hacker News 다이제스트

Hacker News 신규 글을 30분마다 수집해 제목을 한국어로 번역하고 링크 본문을 LLM으로
요약한 뒤, 실행 회차마다 다이제스트 메시지 하나를 Slack 채널로 보낸다.
웹 UI는 없다.

## 요구 사항

- Node.js 22 LTS
- 접근 가능한 MongoDB
- OpenAI 호환 Chat Completions 또는 Anthropic Messages API 키/프록시 (최소 1개, 둘 다도 가능)
- Slack incoming webhook URL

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

1. `topstories.json`(기본, `HN_SOURCE`로 `new`/`best` 선택 가능)에서 스토리 id 목록(최대 500)을 받는다.
2. `items` 컬렉션에 이미 있는 id를 제외한다 (단, `failed` 且 retryCount<3은 재시도).
3. 오래된 것부터 최대 `HN_BATCH_LIMIT`(기본 30)개를 처리: `HN_MIN_SCORE` 미만이면
   스킵, 아니면 링크 본문 추출 → LLM으로 한국어 제목 번역 + 요약 → `items`에
   `summarized`로 저장.
4. `summarized` 항목 전체를 다이제스트 메시지 하나로 묶어 Slack incoming webhook에
   POST하고, 성공하면 `sent`로 표시한다. webhook 실패 시 다음 회차에서 재전송한다.

## 배포 (docker compose, 로컬/수동)

```bash
cp server/.env.example .env
# .env 에 실제 값 입력하고 아래를 추가한다:
#   MONGO_NETWORK=<기존 MongoDB 컨테이너가 붙어있는 docker 네트워크 이름>
docker compose up -d --build
```

이 서비스는 **크론 워커라 인바운드 포트가 필요 없다.** `/health`는 컨테이너 내부
`healthcheck`가 `127.0.0.1:9999`로 폴링하므로 포트를 공개하지 않아도 정상 동작한다.
NAS 호스트에서 `curl http://<nas-ip>:PORT/health` 를 직접 하고 싶을 때만
`docker-compose.yml`의 `ports:` 블록 주석을 해제하고 `.env`에 `HOST_PORT`를 넣는다.

`docker-compose.yml`은 `mongo_net`(external)으로 기존 MongoDB 컨테이너의 네트워크에
조인하므로, `MONGODB_URI`의 호스트를 그 컨테이너 이름(예: `mongo-container`)으로 쓸 수 있다.

### 필요한 환경변수

| 변수 | 필수 | 설명 |
|---|---|---|
| `MONGODB_URI` | ✅ | 예 `mongodb://user:pass@mongo-container:27017/?authSource=admin` (URL 인코딩된 비밀번호) |
| `CHAT_WEBHOOK_HN` | ✅ | Slack incoming webhook URL (`https://hooks.slack.com/services/...`) |
| `MONGO_NETWORK` | ✅ | 기존 MongoDB 컨테이너가 붙어있는 docker 네트워크 이름. 확인: `docker inspect mongo-container --format '{{json .NetworkSettings.Networks}}'` |
| LLM (아래 중 **최소 1개** 세트) | ✅ | OpenAI·Anthropic 둘 다 설정하면 항목마다 번갈아 쓰고, 한쪽 실패 시 다른 쪽으로 폴백 |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | | OpenAI 호환 Chat Completions 백엔드 |
| `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` | | Anthropic Messages API 백엔드 (게이트웨이는 `Authorization: Bearer` 방식) |
| `LLM_ONLY` | | `openai` 또는 `anthropic` — 그 백엔드 하나만 사용(폴백 없음). 디버깅용 |
| `MONGODB_DB` | | 기본 `hacker_news` |
| `HN_SOURCE` | | `top`(기본) / `new` / `best` — HN 스토리 목록 소스 |
| `HN_MIN_SCORE` | | 이 점수 미만 항목은 LLM 요약 없이 스킵. 기본 `0`(끄기). 예 `30`, `50` |
| `HN_CRON` | | 기본 `*/30 * * * *` |
| `HN_BATCH_LIMIT` | | 회차당 LLM 요약 상한. 기본 `30` |
| `FETCH_TIMEOUT_MS` | | HN·본문 fetch 타임아웃, 기본 `10000` |
| `LLM_TIMEOUT_MS` | | LLM 호출 타임아웃(ms), 기본 `45000`. 초과 시 다른 백엔드로 폴백 |
| `MAX_CONTENT_CHARS` | | 기본 `6000` |
| `FETCH_CONCURRENCY` | | 기본 `3` |
| `HOST_PORT` | | `ports:` 블록을 해제했을 때만 사용. 호스트 노출 포트, 기본 `9999` (컨테이너 내부는 항상 9999) |
| `RUN_ON_START` | | `true`면 기동/재배포 직후 파이프라인 1회 즉시 실행 (재진입 가드로 안전). 배포 시 `true` 권장 |

## 배포 (Portainer + GitHub, Synology NAS)

Portainer의 git 기반 Stack으로 배포한다. 이미지는 NAS에서 빌드한다(`build: .`).

**1. GitHub private repo에 push**

```bash
cd hacker_news
git remote add origin https://github.com/<owner>/<repo>.git
git push -u origin main
```

**2. GitHub Personal Access Token 발급** — fine-grained, 대상 repo에 `Contents: Read-only`.
Portainer가 clone할 때 쓴다.

**3. Portainer → Stacks → Add stack → "Git repository"**

- **Repository URL**: `https://github.com/<owner>/<repo>.git`
- **Repository reference**: `refs/heads/main`
- **Compose path**: `docker-compose.yml`
- **Authentication**: on. Username = GitHub 사용자명, Password = 위 PAT
- **Environment variables**: 위 표의 필수 변수 + 원하는 선택 변수를 추가
  (Portainer가 이 값들을 compose의 `${...}` 치환으로 주입한다. 별도 `.env` 파일 불필요)
- **GitOps updates**: on → **Webhook** 선택 → 생성되는 webhook URL 복사

**4. 첫 배포** — "Deploy the stack". NAS에서 이미지를 빌드하고 컨테이너를 띄운다.

**5. GitHub webhook 등록** — repo → Settings → Webhooks → Add webhook
- Payload URL: 3에서 복사한 Portainer webhook URL
- Content type: `application/json`
- Events: `Just the push event`

이후 `git push` → GitHub webhook → Portainer가 자동으로 pull + 재빌드 + 재배포한다.

**6. 확인**

```bash
# NAS SSH 또는 Portainer 로그
docker logs -f hacker-news-digest             # "hacker-news-digest up on :9999, cron ..." + run 로그
docker inspect --format '{{.State.Health.Status}}' hacker-news-digest   # healthy
# (ports: 블록을 해제한 경우) curl http://<nas-ip>:<HOST_PORT>/health   → {"status":"ok"}
```

`RUN_ON_START=true`면 배포 직후 한 번 돌면서 Slack 채널에 다이제스트가 도착한다.
크론(`HN_CRON`)이 이후 30분마다 반복한다.

## LLM 공급자

두 백엔드를 지원하고, 설정된 것만 자동으로 활성화된다.

- **OpenAI 호환 Chat Completions** — `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`.
- **Anthropic Messages API** — `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`.
  `@anthropic-ai/sdk`, 토큰은 `Authorization: Bearer` 로 전송.

양쪽 모두 `summarize_article` 도구를 제공하되 `tool_choice: 'auto'` 로 호출하고
(일부 게이트웨이가 thinking mode에서 강제 tool_choice를 거부), 응답에 도구 호출이
없으면 텍스트에서 `{ titleKo, summaryKo }` JSON을 추출한다. `LLM_TIMEOUT_MS`(기본 45초)
초과 시 그 호출은 실패로 처리된다.

둘 다 설정하면 `summarizerRouter` 가 **항목마다 번갈아**(round-robin) 쓰고,
호출이 실패하면 **다른 백엔드로 폴백**한다. 한쪽만 설정하면 폴백 없이 그 백엔드만 쓴다.
아무것도 설정 안 하면 기동 시 `No LLM backend configured` 로 실패한다.
