/*
 * MQTT Edge Gateway firmware (demo) - shared declarations.
 * Target: ARM Cortex-M4 class gateway, built on host for verification.
 */
#ifndef GATEWAY_H
#define GATEWAY_H

#include <stdint.h>
#include <stddef.h>

#define CLIENT_ID_MAX 24
#define SAMPLE_SIZE   16u
#define MAX_SAMPLES_PER_BATCH 8u

/* 16-bit size type used by the MCU allocator port */
typedef uint16_t fw_size_t;

typedef struct {
    char     client_id[CLIENT_ID_MAX];
    int      connected;
    int      debug;
    char    *rx_buf;
} session_t;

/* mqtt_handler.c */
int  mqtt_connect(session_t *s, const char *client_id);
int  mqtt_handle_publish(session_t *s, const char *topic_in, const char *payload);

/* config.c */
int  config_auth(const char *password);
int  config_set(const char *key, const char *value);
const char *config_wifi_psk(void);

/* telemetry.c */
int  telemetry_ingest(const char *count_arg, const char *seed_arg);
int  session_open(session_t *s);
int  session_close(session_t *s);

#endif /* GATEWAY_H */
