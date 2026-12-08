# API contract

Every endpoint takes `Authorization: Bearer <jwt>`, except `/api/health`, `/api/auth/login` and `/api/auth/register`. Download endpoints also accept `?token=`.

## Auth
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | /api/auth/register | public | `{name,email,password,role?}`. The first user becomes admin. |
| POST | /api/auth/login | public | Returns `{token,user}`. |
| GET | /api/auth/me | any | |
| GET | /api/auth/users | admin | |
| PATCH | /api/auth/users/:id | admin | Change role. |

## Projects
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | /api/projects | any | |
| POST | /api/projects | developer+ | multipart `files[]` / `zip`, or `{sample}`, `{githubUrl}`, `{code,filename}` |
| GET | /api/projects/:id | read | Project, file tree and latest scan. |
| DELETE | /api/projects/:id | write | |
| GET | /api/projects/:id/file?path=&version=original\|patched | read | |
| POST | /api/projects/:id/scan | write | Enqueues a scan and returns the scan. |
| GET | /api/projects/:id/scans · /findings · /patches | read | |
| GET | /api/projects/:id/report?format=pdf\|md\|json | read | |
| GET | /api/projects/:id/download | read | Patched firmware as a zip. |

## Scans, findings, patches
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | /api/scans/:id | read | |
| GET | /api/scans/:id/findings?severity=&status=&cwe= | read | |
| POST | /api/scans/:id/repair-all | write | Queues every open finding. |
| GET | /api/findings/:id | read | |
| POST | /api/findings/:id/repair | write | `{forceLlm?}` |
| PATCH | /api/findings/:id | write | Triage: `{status}` |
| GET | /api/patches/:id · /verification · /explanation | read | |

## Fleet & system
| Method | Path | Role |
|---|---|---|
| GET/POST | /api/devices | any / admin |
| POST | /api/devices/reset | admin |
| GET/POST | /api/deployments | any / developer+ (`{projectId, deviceIds[]}`) |
| GET | /api/health | public |
| GET | /api/system | any (tool availability, LLM status, queue mode, sandbox mode) |
| GET | /api/samples | any |
| GET | /api/cluster | any (nodes with heartbeats, slots, running jobs, throughput; queue depths; object-store stats) |
| GET | /api/metrics | Prometheus text format; requires `Authorization: Bearer $METRICS_TOKEN` when that variable is set |

## Socket.io
The client emits `join` / `leave` with `{projectId}` to subscribe to `project:<id>`, and every client is in the `fleet` room.

| Event | Room | Payload |
|---|---|---|
| scan:progress | project | `{scanId, stage, percent, message, status}` |
| repair:progress | project | `{findingId, attempt, strategy, status, message}` |
| verify:step | project | `{findingId, patchId?, step, status, details}` |
| project:score | project | `{scoreBefore, scoreAfter}` |
| deploy:status | fleet | `{deploymentId, deviceId, stage, progress, status}` |
| fleet:reset | fleet | `{}` |
