FROM node:22-slim

WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

COPY server/ ./

# 빌드 컨텍스트(Portainer git 클론)의 파일 모드가 restrictive하게 들어오는
# 경우가 있어, USER node 로 실행 전에 읽기/디렉터리 진입 권한을 보장한다.
RUN chmod -R a+rX /app && ls -la /app && test -f src/server.js

ENV PORT=9999
EXPOSE 9999
USER node
CMD ["node", "src/server.js"]
