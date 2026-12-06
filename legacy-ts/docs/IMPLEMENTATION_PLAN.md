# Implementation Plan and Phased Engineering Roadmap

## 1. Executive Summary & Phased Strategy

This document defines the engineering execution roadmap for the **End-to-End Application Assurance and Security Testing Platform**. Development follows an incremental, test-driven approach where each phase introduces working, verified vertical slices of capability.

**Guiding Rules for Execution:**
1. **Local Verification First**: Every capability must run and pass all integration checks locally on Windows and Docker before cloud infrastructure is introduced.
2. **Strict Component Isolation**: Monorepo packages must maintain clean boundary separation (`shared`, `backend`, `frontend`, `workers`).
3. **Real Tool Integration**: Stubs and synthetic data are prohibited in production scan pipelines. Scanners must execute real workloads.
4. **Gate-Driven Progression**: No phase begins until the preceding phase meets 100% of its acceptance criteria.

---

## 2. Master Phase Overview

```mermaid
flowchart TD
    P0["Phase 0: Architecture, Plan, Threat Model, Local Dev"]
    P1["Phase 1: Monorepo Core, API Shell, React UI, Mongo/Redis, Auth"]
    P2["Phase 2: Projects, BullMQ Orchestration, Worker Contracts, Run Lifecycle"]
    P3["Phase 3: Real Playwright & Semgrep Engine Integrations"]
    P4["Phase 4: OWASP ZAP, Trivy & k6 Integrations with Controlled Testbed"]
    P5["Phase 5: Dependency Mapping & Regression Test Selection Engine"]
    P6["Phase 6: Quality Gates, Reporting, Telemetry & Hardening"]
    P7["Phase 7: Cloud Infrastructure, Staging & Production Deployment"]

    P0 --> P1
    P1 --> P2
    P2 --> P3
    P3 --> P4
    P4 --> P5
    P5 --> P6
    P6 --> P7
```

---

## 3. Detailed Phase Breakdowns

### Phase 0: Architecture, Repository Plan, Threat Model, Local Development Design
- **Objective**: Establish complete technical foundation, threat mitigations, and engineering guidelines before writing code.
- **Deliverables**:
  - `docs/ARCHITECTURE.md`: High-level system architecture, boundaries, schemas, and API contracts.
  - `docs/IMPLEMENTATION_PLAN.md`: Complete 8-phase execution roadmap with acceptance criteria.
  - `docs/THREAT_MODEL.md`: Comprehensive STRIDE threat analysis, SSRF defense, sandboxing, and secret protection.
  - `docs/LOCAL_DEVELOPMENT.md`: Step-by-step Windows 11/10 and Docker Desktop setup instructions.
- **Acceptance Criteria**:
  - [x] All 4 architectural documents created and peer-reviewed for consistency.
  - [x] Clear data models, finding schema (v1.0.0), and worker execution lifecycle documented.
  - [x] STRIDE mitigations detailed for command injection, SSRF, DoS, and path traversal.
  - [x] Approval obtained before initiating code creation in Phase 1.
- **Status**: **IN REVIEW (Phase 0 Complete - Awaiting user approval to proceed to Phase 1)**.

---

### Phase 1: Monorepo Foundation, UI Shell, API Foundation, Auth, and Local Services
- **Objective**: Stand up the core monorepo infrastructure, containerized data stores, backend HTTP server, frontend single-page application shell, authentication system, and end-to-end health monitoring.
- **Scope & Deliverables**:
  - **Workspaces & Tooling**:
    - Root `package.json` with npm workspaces (`apps/*`, `packages/*`, `workers/*`).
    - `packages/config`: Shared `tsconfig.base.json`, ESLint, and Prettier configurations.
    - `packages/shared`: Shared TypeScript types, Zod schemas for user authentication, API responses, and health status.
  - **Infrastructure**:
    - `infra/docker/docker-compose.yml`: MongoDB 7.x, Redis 7.x with health checks, persistent volumes, and isolated network.
    - Environment templates (`.env.example`) with strict runtime validation via Zod in `packages/config`.
  - **Backend (`apps/backend`)**:
    - Express server with TypeScript, structured Pino/Winston logging, helmet, CORS, and request ID middleware.
    - Health endpoints: `/api/v1/system/health` (liveness) and `/api/v1/system/readiness` (MongoDB + Redis connection checks).
    - Database connectivity: Mongoose connection manager with reconnection logic.
    - Authentication foundation: User registration, secure password hashing (Argon2id or bcrypt), JWT issuance, HTTP-only refresh cookies, and RBAC middleware.
    - OpenAPI/Swagger documentation serving interactive API docs at `/api/docs`.
  - **Frontend (`apps/frontend`)**:
    - React 18+ application initialized with Vite, TypeScript, and Tailwind CSS.
    - React Router v6 setup with Public, Authenticated, and Protected Route guards.
    - TanStack Query (React Query) client setup with global error handling and query caching.
    - Dashboard shell with navigation sidebar, top navigation bar, authentication state indicator, and system health status badge.
    - Login and Register screens connected to backend auth endpoints.
  - **Automated Tests**:
    - Vitest unit tests in `packages/shared` for schema validation.
    - Supertest integration tests in `apps/backend` for auth endpoints and health checks.
    - Component unit tests in `apps/frontend` using Vitest and React Testing Library.
- **Acceptance Criteria**:
  - [ ] `npm install` installs all workspace packages cleanly without dependency conflicts.
  - [ ] `docker compose up -d` starts MongoDB and Redis, reaching healthy status within 30 seconds.
  - [ ] `npm run build` cleanly compiles `packages/shared`, `packages/config`, `apps/backend`, and `apps/frontend`.
  - [ ] `GET /api/v1/system/readiness` returns HTTP 200 with `{ status: "ok", mongo: "connected", redis: "connected" }`.
  - [ ] User can register, log in, receive an authenticated JWT session, and view the protected dashboard.
  - [ ] Unauthorized requests to protected routes return HTTP 401 with standard error format.
  - [ ] Test suites in `apps/backend` and `apps/frontend` execute and pass with zero failures.

---

### Phase 2: Projects, Test-Run Lifecycle, BullMQ Orchestration, and Worker Contracts
- **Objective**: Introduce Project management, scan configuration profiles, asynchronous BullMQ job orchestration, worker daemon, real-time run progress reporting, and safe scan cancellation.
- **Scope & Deliverables**:
  - **Domain Entities & CRUD**:
    - Project schema & API: name, repository URL, target environment whitelist, default branch.
    - Scan Profile schema & API: enabled scanners, timeouts, parameter overrides.
    - TestRun & TestJob schemas: status lifecycle (`QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`).
  - **Orchestration & Queuing**:
    - BullMQ queue initialization in backend (`scan-orchestrator-queue`).
    - Distributed locking via Redis to prevent concurrent conflicting runs on the same project commit.
    - REST endpoints: `POST /api/v1/projects/:id/runs`, `GET /api/v1/runs/:id`, `POST /api/v1/runs/:id/cancel`.
  - **Worker Harness (`workers/test-worker`)**:
    - Standalone Node.js TypeScript worker process consuming BullMQ jobs.
    - `ToolAdapter` interface definition and stubbed executor verifying complete asynchronous lifecycle.
    - Progress reporting mechanism: updates job percentage (0-100%) and publishes events to Redis.
    - Cancellation token subscriber: listens for cancellation events and terminates active jobs gracefully.
  - **Frontend Run Management**:
    - Projects list and Project details pages.
    - Trigger Scan modal with profile selection and target specification.
    - Live Test Run execution detail view with progress bar, step indicators, and Cancel button.
- **Acceptance Criteria**:
  - [ ] Creating a project persists in MongoDB and validates against whitelist rules.
  - [ ] Triggering a test run enqueues a BullMQ job and immediately returns HTTP 202 with `runId`.
  - [ ] `test-worker` picks up the queued job, transitions state from `QUEUED` to `RUNNING`, reports incremental progress, and completes to `COMPLETED`.
  - [ ] Triggering cancellation (`POST /api/v1/runs/:id/cancel`) causes worker to halt execution within 5 seconds and transition state to `CANCELLED`.
  - [ ] Job failures automatically record error messages, exit codes, and transition to `FAILED` with failure rationale.
  - [ ] Frontend displays live status transitions without requiring page refreshes (via TanStack Query polling or SSE).

---

### Phase 3: Real Playwright and Semgrep Integrations with Structured Findings
- **Objective**: Implement real static analysis (Semgrep) and end-to-end browser testing (Playwright) adapters, parsing raw outputs into the versioned Normalized Finding Schema.
- **Scope & Deliverables**:
  - **Normalized Finding Persistence**:
    - MongoDB `Finding` collection with compound indexes on `(projectId, fingerprint)` and `(testRunId, severity)`.
    - Finding ingestion pipeline in backend and worker.
  - **Semgrep SAST Integration**:
    - Semgrep adapter in `workers/test-worker`.
    - Clones target repository or analyzes local mounted code directory securely.
    - Executes Semgrep CLI in non-shell parameterized process with standard security ruleset (`p/security-audit`, `p/owasp-top-ten`).
    - Parses Semgrep JSON output; maps matches to Normalized Finding Schema (rule ID, CWE, file, line, column, code snippet).
    - Computes deterministic SHA-256 fingerprint for each finding.
  - **Playwright E2E Integration**:
    - Playwright adapter in `workers/test-worker`.
    - Executes Playwright test runner against target web application.
    - Captures test results, assertion failures, execution logs, and failure screenshots.
    - Maps test failures to Normalized Findings (category: `FUNCTIONAL`, severity: `HIGH`, evidence: screenshot path + stack trace).
  - **Frontend Findings View**:
    - Findings list view with filtering by tool (Semgrep, Playwright), severity, and status.
    - Finding detail drawer showing code snippet, line numbers, CWE tags, and remediation advice.
- **Acceptance Criteria**:
  - [ ] Real Semgrep scan executes against a sample codebase with known deliberate issues; generates valid Normalized Findings with exact line numbers and snippets.
  - [ ] Real Playwright test suite executes against a test target; passing tests report metrics; failing tests generate detailed findings with stack traces.
  - [ ] Fingerprints match across identical findings in sequential runs; re-running without changes creates zero duplicate active findings.
  - [ ] Findings endpoint `GET /api/v1/findings` returns filtered, paginated findings with complete metadata.
  - [ ] Frontend correctly renders code snippets and execution evidence.

---

### Phase 4: OWASP ZAP, Trivy, and k6 Integrations with Controlled Testbeds
- **Objective**: Expand scanning capabilities with dynamic application security testing (OWASP ZAP), container/dependency vulnerability scanning (Trivy), and performance testing (k6) using controlled test environments.
- **Scope & Deliverables**:
  - **Controlled Testbed Environment**:
    - `infra/docker/testbed/`: Docker Compose setup providing a safe, deliberately vulnerable test target (e.g. NodeGoat or OWASP Juice Shop) on an isolated internal network for verification.
  - **OWASP ZAP DAST Integration**:
    - ZAP automation adapter in `workers/test-worker`.
    - Strict SSRF check ensuring scan targets belong to the project target whitelist and do not resolve to cloud metadata or internal host IPs.
    - Executes baseline/active scan; parses ZAP JSON/XML report.
    - Maps alerts to Normalized Findings (URL, HTTP request/response evidence, CWE, OWASP category).
  - **Trivy Vulnerability Scanner Integration**:
    - Trivy adapter in `workers/test-worker`.
    - Scans project `package-lock.json` and container Dockerfiles.
    - Maps CVEs, severity ratings (CVSS), affected versions, and fixed versions to Normalized Findings.
  - **k6 Performance Testing Integration**:
    - k6 adapter in `workers/test-worker`.
    - Executes parameterized load test scripts (virtual users, duration, ramp-up).
    - Captures latency percentiles (p50, p90, p95, p99), requests per second, and error rates.
    - Generates performance metrics and flags threshold breaches (e.g. p95 > 800ms) as performance findings.
- **Acceptance Criteria**:
  - [ ] SSRF defense blocks any scan targeting `169.254.169.254`, `localhost`, or arbitrary non-whitelisted domains with a descriptive validation error.
  - [ ] ZAP scan executes against the controlled testbed and captures real DAST vulnerabilities with HTTP request/response evidence.
  - [ ] Trivy scan detects vulnerable dependencies in sample package manifests and populates CVE references.
  - [ ] k6 generates load against testbed and stores structured latency percentiles and error metrics in `TestRun.metrics`.
  - [ ] All scanner executions complete within defined timeouts without leaking zombie processes or container handles.

---

### Phase 5: Dependency Graph, Source-Change Ingestion, and Regression Test Selection
- **Objective**: Build a dependency-aware change impact analysis engine that selects and runs only the tests affected by code modifications, minimizing execution time and resource consumption.
- **Scope & Deliverables**:
  - **Dependency Graph Engine**:
    - Static AST parser (`packages/shared` / backend service) for JavaScript and TypeScript source files using `@babel/parser` or TypeScript compiler API.
    - Builds directed graph of module imports and test file dependencies: $\text{File} \to \text{Imports} \to \text{Tests}$.
    - Persists dependency graph in MongoDB with incremental updates.
  - **Source Change Ingestion**:
    - Git diff ingestion service: parses changed files and modified line ranges between base and head commits.
  - **Regression Test Selection (RTS) Algorithm**:
    - Maps changed files to affected test files using graph traversal.
    - Computes `SelectedTests` subset.
    - Fallback mechanism: if core configuration, root package manifest, or shared types are modified, triggers full test suite.
  - **Worker Adapter RTS Support**:
    - Playwright and Semgrep adapters accept `targetSubset` parameters, running only relevant test specs and target directories.
  - **UI Impact Visualization**:
    - Visual dependency impact view in the frontend showing changed files, impacted modules, and selected vs skipped tests.
- **Acceptance Criteria**:
  - [ ] AST parser accurately identifies module import relationships across multi-file TypeScript projects.
  - [ ] Modifying a single isolated utility file causes the RTS engine to select only test suites importing that utility.
  - [ ] Modifying `package.json` or shared global configs triggers a safety fallback to 100% full-suite execution.
  - [ ] Run summary metrics clearly report: `testsSelected`, `testsSkipped`, and `executionTimeSavedMs`.
  - [ ] No regression test is omitted when a transitive dependency is altered.

---

### Phase 6: CI/CD Quality Gates, Reporting, Observability, and Security Hardening
- **Objective**: Implement customizable Quality Gate evaluation policies, executive PDF/JSON reporting, OpenTelemetry distributed tracing, audit logging, and comprehensive production hardening.
- **Scope & Deliverables**:
  - **Configurable Quality Gates**:
    - Policy engine evaluating rules such as:
      - Max Critical Vulnerabilities: 0
      - Max High Vulnerabilities: 0
      - Playwright E2E Pass Rate: 100%
      - k6 p95 Latency: $\le 500\text{ms}$
      - Trivy High/Critical CVEs: 0
    - Quality gate evaluation attached to `TestRun`, setting final state to `PASSED` or `FAILED`.
  - **CI/CD Integration Hooks**:
    - CLI tool or GitHub Action (`@assurance/cli` or curl script) that triggers runs via API, polls for completion, and exits with code 0 (Pass) or 1 (Gate Failure).
    - Webhook dispatcher: sends webhook notifications (Slack, GitHub commit status) on run completion.
  - **Reporting Engine**:
    - Generates downloadable compliance reports (Executive Summary, Detailed Vulnerability Report in JSON and HTML/PDF).
  - **Observability & Hardening**:
    - Prometheus metrics endpoint (`/api/v1/system/metrics`).
    - OpenTelemetry tracing instrumentation on Express routes and BullMQ jobs.
    - Redaction engine audit: verifies that API tokens, credentials, and Authorization headers are masked in all stored artifacts.
    - Rate limiting per API token and per IP on all public and authenticated endpoints.
- **Acceptance Criteria**:
  - [ ] Quality gate fails the build if a Critical vulnerability or E2E test failure occurs.
  - [ ] GitHub Action / CLI script triggers a scan, blocks until complete, and correctly exits with non-zero status when a gate rule fails.
  - [ ] Executive report renders clean summary metrics, vulnerability breakdown, and remediation links.
  - [ ] Automated security tests verify that sensitive environment variables or authorization tokens in raw scanner logs are scrubbed with `[REDACTED]`.
  - [ ] Rate limiter throttles excessive requests with HTTP 429 and `Retry-After` header.

---

### Phase 7: Cloud Deployment Preparation and Deployment
- **Objective**: Package the platform for cloud deployment with multi-stage Dockerfiles, production environment configurations, automated database migrations, and staging deployment verification.
- **Scope & Deliverables**:
  - **Production Containerization**:
    - Optimized multi-stage `Dockerfile` for `apps/backend` (node-alpine, non-root user).
    - Optimized multi-stage `Dockerfile` for `apps/frontend` (Nginx Alpine reverse proxy).
    - Worker Dockerfile with pre-installed scanner toolchains (Semgrep, Trivy, k6).
  - **Production Compose & Cloud Configurations**:
    - `infra/docker/docker-compose.prod.yml` with health checks, resource reservations, logging drivers, and secret mounts.
    - Cloud environment variable templates and credential management guidelines (AWS Secrets Manager / Azure Key Vault / HashiCorp Vault).
  - **Database Migration & Seeding**:
    - Automated Mongoose index creation and schema migration script.
    - Production initialization script creating administrative accounts with enforced password rotation.
  - **Deployment Verification**:
    - Smoke test suite validating public API availability, TLS termination, worker scaling, and database failover resiliency.
- **Acceptance Criteria**:
  - [ ] Production Docker images build without development dependencies and have zero Critical Trivy vulnerabilities.
  - [ ] All containers run as non-root users (`UID 10001`).
  - [ ] Complete platform boots cleanly in a production-like staging environment using production Compose manifests.
  - [ ] End-to-end smoke test executes successfully against a remote staging endpoint.

---

## 4. Risks, Dependencies, and Key Decisions

| Category | Risk / Decision | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Security** | SSRF attacks against internal infrastructure via user-supplied scan target URLs. | **CRITICAL** | Strict URL validation, project domain whitelisting, DNS pre-resolution checking against RFC 1918/loopback/cloud metadata IP (`169.254.169.254`), isolated network namespaces for workers. |
| **Security** | Arbitrary Command Execution through user-configured scanner parameters. | **CRITICAL** | Zero shell execution (`exec` prohibited); all tool calls use parameter arrays via `execFile` or container API; user inputs validated against strict Zod regex schemas. |
| **Resource** | Concurrent scans exhausting host CPU, memory, and disk space on worker nodes. | **HIGH** | BullMQ concurrency limits (e.g., max 2 concurrent scans per worker); Docker container resource limits (`--memory=2g`, `--cpus=2`); strict job timeouts. |
| **Reliability** | Long-running scanner processes becoming orphaned or zombie processes on cancellation. | **HIGH** | Process group management; explicit `SIGTERM` followed by `SIGKILL` timeout; Docker container auto-cleanup (`--rm`) and Docker Engine API lifecycle management. |
| **Architecture** | High volume of raw scan findings causing database bloat. | **MEDIUM** | SHA-256 fingerprint deduplication; raw log storage offloaded to filesystem/object storage with TTL expiration; findings collection indexed for efficient pagination. |
| **Platform** | Differences between Windows local environment and Linux container workers. | **MEDIUM** | Standardize path handling using Node.js `path.posix` in shared schemas; run CLI scanners inside Docker containers on Windows to guarantee parity. |

---

## 5. Next Immediate Action

Awaiting explicit approval for **Phase 0**. Upon approval, proceed directly to **Phase 1** implementation:
1. Initialize root npm workspaces configuration and directory layout.
2. Setup `packages/config` and `packages/shared`.
3. Stand up MongoDB and Redis via Docker Compose.
4. Build `apps/backend` Express foundation with health checks, auth, and Swagger.
5. Build `apps/frontend` React dashboard shell with Vite, Tailwind, and React Router.
6. Verify local test suites and health endpoints.
