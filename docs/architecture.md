# Architecture

IoT ShieldAI is a distributed job-processing system. The HTTP API accepts firmware and enqueues work. A horizontally scalable pool of workers does the expensive part (static analysis, patch generation, compiling and running under sanitizers).

```
                ┌──────────── browser (React) ─────────────┐
                │  REST /api/*            Socket.io events  │
                └──────┬─────────────────────────▲──────────┘
                       │                         │
            ┌──────────▼──────────┐   redis adapter (pub/sub)
            │  API node(s)        │──────────────┤
            │  ROLE=api           │              │
            └───┬──────────┬──────┘              │
       enqueue  │          │ metadata            │ redis emitter
       (BullMQ) │          │                     │
        ┌───────▼──┐   ┌───▼───────────────────────────────┐
        │  Redis   │   │  MongoDB                          │
        │  queues  │   │  documents   (projects, findings…)│
        │  events  │   │  GridFS      (content-addressed)  │
        └───────┬──┘   │  leases      (per-file locks)     │
                │      │  nodes       (heartbeats, TTL)    │
                │      └───▲───────────────────────────────┘
        ┌───────▼──────────┴──┐ ┌─────────────────────┐ ┌─────────────────────┐
        │ worker 1  ROLE=worker│ │ worker 2            │ │ worker N            │
        │ scan · repair ·      │ │                     │ │                     │
        │ sandboxed verify     │ │                     │ │                     │
        └──────────────────────┘ └─────────────────────┘ └─────────────────────┘
```

`ROLE=all` (the default) runs the API and the workers in one process for single-node deployments. Without Redis, the jobs run on an in-process queue.

## Storage: content-addressed objects and immutable trees

Workers on different hosts have no shared disk. Every file version is therefore stored once, under the SHA-256 of its bytes, in a content-addressed object store.

- **Backends:** MongoDB GridFS (`OBJECT_STORE=gridfs`, the default) or local disk (`fs`). Each node keeps a local read-through cache. Objects are immutable, so the cache can never go stale.
- **Deduplication:** identical files are stored once, across projects and across patch attempts. Every read is checked against its hash.
- **Trees:** a project version is a *tree*, a sorted list of `{path, sha256}` entries, identified by the hash of that list (like a git tree object). Each project carries `originalTree` and `patchedTree`.
- **Snapshots:** a worker materializes a tree into `storage/snapshots/<treeHash>`. The snapshot is built in a temporary directory and atomically renamed into place. Snapshots are immutable and shared by all jobs on the node. A new patched version is a new tree, and therefore a new directory, so jobs never see each other's partial writes. Least-recently-used snapshots are garbage-collected.
- **Sandbox baseline cache:** the cached build and run of the original firmware is keyed by the original tree's hash. It needs no invalidation and is correct on any node.

## Concurrency control for repairs

Repairs of *different* files run in parallel on any number of workers. Two repairs of the *same* file must not lose each other's changes.

1. **Lease per (project, file)** (`services/coordination.js`), stored in MongoDB.
   - *Acquiring* is one atomic upsert. It succeeds if the lease is free, expired or already ours; otherwise it collides on `_id` and the caller backs off with jittered exponential delays.
   - *Renewal:* the holder renews the lease every TTL/3.
   - *Failure detection:* a waiting worker checks the holder's heartbeat. If the holder's node is dead (heartbeat older than 15 s, or deregistered), the lease is taken over by a write that only succeeds if the owner is still the dead node.
2. **Compare-and-swap commit** (`commitPatchedFile`): the file entry in `patchedTree` is replaced only if it still has the content hash the patch was generated and verified against. The lease prevents wasted work; the CAS is what guarantees correctness, even if a lease expires while the work is still running. On a conflict, the repair is redone on the newer content.
3. **Exactly-once commits:** the same atomic update adds the patch id to `appliedPatches` and refuses a patch that is already recorded. A job redelivered after its worker died *between committing and recording the result* sees that its commit landed, even if later commits changed the file, and finishes instead of redoing it.

## Failure handling

| Failure | What happens |
|---|---|
| Worker killed mid-job | It stops renewing its BullMQ lock (30 s). The job is marked stalled and redelivered to another worker (15 s check interval). Processors are idempotent. |
| Worker killed holding a file lease | Waiting repairs see its heartbeat go stale and take the lease over (about 15 s, instead of waiting for the lease to expire). |
| Worker killed after committing, before saving status | The redelivered job finds its patch in `appliedPatches` and completes it (exactly-once). |
| Two nodes upload the same new object | Both store the same immutable bytes, and a periodic job removes the duplicate. Reads verify the hash, so either copy is correct. |
| API restart | With BullMQ, nothing is reset: in-flight jobs belong to workers. With the in-process queue, orphaned work is released at startup. Work with no progress for 30 min is reaped. |
| Redis unavailable | Single-node mode with the in-process queue. `ROLE=worker` refuses to start. |

These behaviors are tested:
- `server/test/distributed.test.js`: CAS race, exactly-once commit, lease exclusion, lease takeover from a dead node, object deduplication.
- `server/scripts/loadtest.mjs` with `CHAOS=1`: SIGKILLs a busy worker during a run.
- `FAULT_INJECT=crash-after-commit`: kills a worker at the worst moment, between commit and status update.

## Observability

- `GET /api/cluster`: every node's role, slots, running jobs, completed/failed counts and average job time, plus queue depths and object-store statistics. The **Cluster** page in the web app shows it live.
- `GET /api/metrics`: Prometheus text format, scraped per node. Includes `shield_jobs_total`, `shield_job_seconds` (histogram), `shield_http_requests_total`, `shield_http_request_seconds`, `shield_queue_jobs` and `shield_object_store_ops`. Optionally protected with `METRICS_TOKEN`.

## Data model (MongoDB)

| Collection | Key fields |
|---|---|
| users | name, email, passwordHash, role (admin/developer/viewer) |
| projects | owner, name, source, files, **originalTree, patchedTree** (`{path, sha256, size}`), **patchedRev, appliedPatches**, status, scoreBefore, scoreAfter, lastScan |
| objects.files / objects.chunks | GridFS: one object per distinct file content, `filename` = SHA-256 |
| scans | project, status, progress, tools[], summary, scoreBefore |
| findings | scan, project, file, line, function, cwe, severity, tools[], snippet, status (open/fixing/fixed/manual_review/false_positive), rank |
| patches | finding, file, strategy (rule/llm), diff, attempts, history[], **baseSha, commitSha, commitRev**, status |
| verifications | patch, five steps {status, summary, log, metrics}, passed, sandboxMode |
| explanations | patch, summary, rootCause, exploit, fix, whySafe, source |
| leases | `_id` = `repair:<project>:<file>`, owner, expiresAt (TTL) |
| nodes | `_id` = host:pid:nonce, role, lastSeen (TTL 120 s), queues, activeJobs, load, rss |
| devices, deployments | fleet simulation |

## Repair job

```
processRepair(finding, patch):
  if already verified → return                                   # duplicate delivery
  withLease("repair:<project>:<file>"):
    for up to 3 commit tries:
      tree    ← project.patchedTree;  if patch ∈ appliedPatches → complete (recovery)
      base    ← tree[file].sha256;   snapshots ← checkout(originalTree), checkout(tree)
      for attempt in 1..3:                                          # rule first, then LLM with feedback
        candidate → verify (compile, ASan/UBSan, rescan, equivalence, performance)
        stop at the first pass
      CAS commit(file, base → candidate, +patch id)  → ok: done | conflict: retry on new base
  explain, refresh score, emit events (redis emitter → API → browser)
```
