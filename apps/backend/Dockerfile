# [ALOK] Backend image (API + worker) with Node.js, Playwright Chromium and Trivy.
# Build from the repo root:  docker build -f apps/backend/Dockerfile .
FROM mcr.microsoft.com/playwright:v1.65.2-noble

# Trivy is copied from Aqua's official image (pinned) rather than downloaded at build time.
COPY --from=aquasec/trivy:0.68.2 /usr/local/bin/trivy /usr/local/bin/trivy
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git tini  && trivy --version  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    TRIVY_CACHE_DIR=/tmp/trivy-cache

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
RUN npm install --omit=dev --workspace=apps/backend --include-workspace-root=false --no-audit --no-fund

COPY packages/shared packages/shared
COPY apps/backend apps/backend

WORKDIR /app/apps/backend
USER pwuser
EXPOSE 4000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/server.js"]
