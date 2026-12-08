/*
 * main.c - line protocol front-end of the MQTT edge gateway.
 * Reads commands from stdin (stands in for the TCP socket on the device):
 *   CONNECT <client_id> | PUBLISH <topic> <payload> | AUTH <password>
 *   SET <key> <value>   | TELEMETRY <count> <seed>  | DEBUG | CLOSE | QUIT
 */
#include <stdio.h>
#include <string.h>
#include "gateway.h"

static char *next_token(char **cursor)
{
    char *start = *cursor;
    char *end;

    while (*start == ' ') {
        start++;
    }
    if (*start == '\0') {
        return NULL;
    }
    end = strchr(start, ' ');
    if (end != NULL) {
        *end = '\0';
        *cursor = end + 1;
    } else {
        *cursor = start + strlen(start);
    }
    return start;
}

int main(void)
{
    char line[1024];
    session_t session;

    memset(&session, 0, sizeof(session));
    printf("[gateway] MQTT edge gateway v1.4.2 ready\n");

    while (fgets(line, sizeof(line), stdin) != NULL) {
        char *cursor = line;
        char *cmd;
        char *a;
        line[strcspn(line, "\r\n")] = '\0';
        cmd = next_token(&cursor);
        if (cmd == NULL) {
            continue;
        }
        if (strcmp(cmd, "CONNECT") == 0 && (a = next_token(&cursor)) != NULL) {
            mqtt_connect(&session, a);
            session_open(&session);
        } else if (strcmp(cmd, "PUBLISH") == 0 && (a = next_token(&cursor)) != NULL) {
            mqtt_handle_publish(&session, a, cursor);
        } else if (strcmp(cmd, "AUTH") == 0 && (a = next_token(&cursor)) != NULL) {
            config_auth(a);
        } else if (strcmp(cmd, "SET") == 0 && (a = next_token(&cursor)) != NULL) {
            config_set(a, cursor);
        } else if (strcmp(cmd, "TELEMETRY") == 0 && (a = next_token(&cursor)) != NULL) {
            char *b = next_token(&cursor);
            telemetry_ingest(a, b != NULL ? b : "0");
        } else if (strcmp(cmd, "DEBUG") == 0) {
            session.debug = 1;
        } else if (strcmp(cmd, "CLOSE") == 0) {
            if (session.rx_buf != NULL) {
                session_close(&session);
            }
        } else if (strcmp(cmd, "QUIT") == 0) {
            break;
        } else {
            printf("[gateway] unknown command\n");
        }
    }
    printf("[gateway] shutdown\n");
    return 0;
}
