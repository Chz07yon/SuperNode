/*
 * Tech Nova Smart Drainage - Shared ESP32 Configuration Template
 * Copy this file to `config.h` in your Arduino sketch folder (`config.h` is git-ignored).
 * NEVER commit real Wi-Fi passwords into git or share them in patches.
 *
 * Hardware: Ultrasonic sensor + one pusher servo + ESP32-CAM.
 * NO flow sensor and NO pressure sensor are used.
 * ESP32s hold NO Supabase URLs or keys; the laptop bridge talks to Supabase.
 */

#pragma once

// --- Wi-Fi Hotspot Credentials (replace in your local git-ignored config.h) ---
#define WIFI_SSID           "REPLACE_WITH_HOTSPOT_SSID"
#define WIFI_PASSWORD       "REPLACE_WITH_HOTSPOT_PASSWORD"

// --- Static IP Configuration (same hotspot subnet, e.g. 10.78.165.x) ---
// Set USE_STATIC_IP to 1 once your hotspot subnet/gateway is confirmed.
#define USE_STATIC_IP       1
#define MAIN_ESP_IP         10, 78, 165, 12
#define CAMERA_ESP_IP       10, 78, 165, 149
#define GATEWAY_IP          10, 78, 165, 1
#define SUBNET_MASK         255, 255, 255, 0
#define DNS_IP              10, 78, 165, 1

// --- Device Identity ---
#define NODE_ID             "node-01"
#define FW_VERSION          "1.2.0-bridge"

// --- Camera Peer URL (Main ESP32 calls /capture, /verdict-status, /delete) ---
#define CAMERA_BASE_URL     "http://10.78.165.149"

// --- Existing Sketch Thresholds & Timings (preserved) ---
#define REARM_DISTANCE_CM   7.0f      // Detection starts / re-arms above 7 cm
#define DETECT_DISTANCE_CM  5.0f      // Camera capture triggers at <= 5 cm
#define SAMPLE_INTERVAL_MS  10000UL   // Sensor sample every 10 s

// --- Verdict Polling & Fallback ---
#define VERDICT_TIMEOUT_MS  10000UL   // Wait up to 10 s for bridge verdict before fallback push
#define VERDICT_POLL_MS     500UL     // Poll /verdict-status every 500 ms
#define MAX_SKIPS           3         // Force push after MAX_SKIPS consecutive SKIP verdicts

// --- GPIO Pins (verify against docs/wiring.md) ---
#define PIN_ULTRASONIC_TRIG 5
#define PIN_ULTRASONIC_ECHO 18        // 5V ECHO -> 3.3V divider required!
#define PIN_SERVO_PUSHER    13        // External 5V-6V >= 3A supply + shared GND
