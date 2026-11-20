# syntax=docker/dockerfile:1
# API + worker in one process. Build context: the repository root.
FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
WORKDIR /repo/apps/api
RUN pnpm build
ENV API_PORT=4900
EXPOSE 4900
# Migrate, seed (idempotent), then serve. Listens on 0.0.0.0 inside the container; compose publishes it on 127.0.0.1 only.
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && pnpm seed && API_HOST=0.0.0.0 node dist/main.js"]
