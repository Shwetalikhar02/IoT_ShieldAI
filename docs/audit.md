# Audit of the original repository (2026-12-08)

## What was broken

| Area | Finding |
|---|---|
| Architecture | Three overlapping apps coexisted: a Python FastAPI `backend/`, an Express `server.ts`, and a browser-only React IDE in `src/`. None matched the required stack (Express + MongoDB + BullMQ + Socket.io + JWT). |
| Detection | `backend` analysis routes were stubs (`analyze.py` returned an empty list, and `static_analyzer.py` returned `[]`). The React app scanned with regexes in the browser; cppcheck, flawfinder and clang-tidy were never run. |
| Repair | Patches were template string replacements generated in the browser. There was no LLM integration over REST, and no feedback loop driven by real failures. |
| Verification | `verify.py` returned an all-false stub. The client-side "verifier" was simulated, so nothing was compiled and no sanitizer ran. The green checks were not evidence. |
| Persistence | A JSON file (`.data/db.json`), with no MongoDB and no models for the spec's collections. |
| Auth/RBAC | None. |
| Upload | `upload.py` was a stub. There was no zip, multi-file or GitHub URL ingestion, and no zip-slip protection. |
| Jobs/realtime | No queue, no Socket.io. Progress was faked with timers. |
| Reports/OTA | Report endpoint always returned 404. There was no PDF, no patched zip and no fleet simulation. |
| Deployment | No docker-compose, no Render/Vercel config, no sandbox image. |

## What replaced it

| Spec item | Implementation |
|---|---|
| Auth + RBAC | JWT, bcrypt; roles admin/developer/viewer. The first registered user becomes admin. Viewers can read but not write. Project access is checked per owner/role. |
| Upload | Zip, multiple files, pasted code, GitHub URL (zipball) and the bundled samples. Includes path traversal checks and a size limit. |
| Scan | `server/src/services/scanner`: shield rules, cppcheck, flawfinder and clang-tidy. Findings are normalized to CWE + severity, de-duplicated across tools and ranked. The score is `100·40/(40+penalty)`. |
| Repair | `services/repair`: 12 deterministic fixers, then the LLM (OpenAI-compatible, Ollama or HF) with failure feedback. Up to 3 attempts, then *needs manual review*. |
| Verify | `services/verifier`: real builds in a Docker or local sandbox. ASan/UBSan exploit reproduction against the original, a targeted static rescan, a functional equivalence diff, and size/timing. |
| Explain | Templates per CWE family, upgraded to LLM-written JSON when the LLM is available. |
| Report | Markdown, PDF (pdfkit), JSON, patched zip. |
| OTA | Fleet of devices; staged deployment (queued → downloading → verifying SHA-256 → updated, or failed) over Socket.io. |
| Infra | BullMQ (with an in-process fallback), docker-compose, sandbox Dockerfile, Render blueprint, Vercel config. |

## Known limitations

- Interprocedural use-after-free and some arithmetic size bugs have no deterministic fixer. Without an LLM they stay *needs manual review*.
- Functional equivalence is only as strong as the test inputs. Projects without a `shieldai.json` get automatic probes or a harness, which exercise less behavior.
- On Render the sandbox is process-level (`local` mode). Strong isolation needs `SANDBOX_MODE=docker` on a host with Docker.
