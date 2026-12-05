# [PARTH] Frontend: build with Vite, serve with nginx (proxies /api to backend-api).
FROM node:22-alpine AS build
WORKDIR /app
# The Windows-generated lockfile omits Linux-only optional deps (rollup native binary), so resolve fresh.
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/frontend/package.json apps/frontend/
RUN npm install --workspace=apps/frontend --include-workspace-root=false --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/frontend apps/frontend
RUN npm run build --workspace=apps/frontend

FROM nginx:1.27-alpine
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html
EXPOSE 80
