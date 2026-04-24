FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --production

COPY tsconfig.json ./
COPY src ./src

CMD ["npx", "tsx", "src/bot/index.ts"]
