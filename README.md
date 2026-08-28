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
cp server/.env.example .env   # 실제 값 입력
docker compose up -d --build
```

컨테이너는 `PORT`(기본 9999)에서 `/health`만 노출하고 크론은 내부에서 돈다. MongoDB는
외부에 이미 떠 있다고 가정하고 `MONGODB_URI`로 연결한다.

## LLM 공급자 주의

`eng` 프로젝트와 동일하게 **OpenAI 호환 Chat Completions API**를 쓴다 (Anthropic 아님).
`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`로 설정한다.
