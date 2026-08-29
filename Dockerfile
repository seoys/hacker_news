FROM node:22-slim

WORKDIR /app
COPY --chown=node:node server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node server/ ./

# 빌드 시점 검증: COPY 가 소스를 못 가져왔으면 여기서 빌드가 실패하고
# ls 출력이 빌드 로그에 남는다 (crash-loop 대신 명확한 빌드 에러).
RUN ls -la /app && test -f /app/src/server.js

ENV PORT=9999
EXPOSE 9999
USER node
CMD ["node", "src/server.js"]
