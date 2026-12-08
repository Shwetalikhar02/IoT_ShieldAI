# IoT ShieldAI (AI Manthan)

Upload C/C++ IoT firmware and IoT ShieldAI will:

1. **Detect** vulnerabilities using cppcheck, flawfinder, clang-tidy and its own rules, with all findings normalized to CWE.
2. **Repair** them with deterministic fixes first. An LLM is used only as a fallback and is given feedback from each failed attempt.
3. **Prove** every patch through five sandboxed checks. Each patch gets up to 3 attempts; if none passes, it is marked *needs manual review*.
4. **Explain** each patch: what was wrong, how it could be exploited, what changed, and why the fix is safe.
5. **Report** the security score before and after, and export a PDF/Markdown report plus a zip of the patched firmware.
6. **Deploy** the result in a simulated over-the-air (OTA) rollout to a device fleet, with live progress over Socket.io.

```
client/   React + Vite + Tailwind + Monaco diff + Recharts + socket.io-client   (deploy: Vercel)
server/   Node + Express + Mongoose + Socket.io + JWT + Multer + BullMQ/Redis  (deploy: Render, Docker)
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
npm test         # unit tests: repair rules and the verifier rejecting bad patches
```

```bash
npm run smoke    # end-to-end API run against a live server: scan → fix all → report → zip → OTA
```

## Deployment

- **Backend → Render:** `render.yaml` builds `server/Dockerfile`. The image bundles gcc, cppcheck, flawfinder and clang-tidy, and runs the sandbox in `SANDBOX_MODE=local` because nested Docker is not available on Render.
  - Set `MONGO_URI` (Atlas) and `CLIENT_URL` (your Vercel URL).
  - Optionally set `REDIS_URL` and the `LLM_*` variables.
- **Frontend → Vercel:** set the root directory to `client/` and `VITE_API_URL` to the Render URL. `client/vercel.json` handles SPA rewrites.
- **Single container:** `docker compose --profile full up --build` serves the API and the built client on :4000.

## Docs

- [docs/audit.md](docs/audit.md): what was broken in the original repo and how it was fixed
- [docs/architecture.md](docs/architecture.md): components, data model, job flow
- [docs/api_contract.md](docs/api_contract.md): REST endpoints and socket events
