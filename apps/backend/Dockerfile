# [ALOK] Backend image (API + worker) with Node.js, Playwright Chromium and the scanner CLIs:
# Trivy (dependencies/misconfig/secrets), Semgrep (SAST), Gitleaks (secrets in git history) and
# k6 (load testing). OWASP ZAP runs as its own container (see docker-compose.yml, profile "zap").
# Build from the repo root:  docker build -f apps/backend/Dockerfile .
FROM mcr.microsoft.com/playwright:v1.65.2-noble

# Static binaries copied from the vendors' official images (pinned), not downloaded by scripts.
COPY --from=aquasec/trivy:0.68.2 /usr/local/bin/trivy /usr/local/bin/trivy
COPY --from=zricethezav/gitleaks:v8.28.0 /usr/bin/gitleaks /usr/local/bin/gitleaks
COPY --from=grafana/k6:2.4.0 /usr/bin/k6 /usr/local/bin/k6

# Semgrep is a Python package; it lives in its own virtualenv (Ubuntu 24.04 forbids system-wide pip).
ARG SEMGREP_VERSION=1.188.0
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git tini python3 python3-venv \
 && python3 -m venv /opt/semgrep \
 && /opt/semgrep/bin/pip install --no-cache-dir "semgrep==${SEMGREP_VERSION}" \
 && ln -s /opt/semgrep/bin/semgrep /usr/local/bin/semgrep \
 && trivy --version && gitleaks version && semgrep --version && k6 version \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    TRIVY_CACHE_DIR=/tmp/trivy-cache \
    SEMGREP_SEND_METRICS=off \
    SEMGREP_ENABLE_VERSION_CHECK=0 \
    K6_NO_USAGE_REPORT=true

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
