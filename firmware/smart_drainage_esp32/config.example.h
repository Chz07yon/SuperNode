#pragma once

// ============================================================================
// Tech Nova Smart Drainage - ESP32 Configuration Template
// Copy this file to config.h (gitignored) and fill in your credentials/pins.
// ============================================================================

// --- Firmware Identity ---
#define NODE_ID "node-01"
#define FW_VERSION "esp32-1.0.0"

// --- Wi-Fi Credentials ---
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// --- Supabase HTTPS Contract (NEVER put SUPABASE_SECRET_KEY on ESP32) ---
#define SUPABASE_URL "https://your-project-ref.supabase.co"
#define SUPABASE_PUBLISHABLE_KEY "your-supabase-publishable-or-anon-key"
#define DEVICE_TOKEN "your-device-token"

// Prototype TLS setting:
// Set to 1 for WiFiClientSecure::setInsecure() during prototype testing.
// TODO: Set to 0 and provide SUPABASE_ROOT_CA_PEM for certificate pinning in production.
#define TLS_ALLOW_INSECURE_PROTOTYPE 1

#if !TLS_ALLOW_INSECURE_PROTOTYPE
static const char* SUPABASE_ROOT_CA_PEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_SUPABASE_ROOT_CA_CERTIFICATE
-----END CERTIFICATE-----
)EOF";
#endif

// --- GPIO Pin Map (ESP32-WROOM-32 / DevKitC) ---
// See /docs/wiring.md for voltage divider / level-shifting and servo power supply notes.
#define PIN_ULTRASONIC_TRIG 5
#define PIN_ULTRASONIC_ECHO 18  // Must be level-shifted 5V -> 3.3V
#define PIN_FLOW_SENSOR     19  // Interrupt input; ensure 3.3V-safe signal
#define PIN_SERVO_MG996R    13  // External 5V/6V >= 3A supply with shared GND
#define PIN_SERVO_SG90      14  // External 5V supply with shared GND
#define PIN_STATUS_LED      2   // Built-in LED on most ESP32 DevKits (-1 to disable)

// --- Sensor Sampling & Guardrails ---
#define TELEMETRY_INTERVAL_MS     5000UL  // POST device_ingest_reading every 5 s
#define COMMAND_POLL_INTERVAL_MS  2500UL  // Poll device_next_command every 2.5 s
#define ULTRASONIC_SAMPLE_GAP_MS  200UL   // Non-blocking sample spacing
#define ULTRASONIC_TIMEOUT_US     25000UL // ~4.3 m max echo wait
#define ULTRASONIC_MIN_CM         2.0f
#define ULTRASONIC_MAX_CM         400.0f
#define FLOW_INTERRUPT_MODE       RISING  // Adjust to FALLING/CHANGE per your flow sensor datasheet

// --- Servo Safe Angle Limits & Hard Timeout ---
// Servos never drive past safe mechanical stops and can never run continuously.
#define SERVO_MIN_ANGLE           10
#define SERVO_MAX_ANGLE           170
#define SERVO_PUSHER_REST_ANGLE   15
#define SERVO_PUSHER_PUSH_ANGLE   155
#define SERVO_PUSHER_HOLD_MS      800UL
#define SERVO_BYPASS_CLOSED_ANGLE 15
#define SERVO_BYPASS_OPEN_ANGLE   110
#define SERVO_HARD_TIMEOUT_MS     5000UL  // Hard safety cutoff + detach

// --- Offline Resilience ---
#define READING_BUFFER_CAPACITY   12      // RAM ring buffer when Wi-Fi/HTTPS is down
#define ACK_BUFFER_CAPACITY       4
#define HTTP_TIMEOUT_MS           4000

// --- Local Autonomy (Offline Fail-Safe When Wi-Fi/Cloud Is Unreachable) ---
// Since servo roles are assigned in dashboard Settings during normal operation,
// configure your local emergency fallback mapping & thresholds here before flashing.
#define LOCAL_AUTONOMY_ENABLED        true
#define CLOUD_OFFLINE_THRESHOLD_MS    20000UL
#define LOCAL_AUTONOMY_COOLDOWN_MS    30000UL
#define LOCAL_AUTONOMY_PUSHER_SERVO   "MG996R" // Must match your physical wiring ("MG996R" or "SG90")
#define LOCAL_AUTONOMY_BYPASS_SERVO   "SG90"   // Must match your physical wiring ("MG996R" or "SG90")
#define LOCAL_CHAMBER_TRIGGER_CM      8.0f     // Trigger local push_cycle when distance <= this cm
#define LOCAL_BYPASS_FLOW_MIN_PULSES  2        // Low flow pulses threshold during backup
#define LOCAL_BYPASS_TRIGGER_CM       12.0f    // Ultrasonic backup threshold to open bypass
