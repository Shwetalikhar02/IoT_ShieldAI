# IoT ShieldAI (AI Manthan)

Upload C/C++ IoT firmware and IoT ShieldAI will:

1. **Detect** vulnerabilities using cppcheck, flawfinder, clang-tidy and its own rules, with all findings normalized to CWE.
2. **Repair** them with deterministic fixes first. An LLM is used only as a fallback and is given feedback from each failed attempt.
3. **Prove** every patch through five sandboxed checks. Each patch gets up to 3 attempts; if none passes, it is marked *needs manual review*.
4. **Explain** each patch: what was wrong, how it could be exploited, what changed, and why the fix is safe.
5. **Report** the security score before and after, and export a PDF/Markdown report plus a zip of the patched firmware.
6. **Deploy** the result in a simulated over-the-air (OTA) rollout to a device fleet, with live progress over Socket.io.

It is built as a **distributed job-processing system**:
- **Separate tiers:** a stateless API tier and a horizontally scalable worker tier (BullMQ on Redis).
- **Shared storage:** a content-addressed object store in MongoDB GridFS, with immutable, versioned file trees.
- **Safe parallel repairs:** per-file leases with failure detection, compare-and-swap commits and exactly-once recovery.
- **Observability:** live cluster telemetry and Prometheus metrics.

See [Architecture](#architecture-distributed-processing).

```
client/   React + Vite + Tailwind + Monaco diff + Recharts + socket.io-client   (deploy: Vercel)
server/   Node + Express + Mongoose + Socket.io + JWT + Multer + BullMQ/Redis  (deploy: Render, Docker)
          ROLE=all | api | worker  (one codebase, three process roles)
sandbox/  Docker image with gcc/clang, ASan/UBSan, cppcheck, flawfinder, clang-tidy
samples/  mqtt-gateway: an intentionally vulnerable firmware for the offline demo
```

## Quick start (local)

Requirements: Node 20 or newer, and Docker (for Mongo, Redis and the sandbox). The analysis tools are optional on the host; for full results, install `gcc cppcheck flawfinder clang-tidy` or use the Docker sandbox.

```bash
npm run setup          # installs root, server and client deps; creates server/.env
```

```bash
npm run infra          # docker compose up -d mongo redis
```

```bash
npm run sandbox:build  # optional: builds iot-shieldai-sandbox:latest; then set SANDBOX_MODE=docker in server/.env
```

```bash
npm run dev            # API on :4000, web app on http://localhost:5173
```

On first start, the server seeds the demo users, 5 fleet devices and the demo project.

| Role | Email | Password |
|---|---|---|
| admin | admin@shieldai.dev | Admin@12345 |
| developer | dev@shieldai.dev | Dev@12345 |
| viewer | viewer@shieldai.dev | Viewer@12345 |

Without Mongo there is no app. Redis is optional: with `REDIS_URL` empty, jobs run on an in-process queue. The LLM is also optional: with `LLM_API_URL` empty, repair is rule-based only.

### Demo flow (about 2 minutes, fully offline)

1. Log in as **developer**, then go to **New project → Sample firmware → MQTT gateway**.
2. The scan runs with live progress. Expect about 10 findings (critical/high/medium) and a score of about 39.
3. Click **Fix all**. Each finding is repaired, and its 5 verification steps tick green live: Compile, Sanitizers, Static rescan, Functional equivalence, Performance.
4. Open **Repair** to see the side-by-side Monaco diff with the attempt history, and **Explain** for the explanation.
5. **Report** shows the score going from about 39 to 100. Download the PDF, the Markdown or the patched zip.
6. **Fleet → Deploy** pushes the patched build to 5 simulated devices with staged OTA progress and a SHA-256 check.

## How verification works

Each candidate patch is built and run in the sandbox. In Docker mode the container runs with `--network none`, `--cap-drop ALL`, a read-only root filesystem and memory/CPU/pid limits. In local mode the sandbox uses `timeout`, `ulimit`, a scrubbed environment and `unshare -n`.

| Step | Passes when |
|---|---|
| 1. Compile | The patched project compiles with `-Wall -Wextra` (plus any manifest flags) |
| 2. Sanitizers | ASan/UBSan builds run every test, and no sanitizer error remains in the patched region. An exploit that crashed the original no longer crashes, and no new error type appears |
| 3. Static rescan | The same weakness family is gone at the target, and no new findings were introduced |
| 4. Functional equivalence | stdout and exit code match the original on all valid inputs |
| 5. Performance | The text+data size and run-time change is reported. A change above 10% is a warning, not a failure |

The test inputs come from one of these sources, in order of preference:

1. a `shieldai.json` manifest with valid and exploit test cases (see `samples/mqtt-gateway/shieldai.json`);
2. automatic argument and stdin probes for programs with a `main`;
3. an auto-generated harness that calls the patched function;
4. compile-only checks.

When a step fails, its log is fed back into the next attempt.

## Benchmark (real numbers)

`npm run benchmark` runs the offline pipeline with rules only, no LLM, on `datasets/demo_firmware`:

| Sample | Findings | Verified fixes (rules only) |
|---|---|---|
| format_string.c | 1 (CWE-134) | 1/1 |
| integer_overflow.c | 2 (CWE-190, CWE-120) | 1/2 |
| null_ptr_deref.c | 1 (CWE-690) | 1/1 |
| stack_overflow.c | 1 (CWE-121) | 1/1 |
| use_after_free.c | 2 (CWE-416, CWE-170) | 0/2 |
| **mqtt-gateway sample** | 10 | **10/10** (score 39 → 100) |

The findings left unfixed need an LLM or a human: the use-after-free crosses function boundaries, and one is a size computation the rules don't cover. They are marked *needs manual review* instead of being "fixed" by a patch that hasn't been verified.

## Architecture: distributed processing

```
browser ──REST──► API nodes (ROLE=api) ──enqueue──► Redis (BullMQ) ──► worker nodes (ROLE=worker) × N
   ▲                 │  Socket.io + redis adapter          ▲                 │ scan · repair · sandboxed verify
   └──── events ─────┴──────────── redis pub/sub ◄─────────┼─────────────────┘ (redis emitter)
                     MongoDB: documents · GridFS objects (SHA-256) · leases · node heartbeats
```

| Concern | Design |
|---|---|
| **Scale-out** | API and workers are separate processes. Any number of `ROLE=worker` nodes compete for jobs, with no configuration changes. `ROLE=all` keeps a single-node deployment simple. |
| **Storage** | Content-addressed object store (SHA-256), with GridFS as a shared backend and a local read-through cache on each node. Duplicate files are stored once, and every read is hash-checked. A project version is an immutable tree hash (like a git tree). Workers check out snapshots by tree hash, so there is no shared disk and no stale cache. |
| **Concurrency** | Different files are repaired in parallel. Repairs of the same file are serialized by a MongoDB lease, which is renewed while held and taken over when the holder's heartbeat is stale. Commits are compare-and-swap on the file's content hash. |
| **Fault tolerance** | A crashed worker's job is redelivered (BullMQ stall detection). Commits are exactly-once: the applied-patch record is written in the same atomic update as the file. Stale work is reaped. |
| **Observability** | Node registry with 5 s heartbeats, a live **Cluster** page, `GET /api/cluster`, and a Prometheus endpoint at `GET /api/metrics`. |

Details, failure table and data model: [docs/architecture.md](docs/architecture.md).

### Scaling and fault-tolerance results (measured)

`npm run loadtest` ran 4 copies of the demo firmware (40 findings), scanned and repaired concurrently. Each run used one API plus N workers, each worker with 1 repair slot, all on one 4-vCPU VM, with no LLM:

| Workers | Wall time | Repair throughput | Speed-up | Fixed and verified |
|---|---|---|---|---|
| 1 | 64.5 s | 42 findings/min | 1.0× | 40/40 |
| 2 | 32.8 s | 83 findings/min | 1.95× | 40/40 |
| 3 | 26.0 s | 108 findings/min | 2.55× | 40/40 |

The 3rd worker adds less because all workers share 4 vCPUs. On separate hosts, each worker brings its own CPUs.

**Chaos:** `CHAOS=1 npm run loadtest` SIGKILLs a busy worker mid-run. All 40/40 were still fixed and verified:
- The dead worker's file lease was taken over once its heartbeat went stale.
- Its job was redelivered after about 30 s.

**Fault injection:** `FAULT_INJECT=crash-after-commit` kills a worker *between* committing a patch and recording it. The redelivered job detects the applied patch and completes it instead of redoing it (10/10 fixed).

### Run a cluster locally

```bash
npm run infra                                   # mongo + redis
```
```bash
cd server && ROLE=api npm start                 # API on :4000
```
```bash
cd server && ROLE=worker SEED_ON_START=false npm start   # run in as many terminals as you want workers
```
```bash
npm run loadtest                                # PROJECTS=4 by default; add CHAOS=1 to kill a worker mid-run
```

Or run it all in containers: `docker compose --profile full up --build --scale worker=3`.

## LLM configuration (`server/.env`)

The server works with any OpenAI-compatible chat endpoint:

```
# Ollama (local)
LLM_PROVIDER=openai
LLM_API_URL=http://localhost:11434/v1
LLM_MODEL=deepseek-coder:6.7b
# Hugging Face router
LLM_PROVIDER=openai
LLM_API_URL=https://router.huggingface.co/v1
LLM_API_KEY=hf_...
LLM_MODEL=Qwen/Qwen2.5-Coder-32B-Instruct
```

The server checks whether the endpoint is reachable (the result is cached for 60 s). If it isn't, the pipeline silently falls back to rule-based fixes and template explanations, so the demo never breaks.

## Tests

```bash
npm test         # unit tests: repair rules, the verifier rejecting bad patches, and the distributed
                 # primitives against MongoDB (CAS race, exactly-once commit, lease takeover, dedupe)
```

```bash
npm run smoke    # end-to-end API run against a live server: scan → fix all → report → zip → OTA
```

## Deployment

The analysis tools (gcc, sanitizers, cppcheck, flawfinder, clang-tidy) cannot run on Vercel, so the site is split in two: **backend on Render, frontend on Vercel**. The Render service also serves the built web app, so its own URL is a complete working site.

### 1. Database: MongoDB Atlas (free M0)
1. Create a cluster and a database user.
2. Under **Network Access**, allow `0.0.0.0/0`, because Render's IP addresses are not fixed.
3. Copy the connection string, e.g. `mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/iot_shieldai`.

### 2. Backend: Render
1. In Render, go to **New → Blueprint** and pick this repository. Render reads `render.yaml` and creates the service `iot-shieldai-api` (Docker, free plan).
2. When prompted, set `MONGO_URI` to the Atlas string. `JWT_SECRET` is generated for you, and `CLIENT_URL` already allows `https://iot-shield-ai.vercel.app` and its preview URLs.
3. Optionally, set `LLM_API_URL`, `LLM_API_KEY` and `LLM_MODEL`. Without them, repair is rule-based only.
4. Wait for the deploy, then open `https://<service>.onrender.com/api/health`. It should return `{"ok":true,"db":true,...}`. The demo users and project are seeded on first start.

On the free plan the service sleeps after 15 minutes idle, so the first request after that takes about a minute.

### 3. Frontend: Vercel
1. Use the repository root or `client/` as the project's Root Directory. Both work: the root `vercel.json` builds `client/` into `client/dist`, and `client/vercel.json` covers the other case.
2. Under **Settings → Environment Variables**, add `BACKEND_URL = https://<service>.onrender.com` (no trailing slash), for Production and Preview.
3. **Redeploy**, because Vercel applies changed variables only to new deployments.

How the frontend finds the backend:
- **Runtime lookup:** the Vercel function `/api/config` (in `client/api/`) tells the browser the `BACKEND_URL`, and the browser then talks to the backend directly.
- **Forwarding:** any `/api/*` request that still reaches Vercel is forwarded to `BACKEND_URL`. Without one it gets a clear JSON error, never a bare 404/405.
- **Alternatives:** the older build-time `VITE_API_URL` still works, and a value entered under **Server** on the sign-in page overrides both, for that browser only.

**Troubleshooting sign-in.** Each message names the exact URL that answered:

| Message | Meaning and fix |
|---|---|
| *returned 405 Method Not Allowed / 404 Not Found: this site has no backend connected* | The web host answered instead of the API. Set `BACKEND_URL` and redeploy, or enter the backend URL under **Server**. |
| *…from a server that is not the IoT ShieldAI API* | The backend address points somewhere else, for example the frontend itself. Use the Render API service URL. |
| *Cannot reach the IoT ShieldAI server* / *unreachable* | The Render service is down or still waking up (free plan: about 1 minute). |

For a custom domain, add it to `CLIENT_URL` on Render (comma separated; `*` wildcards are allowed).

### Single container
`docker compose --profile full up --build` serves the API and the built client together on :4000.

## Docs

- [docs/audit.md](docs/audit.md): what was broken in the original repo and how it was fixed
- [docs/architecture.md](docs/architecture.md): components, data model, job flow
- [docs/api_contract.md](docs/api_contract.md): REST endpoints and socket events
