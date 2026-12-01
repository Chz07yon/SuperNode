/*
 * Tech Nova Smart Drainage - ESP32 Configuration Template
 * Copy this file to config.h before compiling (config.h is git-ignored).
 * Never commit real Wi-Fi passwords.
 *
 * Hardware: Ultrasonic sensor + one pusher servo + ESP32-CAM.
 * NO flow sensor and NO pressure sensor are used.
 */

#pragma once

#define WIFI_SSID           "REPLACE_WITH_HOTSPOT_SSID"
#define WIFI_PASSWORD       "REPLACE_WITH_HOTSPOT_PASSWORD"

#define USE_STATIC_IP       1
#define MAIN_ESP_IP         10, 78, 165, 12
#define CAMERA_ESP_IP       10, 78, 165, 149
#define GATEWAY_IP          10, 78, 165, 1
#define SUBNET_MASK         255, 255, 255, 0
#define DNS_IP              10, 78, 165, 1

#define NODE_ID             "node-01"
#define FW_VERSION          "1.2.0-bridge"
#define CAMERA_BASE_URL     "http://10.78.165.149"

#define REARM_DISTANCE_CM   7.0f
#define DETECT_DISTANCE_CM  5.0f
#define SAMPLE_INTERVAL_MS  10000UL
#define VERDICT_TIMEOUT_MS  10000UL
#define VERDICT_POLL_MS     500UL
#define MAX_SKIPS           3

#define PIN_ULTRASONIC_TRIG 5
#define PIN_ULTRASONIC_ECHO 18
#define PIN_SERVO_PUSHER    13
