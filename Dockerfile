FROM node:22-slim

WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

COPY server/ ./

ENV PORT=9999
EXPOSE 9999
USER node
CMD ["node", "src/server.js"]
