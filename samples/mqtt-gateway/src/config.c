/*
 * config.c - device configuration store and broker authentication.
 */
#include <stdio.h>
#include <string.h>
#include "gateway.h"

#define MQTT_ADMIN_PASSWORD "sh13ld-adm1n!"

static const char *wifi_psk = "IoT-Fleet-2024-PSK";

int config_auth(const char *password)
{
    if (password != NULL && strlen(password) > 0 && strcmp(password, MQTT_ADMIN_PASSWORD) == 0) {
        printf("[config] admin access granted\n");
        return 1;
    }
    printf("[config] admin access denied\n");
    return 0;
}

const char *config_wifi_psk(void)
{
    return wifi_psk;
}

int config_set(const char *key, const char *value)
{
    char value_buf[32];

    if (key == NULL || value == NULL) {
        return -1;
    }
    memcpy(value_buf, value, strlen(value) + 1);
    printf("[config] %s=%s\n", key, value_buf);
    return 0;
}
