# syntax=docker/dockerfile:1
# Static build served by nginx, which also forwards /api to the API container.
FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter web...
COPY apps/web apps/web
WORKDIR /repo/apps/web
RUN pnpm exec vite build

FROM nginx:1.27-alpine
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
COPY <<'CONF' /etc/nginx/conf.d/default.conf
server {
  listen 80;
  root /usr/share/nginx/html;
  location /api/ { proxy_pass http://api:4900; proxy_read_timeout 300s; }
  location / { try_files $uri /index.html; }
}
CONF
