# Verification sandbox

`Dockerfile` builds the image the API uses when `SANDBOX_MODE=docker`:

```bash
docker compose build sandbox      # or: docker build -t iot-shieldai-sandbox:latest sandbox
```

Every compile / run / analysis command is executed as

```
docker run --rm --network none --memory 512m --cpus 1 --pids-limit 256 \
  --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp \
  --user <api uid>:<api gid> -v <workspace>:/work -w /work iot-shieldai-sandbox bash -c '<script>'
```

so untrusted firmware code never gets network access, extra privileges or more
than its CPU / memory / process / time budget. The workspace is a throw-away copy
of the project created per verification.

`SANDBOX_MODE=local` runs the same scripts with `timeout`, `ulimit`, a scrubbed
environment and (when the kernel allows it) `unshare -n` for network isolation.
Use it where Docker is not available (e.g. a Render web service); install gcc,
cppcheck, flawfinder and clang-tidy on that host (see `server/Dockerfile`).
