# Local Development Guide (Windows & Docker)

## 1. Environment Prerequisites

This project is built and verified primarily on **Windows 11 / 10** using **Node.js**, **npm workspaces**, and **Docker Desktop with WSL 2**.

### 1.1 Required Software

| Software | Minimum Version | Recommended Version | Purpose |
| :--- | :--- | :--- | :--- |
| **Node.js** | `v20.10.0 LTS` | `v20.18.0+ LTS` | Application runtime |
| **npm** | `10.2.0+` | `10.8.0+` | Monorepo package management (workspaces) |
| **Docker Desktop** | `4.25.0+` | Latest | MongoDB, Redis, and containerized scanner sandboxes |
| **Git for Windows** | `2.40.0+` | Latest | Version control with clean line-ending handling |
| **PowerShell** | `7.x (pwsh)` or `5.1` | `PowerShell 7.4+` | Local command-line execution |

### 1.2 Windows Configuration Best Practices

#### 1. Git Line Endings (CRLF vs LF)
To prevent unexpected git diffs or script execution failures inside Linux containers:
```powershell
git config --global core.autocrlf input
```
Ensure `.gitattributes` enforces `eol=lf` for shell scripts and source files:
```gitattributes
* text=auto eol=lf
*.bat text eol=crlf
*.ps1 text eol=crlf
```

#### 2. Docker Desktop & WSL 2 Memory Optimization
By default, WSL 2 can consume up to 50% or more of system RAM. To maintain predictable performance on Windows, create or edit `%USERPROFILE%\.wslconfig`:
```ini
[wsl2]
memory=8GB           # Cap WSL2 RAM allocation (adjust to your machine)
processors=4         # Cap CPU cores
swap=4GB
localhostForwarding=true
```
After editing, restart WSL in PowerShell:
```powershell
wsl --shutdown
```

---

## 2. Monorepo Architecture and Package Layout

The project uses **native npm workspaces**. You do not need pnpm, Yarn, or Lerna.

```
Mini_Project/
├── package.json                 # Monorepo root manifest defining workspaces
├── package-lock.json            # Unified dependency lockfile
├── tsconfig.base.json           # Shared base TypeScript configuration
├── apps/
│   ├── backend/                 # Express REST API (port 4000)
│   └── frontend/                # React / Vite SPA (port 5173)
├── packages/
│   ├── shared/                  # Common TypeScript schemas & types
│   └── config/                  # ESLint, Prettier, and environment schemas
├── workers/
│   └── test-worker/             # BullMQ background scan worker daemon
├── infra/
│   ├── docker/
│   │   ├── docker-compose.yml   # MongoDB & Redis infrastructure
│   │   └── Dockerfile.worker    # Local worker sandbox container image
│   └── scripts/                 # Bootstrap, health check, and seed scripts
└── docs/                        # Architecture and planning documentation
```

### 2.1 Workspace Scripts Overview (to be added in Phase 1)
- `npm run dev`: Concurrently runs backend, frontend, and worker in watch mode.
- `npm run build`: Compiles all packages and applications.
- `npm run test`: Runs all unit and integration tests across workspaces.
- `npm run lint`: Executes ESLint across all TypeScript packages.
- `npm run docker:up`: Launches MongoDB and Redis via Docker Compose.
- `npm run docker:down`: Stops local Docker services.

---

## 3. Step-by-Step Local Setup Workflow

### Step 1: Environment Configuration
Copy the root example environment template to create your local `.env`:
```powershell
Copy-Item .env.example .env
```

Ensure the key variables are configured for local development:
```env
# Application
NODE_ENV=development
PORT=4000
API_PREFIX=/api/v1
CLIENT_ORIGIN=http://localhost:5173

# Security Secrets
JWT_ACCESS_SECRET=local-development-secret-key-min-32-chars-long-abc123
JWT_REFRESH_SECRET=local-development-refresh-secret-min-32-chars-long-xyz789
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# Databases
MONGODB_URI=mongodb://root:localpassword123@localhost:27017/assurance_platform?authSource=admin
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=localredispassword123

# Worker & Queue
BULLMQ_CONCURRENCY=2
WORKER_JOB_TIMEOUT_MS=600000
```

### Step 2: Start Supporting Infrastructure via Docker Compose
Launch MongoDB and Redis containers:
```powershell
docker compose -f infra/docker/docker-compose.yml up -d
```

Verify that the containers are healthy:
```powershell
docker compose -f infra/docker/docker-compose.yml ps
```
Both `mongodb` and `redis` should display status `Up (healthy)`.

### Step 3: Install Workspace Dependencies
From the repository root, install dependencies for all workspaces:
```powershell
npm install
```

### Step 4: Build Shared Packages
Before starting the backend or frontend, compile the TypeScript shared packages:
```powershell
npm run build --workspace=packages/shared
npm run build --workspace=packages/config
```

### Step 5: Start Development Services
Run the applications in development mode:
```powershell
# Option A: Start all services concurrently
npm run dev

# Option B: Run in separate terminal tabs
# Terminal 1 - Backend
npm run dev --workspace=apps/backend

# Terminal 2 - Frontend
npm run dev --workspace=apps/frontend

# Terminal 3 - Test Worker (Phase 2+)
npm run dev --workspace=workers/test-worker
```

- **Frontend URL**: `http://localhost:5173`
- **Backend API**: `http://localhost:4000`
- **OpenAPI Swagger Docs**: `http://localhost:4000/api/docs`

---

## 4. Verification and Health Sanity Checks

### 4.1 System Health Probes
Verify backend and database connectivity using PowerShell:
```powershell
# 1. Liveness check
Invoke-RestMethod -Uri http://localhost:4000/api/v1/system/health -Method GET

# Expected output:
# { "status": "ok", "timestamp": "2026-10-11T04:30:00.000Z" }

# 2. Readiness check (verifies Mongo & Redis)
Invoke-RestMethod -Uri http://localhost:4000/api/v1/system/readiness -Method GET

# Expected output:
# {
#   "status": "ready",
#   "database": { "mongodb": "connected", "latencyMs": 4 },
#   "cache": { "redis": "connected", "latencyMs": 2 }
# }
```

### 4.2 Executing Automated Tests
Run test suites across the entire monorepo:
```powershell
npm run test
```

Or run targeted workspace tests:
```powershell
npm run test --workspace=packages/shared
npm run test --workspace=apps/backend
npm run test --workspace=apps/frontend
```

---

## 5. Troubleshooting Common Windows & Docker Issues

### 5.1 Port Conflicts
- **Port 27017 (MongoDB)**: Often used by a locally installed MongoDB Windows service.
  - *Fix*: Stop the local Windows service (`net stop MongoDB`) or change the exposed host port in `docker-compose.yml` to `27018:27017` and update `MONGODB_URI`.
- **Port 6379 (Redis)**: Often used by Memurai or a local Redis Windows service.
  - *Fix*: Check running processes with `Get-NetTCPConnection -LocalPort 6379` and terminate or re-map.
- **Port 4000 / 5173**: Check for lingering node processes:
  - *Fix*: Run `Get-Process node | Stop-Process -Force` in PowerShell.

### 5.2 Windows Path Separator Discrepancies (`\` vs `/`)
- Windows uses backslashes (`\`) for file paths, whereas Docker containers and web URLs use forward slashes (`/`).
- **Rule**: In all shared code and schemas (`packages/shared`), use POSIX-compliant paths or normalize paths via `path.normalize().replace(/\\/g, '/')`.
- Avoid hardcoding Windows path strings in scanner configuration or finding location objects.

### 5.3 Docker Networking on Windows
- Inside a Docker container, `localhost` points to the container itself, **not** the Windows host.
- When configuring containers to reach backend services or test targets running on the host machine:
  - Use `host.docker.internal` instead of `localhost`.
  - In `docker-compose.yml`, ensure extra hosts are mapped:
    ```yaml
    extra_hosts:
      - "host.docker.internal:host-gateway"
    ```

### 5.4 WSL 2 Disk Space Exhaustion
- Docker images and volumes accumulate in WSL 2's virtual disk (`ext4.vhdx`).
- To reclaim unused space:
  ```powershell
  docker system prune -a --volumes
  ```
