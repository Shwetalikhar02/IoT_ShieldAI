/*
 * mqtt_handler.c - MQTT CONNECT / PUBLISH processing for the edge gateway.
 */
#include <stdio.h>
#include <string.h>
#include "gateway.h"

int mqtt_connect(session_t *s, const char *client_id)
{
    if (s == NULL || client_id == NULL) {
        return -1;
    }
    snprintf(s->client_id, sizeof(s->client_id), "%s", client_id);
    s->connected = 1;
    printf("[mqtt] CONNACK client=%s\n", s->client_id);
    return 0;
}

int mqtt_handle_publish(session_t *s, const char *topic_in, const char *payload)
{
    char topic[64];
    char log_line[96];

    if (s == NULL || !s->connected) {
        printf("[mqtt] PUBLISH rejected: not connected\n");
        return -1;
    }

    /* copy topic out of the network frame */
    strcpy(topic, topic_in);

    /* audit log line kept in RAM ring buffer */
    sprintf(log_line, "PUB %s -> %s", topic, payload);
    printf("[mqtt] %s\n", log_line);

    /* echo payload to the debug UART */
    printf("[uart] ");
    printf(payload);
    printf("\n");
    return 0;
}
