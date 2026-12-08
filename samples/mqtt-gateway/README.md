# MQTT Edge Gateway (demo vulnerable firmware)

Intentionally vulnerable IoT gateway firmware used for the IoT ShieldAI demo.
**Do not deploy.** Planted defects:

| File | Bug | CWE |
|---|---|---|
| src/mqtt_handler.c | `strcpy` of network topic into 64-byte stack buffer | CWE-121 |
| src/mqtt_handler.c | `sprintf` into 96-byte log buffer | CWE-120 |
| src/mqtt_handler.c | `printf(payload)` uncontrolled format string | CWE-134 |
| src/config.c | hardcoded admin password and Wi-Fi PSK | CWE-798 |
| src/config.c | `memcpy` without bounds into 32-byte buffer | CWE-120 |
| src/telemetry.c | `count * SAMPLE_SIZE` wraps in 16-bit allocator size | CWE-190 |
| src/telemetry.c | `atoi` without range checking | CWE-190 |
| src/telemetry.c | `rx_buf` read after `free()` | CWE-416 |

`shieldai.json` holds the build settings and the test vectors (valid inputs and
exploit inputs) used by the verification pipeline.
