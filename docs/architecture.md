# Architecture

```
React (Vite) ──REST /api──► Express ──► MongoDB (Mongoose)
     ▲                         │
     └──── Socket.io ◄─────────┤ enqueue
                               ▼
                        BullMQ (Redis) / in-process queue
                          ├─ scan worker   (concurrency 2) ─► scanner ─► cppcheck · flawfinder · clang-tidy · shield-rules
                          └─ repair worker (concurrency 1) ─► rules → LLM → verifier ─► sandbox (docker | local)
```

## Data model (MongoDB)

| Collection | Key fields |
|---|---|
| users | name, email, passwordHash, role (admin/developer/viewer) |
| projects | owner, name, source (sample/upload/paste/github), files, status, scoreBefore, scoreAfter, latestScan |
| scans | project, status, progress, tools[], summary, score |
| findings | scan, project, file, line, function, cwe, severity, tools[], snippet, status (open/fixing/fixed/manual_review/false_positive), confidence, rank |
| patches | finding, file, strategy (rule/llm), diff, before/after, attempts, history[], status |
| verifications | patch, steps[5]{name,status,details,log,durationMs}, passed, sandboxMode |
| explanations | patch, summary, rootCause, exploit, fix, whySafe, source (template/llm) |
| devices | name, model, firmwareVersion, status, lastSeen |
| deployments | project, devices[], stages, stageTimestamps, sha256, status |

## Storage

Files live under `server/storage/projects/<id>/`, with `original/` and `patched/` copies. Each verification runs in a throw-away workspace.

## Repair loop

```
for attempt in 1..3:
    candidate = rule fixer (first attempt, if one applies) or LLM(region, finding, feedback from last failure)
    result    = verify(candidate)   # compile → sanitizers → rescan → equivalence → performance
    if passed: write to patched/, explain, update score, break
    feedback  = failing step + log excerpt
else: finding.status = manual_review
```
