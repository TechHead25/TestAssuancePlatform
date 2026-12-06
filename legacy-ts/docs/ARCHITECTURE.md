# Architecture Specification

## 1. Overview and Core Purpose

The **End-to-End Application Assurance and Security Testing Platform** is an extensible, enterprise-grade software assurance platform designed to unify functional testing, API testing, dynamic and static security analysis, container/dependency vulnerability scanning, performance testing, and CI/CD quality gate enforcement into a cohesive orchestration engine.

The system addresses the fragmentation common in modern quality and security engineering: disparate tools generate disjointed reports, lack unified finding normalization, provide no evidence-based root cause correlation, and execute redundant full-suite tests rather than intelligent regression subsets.

### 1.1 Architectural Drivers
- **Tool Isolation and Safety**: Test tools (Semgrep, Playwright, OWASP ZAP, Trivy, k6) run in isolated worker sandboxes with bounded resources, preventing noisy-neighbor contention, arbitrary code execution, and host compromise.
- **Asynchronous Execution & Scalability**: Long-running scans are decoupled from HTTP APIs using Redis and BullMQ, guaranteeing predictable API response times, fault tolerance, and cancellation support.
- **Unified Finding Normalization**: Every security, functional, and performance finding is normalized into a strictly versioned JSON schema with cryptographic fingerprinting for deduplication and historical tracking.
- **Zero-Mock Policy**: Real scan engines must execute against real targets. Synthetic/mocked results are never presented as authentic scan outputs.
- **Evidence-Based Insights**: Root-cause analysis and quality gate evaluations rely strictly on verifiable execution artifacts, stack traces, and HTTP request/response evidence.
- **Developer-First Local Experience**: First-class support for local Windows/Docker workflows before cloud deployment.

---

## 2. Monorepo Structure and Component Boundaries

The codebase is structured as an **npm workspaces** monorepo using TypeScript across all applications and shared packages.

```
Mini_Project/
├── apps/
│   ├── backend/                 # Express REST API, orchestration coordinator, domain services
│   └── frontend/                # React (Vite, Tailwind, TanStack Query, React Router) SPA
├── packages/
│   ├── shared/                  # Domain types, Zod schemas, normalized finding contracts
│   └── config/                  # Base tsconfigs, ESLint configs, Prettier configs, env schemas
├── workers/
│   └── test-worker/             # BullMQ consumer processes, tool runner harnesses, raw parsers
├── infra/
│   ├── docker/                  # Docker Compose manifests (MongoDB, Redis, test sandbox images)
│   └── scripts/                 # Bootstrap, seed, database migration, and verification scripts
└── docs/                        # Architectural documentation, implementation plans, threat model
```

### 2.1 Component Responsibilities and Boundary Enforcement

```
+-------------------------------------------------------------------------+
|                              Web Browser                                |
|                 (React 18 / Vite / TanStack Query SPA)                  |
+-------------------------------------------------------------------------+
                                     │
                             HTTPS / JSON REST
                                     ▼
+-------------------------------------------------------------------------+
|                            apps/backend                                 |
|  - Express.js HTTP Server               - Centralized RBAC Middleware   |
|  - OpenAPI 3.0 Documentation            - Project & Config Management   |
|  - Zod Request/Response Validation      - Run Orchestration & Gates     |
|  - Finding Ingestion & Querying         - Evidence Store Manager        |
+-------------------------------------------------------------------------+
             │                                              │
      Mongoose Queries                              BullMQ Job Enqueue
             │                                              │
             ▼                                              ▼
+-------------------------+                    +--------------------------+
|      MongoDB 7.x        |                    |        Redis 7.x         |
| - Users & Teams (RBAC)  |                    | - Job Queues             |
| - Projects & Profiles   |                    | - Pub/Sub Progress Events|
| - Test Runs & Jobs      |                    | - Distributed Locks      |
| - Normalized Findings   |                    | - Rate Limit Counters    |
| - Quality Gate Policies |                    +--------------------------+
+-------------------------+                                 │
                                                    Worker Consumption
                                                            │
                                                            ▼
                                               +--------------------------+
                                               |   workers/test-worker    |
                                               | - BullMQ Worker Consumer |
                                               | - Sandbox Manager        |
                                               | - Scanner Adapters:      |
                                               |   * Semgrep (SAST)       |
                                               |   * Playwright (E2E)     |
                                               |   * OWASP ZAP (DAST)     |
                                               |   * Trivy (SCA/Image)    |
                                               |   * k6 (Performance)     |
                                               | - Raw Result Normalizer  |
                                               | - Secret Redaction Filter|
                                               +--------------------------+
                                                            │
                                                   Isolated Execution
                                                            ▼
                                               +--------------------------+
                                               | Isolated Container / CLI |
                                               | - Ephemeral container    |
                                               | - Read-only root FS      |
                                               | - Restricted networking  |
                                               | - Resource limits & TTL  |
                                               +--------------------------+
```

| Component | Responsibility | Boundary Violations (Prohibited) |
| :--- | :--- | :--- |
| `apps/frontend` | UI visualization, project management, run invocation, dashboard analytics, gate statuses. | Direct database access, executing test tools, running BullMQ workers. |
| `apps/backend` | Authentication, RBAC, domain entities, enqueueing scan jobs, ingesting normalized findings, evaluating quality gates. | Executing scan CLI tools directly inside HTTP request handlers, running long CPU-intensive tasks. |
| `packages/shared` | Type definitions, Zod validation schemas, shared utility algorithms (fingerprinting, math), constants. | Importing runtime application code, database drivers, or Express/React libraries. |
| `packages/config` | Reusable configs (tsconfig, linting, shared environment variable schemas). | Application domain logic or state management. |
| `workers/test-worker` | Consuming BullMQ jobs, spinning up isolated tool containers/subprocesses, parsing tool outputs, redacting secrets, normalizing findings. | Serving public HTTP endpoints, bypassing the backend to mutate core project configurations. |
| `infra/docker` | Local service lifecycle (MongoDB, Redis, mock target microservices, worker base images). | Storing application credentials or sensitive production data. |

---

## 3. Request Flow and Asynchronous Execution Lifecycle

### 3.1 Synchronous Run Trigger & Asynchronous Execution Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Engineer / CI System
    participant FE as Frontend / CI Client
    participant API as Backend API
    participant DB as MongoDB
    participant Queue as Redis / BullMQ
    participant Worker as Test Worker
    participant Sandbox as Docker Runner / Sandbox
    participant Target as Target Application

    User->>FE: Trigger Scan Run (Project ID, Profile ID, Commit SHA)
    FE->>API: POST /api/v1/projects/:id/runs (Bearer Token + Run Payload)
    API->>API: Validate input (Zod), verify RBAC & Target Whitelist
    API->>DB: Create TestRun (status: "QUEUED") & TestJobs
    API->>Queue: Enqueue Job(s) (runId, jobId, toolType, targetConfig)
    API-->>FE: 202 Accepted { runId, status: "QUEUED", trackingUrl }

    Queue->>Worker: Dispatch Job (test-worker consumes)
    Worker->>DB: Update TestJob status: "RUNNING", startedAt
    Worker->>Worker: Validate target URL against SSRF policy & DNS check
    Worker->>Sandbox: Spawn ephemeral container / process with resource caps
    Sandbox->>Target: Execute security scan / E2E test / performance test
    Target-->>Sandbox: Raw HTTP responses, test results, logs
    Sandbox-->>Worker: Tool Raw Output (JSON / JUnit XML / TAP / SARIF)
    Worker->>Sandbox: Destroy / Clean container & temp workspace

    Worker->>Worker: Redact sensitive secrets & PII from raw output
    Worker->>Worker: Normalize into Finding Schema & calculate fingerprints
    Worker->>DB: Bulk insert Normalized Findings
    Worker->>DB: Update TestJob status: "COMPLETED", metrics, rawArtifactPath
    Worker->>Queue: Emit Job Completed Event

    API->>DB: Check all TestJobs for TestRun
    API->>API: Evaluate Quality Gate Policies (thresholds, severities)
    API->>DB: Update TestRun status: "PASSED" | "FAILED", gateSummary
    
    FE->>API: GET /api/v1/runs/:id (Polling / SSE)
    API-->>FE: 200 OK { runId, status: "PASSED", findingsCount, gateResult }
```

### 3.2 Cancellation and Safe Termination Flow

1. **User requests cancellation**: `POST /api/v1/runs/:id/cancel`.
2. **Backend validates permissions**: Ensures user has `Admin` or `Engineer` role for the project.
3. **Backend updates status**: Sets `TestRun.status = "CANCELLING"`.
4. **BullMQ Job cancellation**:
   - If job is in queue (delayed/waiting), backend calls `job.remove()`.
   - If job is active, backend publishes a cancellation event to Redis channel `test-run-cancellations` with `jobId`.
5. **Worker handles cancellation signal**:
   - Worker subscriber detects cancellation token.
   - Worker signals the running Docker container or child process with `SIGTERM`.
   - A 10-second grace period is allowed for graceful flush of partial logs.
   - If the process fails to terminate, worker issues `SIGKILL`.
6. **State finalization**:
   - Worker marks `TestJob.status = "CANCELLED"`.
   - Backend marks `TestRun.status = "CANCELLED"`, releasing all worker locks.

---

## 4. Domain Entities and Data Models

### 4.1 Entity Relationship Diagram

```mermaid
erDiagram
    ORGANIZATION ||--o{ PROJECT : owns
    USER ||--o{ ORG_MEMBERSHIP : has
    ORGANIZATION ||--o{ ORG_MEMBERSHIP : contains
    PROJECT ||--o{ SCAN_PROFILE : defines
    PROJECT ||--o{ QUALITY_GATE : defines
    PROJECT ||--o{ TEST_RUN : triggers
    TEST_RUN ||--|{ TEST_JOB : contains
    TEST_JOB ||--o{ FINDING : produces
    TEST_RUN ||--o{ GATE_EVALUATION : produces
    QUALITY_GATE ||--o{ GATE_RULE : contains
    PROJECT ||--o{ DEPENDENCY_NODE : maps

    ORGANIZATION {
        string id PK
        string name
        string slug
        date createdAt
    }

    USER {
        string id PK
        string email
        string passwordHash
        string fullName
        boolean isActive
        date createdAt
    }

    ORG_MEMBERSHIP {
        string id PK
        string userId FK
        string organizationId FK
        string role "ADMIN | ENGINEER | AUDITOR | VIEWER"
    }

    PROJECT {
        string id PK
        string organizationId FK
        string name
        string repositoryUrl
        string defaultBranch
        string[] targetWhitelist
        date createdAt
    }

    SCAN_PROFILE {
        string id PK
        string projectId FK
        string name
        json toolConfigurations
        int timeoutSeconds
    }

    QUALITY_GATE {
        string id PK
        string projectId FK
        string name
        boolean isDefault
    }

    GATE_RULE {
        string id PK
        string qualityGateId FK
        string metric "CRITICAL_SEVERITY | HIGH_SEVERITY | P95_LATENCY | ERROR_RATE"
        string comparator "EQUALS | LESS_THAN | GREATER_THAN"
        float threshold
        string action "FAIL_RUN | WARN"
    }

    TEST_RUN {
        string id PK
        string projectId FK
        string scanProfileId FK
        string triggeredByUserId FK
        string commitSha
        string branch
        string status "QUEUED | RUNNING | PASSED | FAILED | CANCELLED | ERROR"
        date startedAt
        date completedAt
    }

    TEST_JOB {
        string id PK
        string testRunId FK
        string toolType "SEMGREP | PLAYWRIGHT | ZAP | TRIVY | K6"
        string status "PENDING | RUNNING | COMPLETED | FAILED | TIMED_OUT | CANCELLED"
        int exitCode
        string rawArtifactPath
        int durationMs
    }

    FINDING {
        string id PK
        string testRunId FK
        string testJobId FK
        string toolType
        string ruleId
        string fingerprint
        string severity "CRITICAL | HIGH | MEDIUM | LOW | INFO"
        string title
        string description
        json location
        json evidence
        string[] cweList
        string[] cveList
        string status "ACTIVE | SUPPRESSED | RESOLVED"
    }

    GATE_EVALUATION {
        string id PK
        string testRunId FK
        string qualityGateId FK
        boolean passed
        json ruleResults
    }

    DEPENDENCY_NODE {
        string id PK
        string projectId FK
        string modulePath
        string[] dependencies
        string[] dependentTests
    }
```

---

## 5. Normalized Finding Schema Specification

Every scanner adapter in `workers/test-worker` must translate raw tool output into the versioned **Normalized Finding Schema** (`packages/shared/src/schemas/finding.schema.ts`).

### 5.1 Finding JSON Contract (Version 1.0.0)

```json
{
  "$schema": "https://assurance-platform.internal/schemas/v1/finding.json",
  "schemaVersion": "1.0.0",
  "findingId": "fnd_01J8Y59ABCDEF1234567890",
  "runId": "run_01J8Y50123456789ABCDEF0",
  "jobId": "job_01J8Y50456789ABCDEF1234",
  "tool": {
    "name": "semgrep",
    "version": "1.65.0",
    "ruleId": "javascript.express.security.audit.xss.direct-response-write"
  },
  "category": "SAST",
  "severity": "HIGH",
  "confidence": "CONFIRMED",
  "fingerprint": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "title": "Direct user input reflected in HTTP response without sanitization",
  "description": "User input from req.query.name is directly written to the HTTP response stream, creating an unescaped Cross-Site Scripting (XSS) vulnerability.",
  "location": {
    "file": "apps/backend/src/routes/users.ts",
    "startLine": 45,
    "endLine": 45,
    "startColumn": 5,
    "endColumn": 32,
    "snippet": "res.send(`<h1>Hello, ${req.query.name}</h1>`);"
  },
  "evidence": {
    "sourceCodeContext": "44: const name = req.query.name;\n45: res.send(`<h1>Hello, ${name}</h1>`);\n46: return;",
    "httpRequest": null,
    "httpResponse": null,
    "stackTrace": null
  },
  "remediation": {
    "summary": "Use context-aware HTML encoding or structured JSON response formats.",
    "documentationUrl": "https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html"
  },
  "taxonomies": {
    "cwe": ["CWE-79"],
    "cve": [],
    "owaspTop10": ["A03:2021-Injection"]
  },
  "status": "ACTIVE",
  "createdAt": "2026-10-11T04:30:00.000Z"
}
```

### 5.2 Deterministic Fingerprinting Rule
To ensure duplicate findings across consecutive commits are recognized as the same historical issue:
$$\text{fingerprint} = \text{SHA-256}(\text{tool.name} + ":" + \text{tool.ruleId} + ":" + \text{normalizedLocationPath} + ":" + \text{normalizedSnippetOrSignature})$$

Line numbers are excluded from the core fingerprint hash to prevent line drift from creating spurious duplicate findings when unrelated lines are added above the defect.

---

## 6. Initial API Endpoint Specifications

The backend exposes a versioned REST API adhering to OpenAPI 3.0 standards. All non-public endpoints require `Authorization: Bearer <JWT>`.

### 6.1 Authentication & Profile (`/api/v1/auth`)
- `POST /api/v1/auth/register`: Create initial user and workspace (disabled or restricted in production).
- `POST /api/v1/auth/login`: Authenticate email/password; returns access token (short-lived, 15m) and sets HTTP-only refresh cookie (7d).
- `POST /api/v1/auth/refresh`: Refresh access token via HTTP-only cookie.
- `POST /api/v1/auth/logout`: Revoke refresh token in Redis and clear cookie.
- `GET /api/v1/auth/me`: Get current authenticated user profile and organizational roles.

### 6.2 Projects & Scan Configurations (`/api/v1/projects`)
- `GET /api/v1/projects`: List projects accessible to user.
- `POST /api/v1/projects`: Create new project with repository details and target whitelist.
- `GET /api/v1/projects/:id`: Get project details and scan profiles.
- `PATCH /api/v1/projects/:id`: Update project settings, whitelist, or metadata.
- `DELETE /api/v1/projects/:id`: Soft delete / archive project.
- `GET /api/v1/projects/:id/profiles`: List scan profiles (e.g., "Full Audit", "Fast PR Check").
- `POST /api/v1/projects/:id/profiles`: Create new scan configuration profile.

### 6.3 Test Run Lifecycle (`/api/v1/runs`)
- `POST /api/v1/projects/:id/runs`: Trigger a new test run.
- `GET /api/v1/runs/:id`: Get overall status, aggregate statistics, duration, and job statuses.
- `GET /api/v1/runs/:id/jobs`: Get individual job states (Semgrep, Playwright, ZAP, etc.).
- `POST /api/v1/runs/:id/cancel`: Signal immediate cancellation of active jobs.
- `POST /api/v1/runs/:id/retry`: Re-enqueue failed jobs within a run.
- `GET /api/v1/runs/:id/logs`: Stream or retrieve merged execution logs.

### 6.4 Findings & Evidence (`/api/v1/findings`)
- `GET /api/v1/findings`: Query findings across runs with filters (`projectId`, `severity`, `tool`, `status`, `cwe`).
- `GET /api/v1/findings/:id`: Retrieve single finding details including full evidence and location.
- `PATCH /api/v1/findings/:id/status`: Update finding status (`SUPPRESSED`, `FALSE_POSITIVE`, `RESOLVED`) with audit rationale.

### 6.5 Quality Gates & Policies (`/api/v1/quality-gates`)
- `GET /api/v1/projects/:id/quality-gates`: List defined gates and rule thresholds.
- `POST /api/v1/projects/:id/quality-gates`: Configure a quality gate.
- `POST /api/v1/runs/:id/evaluate-gate`: Re-evaluate gate rules against run findings.

### 6.6 System Observability & Health (`/api/v1/system`)
- `GET /api/v1/system/health`: Liveness probe (HTTP 200 if process alive).
- `GET /api/v1/system/readiness`: Readiness probe (verifies MongoDB connection, Redis ping, worker pool status).
- `GET /api/v1/system/queue-metrics`: BullMQ active, delayed, waiting, and failed job counts.

---

## 7. Authentication and Authorization (RBAC) Architecture

### 7.1 Identity and Token Architecture
- **Stateless Access Tokens**: Signed JWT containing `sub` (userId), `orgId`, `roles`, and `exp` (15 minutes).
- **Stateful Refresh Tokens**: Cryptographically random 256-bit entropy token stored hashed in Redis with a 7-day TTL. Rotation is enforced: using a refresh token invalidates it and issues a new pair.
- **Revocation**: Any logout or administrative termination immediately deletes the refresh key in Redis, preventing token refresh.

### 7.2 Server-Side Role-Based Access Control (RBAC)
Permissions are enforced strictly server-side using middleware guards. Roles are scoped to organizations and projects.

| Role | Permissions |
| :--- | :--- |
| **Admin** | Manage organization users, delete projects, mutate quality gate policies, trigger/cancel scans, suppress findings. |
| **Engineer** | Create projects, trigger scans, cancel own scans, view all findings, view raw execution evidence. |
| **Auditor** | Read-only access to all projects, runs, raw artifacts, and findings; can suppress findings with audit notes. Cannot trigger scans. |
| **Viewer** | Read-only access to projects, runs, and summarized findings. Cannot see sensitive raw execution logs or secrets. |

```typescript
// Architectural Guard Pattern
export const requirePermission = (permission: Permission) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user || !hasPermission(user.role, permission)) {
      throw new ForbiddenError(`User lacks required permission: ${permission}`);
    }
    next();
  };
};
```

---

## 8. Worker Architecture and Tool Execution Harness

### 8.1 Tool Runner Contract
Every tool adapter in `workers/test-worker/src/adapters` implements the standardized `ToolAdapter` interface:

```typescript
export interface ToolAdapterContext {
  runId: string;
  jobId: string;
  target: {
    repoUrl?: string;
    branch?: string;
    commitSha?: string;
    targetUrl?: string;
  };
  options: Record<string, unknown>;
  workingDirectory: string;
  timeoutMs: number;
  abortSignal: AbortSignal;
}

export interface ToolExecutionResult {
  exitCode: number;
  durationMs: number;
  rawArtifactPath: string;
  findings: NormalizedFindingInput[];
  metrics: {
    testsExecuted?: number;
    testsPassed?: number;
    testsFailed?: number;
    coveragePct?: number;
    p95LatencyMs?: number;
  };
}

export interface ToolAdapter {
  readonly toolName: string;
  validateTarget(target: ToolAdapterContext['target']): Promise<void>;
  execute(ctx: ToolAdapterContext): Promise<ToolExecutionResult>;
}
```

### 8.2 Safe Execution and Container Isolation
1. **No Shell Invocations**: CLI commands are executed exclusively via parameterized process calls (`execFile` with explicit argument arrays) or ephemeral Docker container runners. Shell string interpolation (`child_process.exec`) is strictly forbidden.
2. **Containerized Execution Sandbox**:
   - Dynamic tools (ZAP, Playwright, k6) run inside ephemeral Docker containers managed via Docker Engine API.
   - Filesystem: Read-only root filesystem (`--read-only`), ephemeral `/tmp` mounted via tmpfs (`--tmpfs /tmp:rw,noexec,nosuid,size=512m`).
   - Capabilities: All Linux capabilities dropped (`--cap-drop=ALL`).
   - Network: Isolated non-default bridge network; outbound internet disabled unless explicitly whitelisted for the target.
   - Resource Quotas: Bounded memory (e.g. `--memory=2g`), CPU quota (e.g. `--cpus=2.0`), PID limit (`--pids-limit=100`).

### 8.3 Execution-Time SSRF Protections and Target Authorization (Mandatory Before Phase 3 Scanners)
Before any dynamic scanning engine (Playwright, OWASP ZAP, k6) is enabled in Phase 3, the platform enforces a mandatory two-tier defense-in-depth model for target authorization:

#### Tier 1: Ingestion & Enqueue Validation (API Gateway & Backend)
Enforced via `@assurance/shared` `isTargetWhitelisted`:
1. **WHATWG Normalization**: URLs are parsed strictly via WHATWG `new URL()`.
2. **Protocol Lockdown**: Only explicit `http:` and `https:` schemes are permitted. Schemes such as `file:`, `gopher:`, `ftp:`, `data:`, or `javascript:` are rejected.
3. **Credential Stripping**: Targets with embedded credentials (`user:pass@host`) are strictly rejected.
4. **Port Enforcement**: Target ports must strictly match project whitelisted ports. If the whitelist specifies no port, standard ports 80/443 are required; non-standard ports (e.g., `:22`, `:8080`, `:27017`, `:6379`) are rejected unless explicitly whitelisted.
5. **Subdomain Confusion Prevention**: Suffix matching requires dot-boundary delimiter (`.domain.com`), preventing malicious subdomains like `evilattacker.com` matching `attacker.com`.
6. **IP Literal Restriction**: Raw IP addresses in target URLs are forbidden unless explicitly whitelisted by an administrator.

#### Tier 2: Execution-Time Network Protections (Worker & Container Sandbox)
Enforced at runtime by the test worker immediately prior to initiating any network request:
1. **Pre-Flight DNS Resolution & CIDR Filtering**:
   - The worker resolves target hostnames using `dns.promises.lookup` with `{ all: true }` immediately before execution.
   - Every resolved IPv4 and IPv6 address is evaluated against restricted IP ranges:
     - Loopback: `127.0.0.0/8`, `::1/128`
     - RFC 1918 Private: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`
     - Link-Local & Cloud Metadata: `169.254.0.0/16`, `169.254.169.254`, `fe80::/10`
     - Carrier-Grade NAT (CGNAT): `100.64.0.0/10`
     - Multicast / Reserved / Broadcast: `224.0.0.0/4`, `240.0.0.0/4`, `0.0.0.0/8`, `255.255.255.255/32`
     - IPv6 Mapped IPv4 literals: `::ffff:127.0.0.1`, `::ffff:169.254.169.254`
   - If any returned IP falls within a forbidden range, the execution aborts immediately with `TARGET_SSRF_REJECTED`.
2. **DNS Rebinding (TOCTOU) Mitigation & IP Pinning**:
   - Attackers might configure a malicious DNS server returning a public IP during pre-flight resolution with a TTL of 0, and returning `169.254.169.254` on subsequent requests.
   - Mitigated by passing the verified IP address directly to the scanner or HTTP agent (e.g. Node.js custom `http.Agent` with `lookup` cache, or `/etc/hosts` resolution pinning inside the ephemeral container).
3. **HTTP Redirect Interception**:
   - Whitelisted targets might issue HTTP 301/302 redirects to internal resources.
   - Scanning engines and HTTP clients must intercept all redirect chains, validating each redirect `Location` against Tier 1 and Tier 2 policies before following.
4. **Sandbox Network Isolation**:
   - Ephemeral runner containers run on an isolated Docker bridge network (`assurance-sandbox-net`).
   - Host routing to internal infrastructure, database ports (`27017`, `6380`), and cloud metadata (`169.254.169.254`) is blocked at the network interface layer via container isolation.

---

## 9. Evidence-Based Root Cause Analysis and Regression Selection Design

### 9.1 Root Cause Candidates (No False Causality Claims)
The platform explicitly differentiates between **verifiable correlation** and **inferred causality**:
- When a test fails or a vulnerability is discovered, the engine extracts deterministic diagnostic vectors:
  - Stack trace call chain matched against the git commit diff.
  - HTTP status codes, latency spikes, or unhandled exceptions occurring in the same timestamp window.
  - Dependency version bumps occurring in the associated PR/commit.
- The UI and API report these strictly as **"Root Cause Candidates"** with an associated confidence score and explicit supporting evidence, never claiming absolute causality without verifiable proof.

### 9.2 Dependency-Aware Regression Test Selection (Phase 5)
Rather than executing full test suites for every minor commit:
1. Static code analysis builds a project **Dependency Graph** mapping source files to test files.
2. Changes in `git diff <base>..<head>` are mapped against the graph.
3. Only test cases with direct or transitive dependency relationships to the changed files are enqueued for execution.
4. If core configuration files, package manifests, or schema files change, the engine falls back safely to a full suite execution.

---

## 10. Observability and Structured Logging

- **Logging Standard**: Structured JSON logs written to `stdout`, compatible with OpenTelemetry collectors and ELK/Loki.
- **Trace Context**: Every incoming HTTP request is assigned a `traceId` (UUIDv4) and `requestId`. This context is attached to the BullMQ job payload and propagated through workers and container execution harnesses.
- **Health and Metric Endpoints**: Express exposes standard Prometheus-compatible or JSON metrics for queue latency, active workers, scan run durations, and HTTP response latencies.
