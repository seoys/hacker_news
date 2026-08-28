FROM node:22-slim

WORKDIR /app
COPY server/package.json ./
RUN npm install --omit=dev

COPY server/ ./

ENV PORT=9999
EXPOSE 9999
CMD ["node", "src/server.js"]
