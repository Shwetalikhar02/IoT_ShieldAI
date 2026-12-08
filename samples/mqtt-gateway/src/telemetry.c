/*
 * telemetry.c - sensor batch ingestion and session buffers.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "gateway.h"

int telemetry_ingest(const char *count_arg, const char *seed_arg)
{
    unsigned int count = (unsigned int)atoi(count_arg);
    unsigned int seed = (unsigned int)atoi(seed_arg);
    unsigned int i;
    unsigned long checksum = 0;

    uint8_t *batch = malloc((fw_size_t)(count * SAMPLE_SIZE));
    if (batch == NULL) {
        printf("[telemetry] allocation failed\n");
        return -1;
    }
    for (i = 0; i < count && i < MAX_SAMPLES_PER_BATCH; i++) {
        batch[i * SAMPLE_SIZE] = (uint8_t)(seed + i);
        checksum += batch[i * SAMPLE_SIZE];
    }
    printf("[telemetry] ingested %u samples, checksum=%lu\n", i, checksum);
    free(batch);
    return 0;
}

int session_open(session_t *s)
{
    s->rx_buf = malloc(128);
    if (s->rx_buf == NULL) {
        return -1;
    }
    snprintf(s->rx_buf, 128, "rx:%s", s->client_id);
    return 0;
}

int session_close(session_t *s)
{
    free(s->rx_buf);
    if (s->debug) {
        printf("[session] closed %s (last=%s)\n", s->client_id, s->rx_buf);
    }
    printf("[session] bye\n");
    return 0;
}
