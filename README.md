# Assurance Orchestrator

End-to-End Application Assurance & Security Testing Orchestration Platform, built to the
*Team Engineering Blueprint (JS Edition)*. It is a plain JavaScript ES-module npm-workspaces
monorepo, and each member's code lives in that member's own folders.

| Member | Track | Folders |
|---|---|---|
| **Parth** | React dashboard (Vite + Tailwind) | `apps/frontend/**` |
| **Shrish** | Express REST API, JWT/RBAC, SSRF guard, idempotent scheduling, Swagger | `apps/backend/src/{api,models,middleware}/**`, `src/server.js` |
| **Alok** | BullMQ worker, fencing tokens, heartbeats, stale-run sweeper, retries, cancellation, Docker | `apps/backend/src/worker/**`, `src/worker.js`, `docker-compose.yml`, `apps/backend/Dockerfile`, `tests/reliability/**` |
| **Ayushman** | Playwright, Trivy/Semgrep, ZAP and k6 adapters, registry, normalizer | `apps/backend/src/adapters/**`, `tests/adapters/**` |
| *Frozen contract* | Shared constants, API, job and adapter contracts | `packages/shared/src/**` |

`apps/backend/src/config/` holds the env, connection, logger and seed helpers that both the API and the worker use.

## Architecture

```
React UI ──HTTP/JWT──▶ Express API ──createJobPayload──▶ Redis (BullMQ "test-runs")
   ▲  poll /runs/:id every 2s │  SSRF guard (DNS-resolved)          │
   │                          ▼                                     ▼
   └──────────────────── MongoDB ◀──fenced writes {_id, attemptToken}── Worker(s) ──getAdapter()──▶ Playwright / Trivy / Semgrep
                                         ▲ heartbeat 5s · sweeper 15s (stale > 30s → re-enqueue, max 3)
```

## Run it

> **Deploying live?** `deploy/server-setup.sh` sets up any fresh Ubuntu 24.04 server in one command, with automatic HTTPS.
> Guides: [Azure for Students](docs/DEPLOY_AZURE.md) (no credit card) · [Oracle Cloud Always Free](docs/DEPLOY_ORACLE.md).

### Option A: full stack in Docker (recommended)
```powershell
docker compose up --build              # UI http://localhost:8080 · API docs http://localhost:4000/api/docs
docker compose up --build --scale worker=2
docker compose --profile zap up --build   # also start OWASP ZAP (~1-2 GB RAM)
docker compose exec backend-api node src/config/seed.js   # demo accounts
```

### Option B: local dev (hot reload)
Requirements: Node 20+, MongoDB 7, and Redis 6.2+. The infra can come from Docker, Atlas or Upstash.
```powershell
npm install
copy .env.example .env
npm run infra:up                        # mongodb + redis containers
npm run browsers:install --workspace=apps/backend   # Chromium for the Playwright adapter
npm run seed
npm run dev                             # API :4000 + worker + UI :5173
```

### Option C: UI only, no backend
```powershell
npm run dev:mock                        # VITE_USE_MOCK=true, simulated QUEUED→RUNNING→SUCCEEDED
```

Demo logins (from `npm run seed` or mock mode):
- `admin@assurance.test` / `Admin@12345` (ADMIN)
- `tester@assurance.test` / `Tester@12345` (TESTER)

## Scanners

| Engine (Run dialog) | Tool | Target | Finds |
|---|---|---|---|
| **PLAYWRIGHT** | Playwright (headless Chromium) | Live website URL | HTTP errors, JS/console errors, broken links and images, missing security headers |
| | axe-core | same page | WCAG 2.0/2.1 A and AA accessibility violations |
| | built-in checks | same page | Cookies missing Secure/HttpOnly/SameSite; TLS certificate expiring or expired; TLS 1.0/1.1 |
| **TRIVY** → Trivy | Trivy | Git repo URL, or container image (`scanType: image`) | Vulnerable dependencies (CVEs), misconfigurations, secrets in current files |
| **TRIVY** → Semgrep | Semgrep (`p/default` ruleset) | Git repo URL | Insecure code patterns (SAST): SQL injection, XSS, unsafe deserialization… |
| **TRIVY** → Gitleaks | Gitleaks (`--redact`) | Git repo URL | Secrets anywhere in the last N commits of git history (default 500) |
| **ZAP** → baseline | OWASP ZAP 2.17 (spider + passive rules) | Live website URL | Web vulnerabilities visible without attacking: missing CSP/anti-clickjacking, insecure cookies, info leaks, outdated JS libraries… |
| **ZAP** → full | OWASP ZAP active scan | Live website URL | Adds attack payloads: SQL injection, XSS, path traversal, command injection… **ownership confirmation required** |
| **K6** | Grafana k6 2.4 | Live website URL | Error rate and p95 latency under load (up to 50 virtual users, 120 s). **Ownership confirmation required** |

#### OWASP ZAP and k6
- **ZAP runs as its own container**, only when the `zap` profile is enabled (it needs ~1 GB RAM, up to 2 GB while scanning):
  `docker compose --profile zap up -d --build`. Without it, ZAP runs fail with "OWASP ZAP is not reachable".
  Set `ZAP_API_KEY` to a random value in production (`deploy/server-setup.sh` generates one). On a server, add
  `COMPOSE_PROFILES=zap` to `.env` to start ZAP with the stack (use a VM with at least 4 GB RAM).
- ZAP sits on an isolated `scanner` network (no route to MongoDB/Redis), crawls only the target URL's subtree, and skips
  private/internal addresses. Crawl ≤ 5 min, active scan ≤ 10 min. One ZAP scan at a time per worker (ZAP keeps one session).
- k6 sends one request per virtual user per second, blocks private IP ranges (`--blacklist-ip`), and is capped at 50 users / 120 s.
- **Active scans and load tests can harm a site and are illegal against systems you don't own.** The Run dialog requires a
  confirmation checkbox, and the API rejects `ZAP mode: full` and `K6` runs without `config.confirmOwnership: true` (HTTP 400).
  Run timeouts for ZAP and k6 are derived server-side from the scan limits.

### AI "Explain & suggest fix" (optional)
Each finding's expanded row can show an **Explain & suggest fix** button. It sends that one finding (title, location,
evidence, tool hint and scan target) to an AI model and shows a tailored explanation and fix.

| Provider | Key | Default model | Cost |
|---|---|---|---|
| **Google Gemini** (Google AI Studio) | `GEMINI_API_KEY` from aistudio.google.com → *Get API key* | `gemini-3.6-flash` | Free tier (daily limits); paid tier optional |
| **Anthropic Claude** | `ANTHROPIC_API_KEY` from platform.claude.com | `claude-opus-5-5` | ~2–4 US cents per suggestion |

- **Off unless configured:** set one key (`.env`, or the shell before `docker compose up`). The provider is picked from
  whichever key is set, or forced with `AI_PROVIDER`; `AI_MODEL` overrides the model. No key: the button is hidden and the endpoint returns 503.
- **Free-tier privacy:** on Google AI Studio's free tier, Google may use prompts and answers to improve its products,
  and human reviewers may read them. Only use it with findings you are happy to share (public repos, test sites).
- **Caching and limits:** answers are cached on the finding, so viewing again costs nothing; **Regenerate** makes a new call.
  Fresh calls are limited per user (`AI_RATE_LIMIT_MAX`, default 30/hour).
- **Safety:** finding text comes from scanned third-party content, so it's sent as delimited untrusted data and the
  answer is shown as plain text, never HTML. Gitleaks secrets are already redacted before they reach the model.
- Endpoints: `GET /api/ai/status`, `POST /api/runs/:id/findings/:findingId/suggest-fix[?refresh=true]` (TESTER/ADMIN).

The Docker image already contains Trivy, Semgrep, Gitleaks and k6. For local dev, put `trivy`, `semgrep`, `gitleaks`, `k6`
and `git` on PATH. ZAP is supported through Docker Compose only (its API answers only to the `zap` hostname).

## Tests
```powershell
npm test                    # everything
npm run test:api            # RBAC, SSRF (127.0.0.1 / 169.254.169.254 → 400), idempotency, cancel
npm run test:reliability    # transient retry, mid-run cancel, crash recovery + fencing
npm run test:adapters       # fixture normalization, real Chromium, process kill on abort
```
The API and reliability suites use an in-memory MongoDB (`mongodb-memory-server`), so they don't need Docker.

### Full-stack end-to-end test (live stack)
`apps/backend/tests/e2e/full-stack.e2e.js` exercises the live deployment: real DNS SSRF checks, RBAC, an idempotent
Playwright run through Redis/BullMQ and the worker, cancellation of running and queued runs, **killing the worker
container mid-run** (recovered through the stale sweeper and fencing), a real Trivy repo scan, and the React UI driven by Chromium.
```powershell
docker compose --env-file .env.docker up -d --build      # .env.docker remaps host ports (UI :8081, Mongo :27018, Redis :6381)
docker compose --env-file .env.docker exec backend-api node src/config/seed.js
npm run test:e2e                                          # E2E_TRIVY=0 / E2E_DOCKER=0 skip the slow or destructive parts
```

## Key behaviours
- **RBAC:** ADMIN manages projects and targets; TESTER and ADMIN trigger and cancel runs. The first account registered on a fresh install becomes ADMIN.
- **SSRF:** only `http`/`https` URLs are accepted. The hostname is resolved with `dns.promises.lookup({all:true})`, and a URL is rejected if any of its addresses is loopback, RFC1918, link-local or metadata, CGNAT, multicast, or the IPv6 or IPv4-mapped equivalent. The check runs when a target is registered, again on `POST /api/runs`, and again in the worker right before execution (defeats DNS rebinding). Playwright navigations, redirects and link probes are checked too.
- **Idempotency:** the client sends a UUID `idempotencyKey`, and a unique index on `(projectId, idempotencyKey)` enforces it. A retry returns the existing run with HTTP 200. BullMQ job ids are deterministic (`run-<id>-a<attempt>`).
- **Fencing:** each claim gets a fresh `attemptToken`. Every write filters on `{_id, attemptToken}`, so a late stale worker can't overwrite a newer attempt.
- **Retries:** transient errors are retried with exponential backoff (2s, 4s, 8s). Permanent errors fail immediately.
- **Cancellation:** the worker checks `cancelRequested` every 2s and calls `AbortController.abort()`. The adapter then closes the browser or kills the CLI process.

`legacy-ts/` holds the earlier TypeScript scaffold. It isn't part of the workspaces and can be deleted.
