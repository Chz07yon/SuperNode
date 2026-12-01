/*
 * Tech Nova Smart Drainage - ESP32 Controller Firmware (Arduino Framework)
 *
 * Implements /docs/supabase-contract.md over HTTPS RPCs:
 *   - device_ingest_reading  (every 5 s, median of 5 ultrasonic samples + raw flow pulses)
 *   - device_next_command    (every 2.5 s, atomic pending command fetch)
 *   - device_ack_command     (reports done/failed + ok/error result)
 *
 * Libraries required:
 *   - ESP32Servo (Kevin Harrington / John K. Bennett)
 *   - ArduinoJson (>= 7.x or 6.x; written cleanly for ArduinoJson 7)
 *
 * Copy config.example.h -> config.h before compiling.
 */

#include <Arduino.h>
#include <math.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include "esp_timer.h"

#include "config.h"

// ============================================================================
// Data Structures
// ============================================================================

struct TelemetryReading {
  bool     ultrasonicValid;
  float    ultrasonicCm;
  uint32_t flowPulses;
  uint32_t flowIntervalMs;
  uint64_t uptimeS;
  bool     wifiRssiValid;
  int32_t  wifiRssi;
};

struct PendingAck {
  bool     used;
  char     commandId[48];
  char     status[12]; // "done" or "failed"
  char     result[128];
  uint32_t durationMs;
};

enum ServoPhase {
  SERVO_IDLE = 0,
  SERVO_PUSH_EXTEND,
  SERVO_PUSH_HOLD,
  SERVO_PUSH_RETURN,
  SERVO_BYPASS_MOVE
};

// ============================================================================
// Globals
// ============================================================================

// Flow interrupt counter
portMUX_TYPE g_flowMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t g_flowPulseCount = 0;

// Ultrasonic interval sample buffer (median of up to 5 valid samples)
static const uint8_t ULTRA_MAX_SAMPLES = 5;
float    g_ultraSamples[ULTRA_MAX_SAMPLES];
uint8_t  g_ultraSampleCount = 0;
uint32_t g_lastUltraSampleMs = 0;

// Telemetry & command timers
uint32_t g_lastTelemetryMs = 0;
uint32_t g_lastCommandPollMs = 0;
uint32_t g_lastCloudOkMs = 0;

// Wi-Fi reconnect backoff
uint32_t g_wifiRetryDelayMs = 2000UL;
uint32_t g_lastWifiAttemptMs = 0;
bool     g_wifiWasConnected = false;

// RAM ring buffers for offline resilience
TelemetryReading g_readingBuffer[READING_BUFFER_CAPACITY];
uint8_t g_readingBufHead = 0;
uint8_t g_readingBufCount = 0;

PendingAck g_ackBuffer[ACK_BUFFER_CAPACITY];

// Recently executed command IDs to prevent duplicate execution
static const uint8_t EXECUTED_IDS_CAP = 16;
char    g_executedIds[EXECUTED_IDS_CAP][48];
uint8_t g_executedIdsWriteIdx = 0;

// Servos & state machine
Servo g_servoMG996R;
Servo g_servoSG90;

ServoPhase g_servoPhase = SERVO_IDLE;
Servo*     g_activeServo = nullptr;
int        g_activeServoPin = -1;
char       g_activeServoName[16] = "";
char       g_activeAction[24] = "";
char       g_activeCommandId[48] = "";
bool       g_activeIsCloudCommand = false;
uint32_t   g_servoStartMs = 0;
uint32_t   g_servoPhaseMs = 0;

// Local autonomy tracking
uint32_t g_lastLocalAutonomyMs = 0;
bool     g_localBypassOpened = false;
float    g_latestUltrasonicCm = 0.0f;
bool     g_latestUltrasonicValid = false;
uint32_t g_latestFlowPulses = 0;

// ============================================================================
// ISR & Helpers
// ============================================================================

void IRAM_ATTR onFlowPulse() {
  portENTER_CRITICAL_ISR(&g_flowMux);
  g_flowPulseCount++;
  portEXIT_CRITICAL_ISR(&g_flowMux);
}

uint64_t getUptimeSeconds() {
  return static_cast<uint64_t>(esp_timer_get_time() / 1000000ULL);
}

void setStatusLed(bool on) {
#if PIN_STATUS_LED >= 0
  digitalWrite(PIN_STATUS_LED, on ? HIGH : LOW);
#endif
}

bool isCommandAlreadyExecuted(const char* cmdId) {
  if (!cmdId || cmdId[0] == '\0') return false;
  for (uint8_t i = 0; i < EXECUTED_IDS_CAP; i++) {
    if (strncmp(g_executedIds[i], cmdId, 47) == 0) {
      return true;
    }
  }
  return false;
}

void markCommandExecuted(const char* cmdId) {
  if (!cmdId || cmdId[0] == '\0') return;
  strncpy(g_executedIds[g_executedIdsWriteIdx], cmdId, 47);
  g_executedIds[g_executedIdsWriteIdx][47] = '\0';
  g_executedIdsWriteIdx = (g_executedIdsWriteIdx + 1) % EXECUTED_IDS_CAP;
}

// ============================================================================
// Ultrasonic Sampling (Median of up to 5 valid samples)
// ============================================================================

void sampleUltrasonicOnce() {
  digitalWrite(PIN_ULTRASONIC_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_ULTRASONIC_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_ULTRASONIC_TRIG, LOW);

  unsigned long durationUs = pulseIn(PIN_ULTRASONIC_ECHO, HIGH, ULTRASONIC_TIMEOUT_US);
  if (durationUs == 0) {
    return; // Timeout / out-of-range
  }

  float cm = (static_cast<float>(durationUs) * 0.0343f) * 0.5f;
  if (cm < ULTRASONIC_MIN_CM || cm > ULTRASONIC_MAX_CM) {
    return; // Reject out-of-range reading
  }

  if (g_ultraSampleCount < ULTRA_MAX_SAMPLES) {
    g_ultraSamples[g_ultraSampleCount++] = cm;
  } else {
    // Shift left to keep the newest 5 valid samples in this interval
    for (uint8_t i = 1; i < ULTRA_MAX_SAMPLES; i++) {
      g_ultraSamples[i - 1] = g_ultraSamples[i];
    }
    g_ultraSamples[ULTRA_MAX_SAMPLES - 1] = cm;
  }
}

bool computeMedianUltrasonic(float& outMedianCm) {
  if (g_ultraSampleCount == 0) {
    return false;
  }

  float sorted[ULTRA_MAX_SAMPLES];
  uint8_t n = g_ultraSampleCount;
  for (uint8_t i = 0; i < n; i++) {
    sorted[i] = g_ultraSamples[i];
  }

  // Insertion sort (n <= 5)
  for (uint8_t i = 1; i < n; i++) {
    float key = sorted[i];
    int8_t j = static_cast<int8_t>(i) - 1;
    while (j >= 0 && sorted[j] > key) {
      sorted[j + 1] = sorted[j];
      j--;
    }
    sorted[j + 1] = key;
  }

  if (n % 2 == 1) {
    outMedianCm = sorted[n / 2];
  } else {
    outMedianCm = 0.5f * (sorted[(n / 2) - 1] + sorted[n / 2]);
  }
  return true;
}

// ============================================================================
// Ring Buffers (Offline Telemetry & Acks)
// ============================================================================

void enqueueReading(const TelemetryReading& r) {
  uint8_t writeIdx = (g_readingBufHead + g_readingBufCount) % READING_BUFFER_CAPACITY;
  if (g_readingBufCount == READING_BUFFER_CAPACITY) {
    // Overwrite oldest when full
    g_readingBufHead = (g_readingBufHead + 1) % READING_BUFFER_CAPACITY;
  } else {
    g_readingBufCount++;
  }
  g_readingBuffer[writeIdx] = r;
}

bool peekReading(TelemetryReading& out) {
  if (g_readingBufCount == 0) return false;
  out = g_readingBuffer[g_readingBufHead];
  return true;
}

void popReading() {
  if (g_readingBufCount == 0) return;
  g_readingBufHead = (g_readingBufHead + 1) % READING_BUFFER_CAPACITY;
  g_readingBufCount--;
}

void enqueueAck(const char* cmdId, const char* status, const char* result, uint32_t durationMs) {
  if (!cmdId || cmdId[0] == '\0') return;
  for (uint8_t i = 0; i < ACK_BUFFER_CAPACITY; i++) {
    if (!g_ackBuffer[i].used) {
      g_ackBuffer[i].used = true;
      strncpy(g_ackBuffer[i].commandId, cmdId, sizeof(g_ackBuffer[i].commandId) - 1);
      strncpy(g_ackBuffer[i].status, status, sizeof(g_ackBuffer[i].status) - 1);
      strncpy(g_ackBuffer[i].result, result, sizeof(g_ackBuffer[i].result) - 1);
      g_ackBuffer[i].durationMs = durationMs;
      return;
    }
  }
  // Overwrite slot 0 if queue full
  g_ackBuffer[0].used = true;
  strncpy(g_ackBuffer[0].commandId, cmdId, sizeof(g_ackBuffer[0].commandId) - 1);
  strncpy(g_ackBuffer[0].status, status, sizeof(g_ackBuffer[0].status) - 1);
  strncpy(g_ackBuffer[0].result, result, sizeof(g_ackBuffer[0].result) - 1);
  g_ackBuffer[0].durationMs = durationMs;
}

// ============================================================================
// HTTPS RPC Client (WiFiClientSecure)
// ============================================================================

void configureTls(WiFiClientSecure& client) {
#if TLS_ALLOW_INSECURE_PROTOTYPE
  // Prototype mode only. Isolated here for easy replacement with CA pinning.
  client.setInsecure();
#else
  client.setCACert(SUPABASE_ROOT_CA_PEM);
#endif
}

bool postRpc(const char* fnName, const String& jsonBody, String& outResponse, int& outHttpCode) {
  if (WiFi.status() != WL_CONNECTED) {
    outHttpCode = -1;
    return false;
  }

  WiFiClientSecure secureClient;
  configureTls(secureClient);
  secureClient.setTimeout(HTTP_TIMEOUT_MS / 1000);

  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/rpc/" + fnName;
  if (!http.begin(secureClient, url)) {
    outHttpCode = -2;
    return false;
  }

  http.setTimeout(HTTP_TIMEOUT_MS);
  http.addHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_PUBLISHABLE_KEY);
  http.addHeader("Content-Type", "application/json");

  outHttpCode = http.POST(jsonBody);
  if (outHttpCode > 0) {
    outResponse = http.getString();
  } else {
    outResponse = "";
  }
  http.end();

  if (outHttpCode >= 200 && outHttpCode < 300) {
    g_lastCloudOkMs = millis();
    return true;
  }
  return false;
}

bool sendReadingRpc(const TelemetryReading& r) {
  JsonDocument doc;
  doc["p_node_id"] = NODE_ID;
  doc["p_device_token"] = DEVICE_TOKEN;
  if (r.ultrasonicValid) {
    doc["p_ultrasonic_cm"] = roundf(r.ultrasonicCm * 100.0f) / 100.0f;
  } else {
    doc["p_ultrasonic_cm"] = nullptr;
  }
  doc["p_flow_pulses"] = r.flowPulses;
  doc["p_flow_interval_ms"] = r.flowIntervalMs;
  doc["p_uptime_s"] = r.uptimeS;
  if (r.wifiRssiValid) {
    doc["p_wifi_rssi"] = r.wifiRssi;
  } else {
    doc["p_wifi_rssi"] = nullptr;
  }
  doc["p_fw"] = FW_VERSION;
  doc["p_source"] = "hardware";

  String body;
  serializeJson(doc, body);

  String resp;
  int code = 0;
  bool ok = postRpc("device_ingest_reading", body, resp, code);
  if (!ok) {
    Serial.printf("[RPC] device_ingest_reading failed HTTP %d\n", code);
  }
  return ok;
}

bool sendAckRpc(const PendingAck& ack) {
  JsonDocument doc;
  doc["p_node_id"] = NODE_ID;
  doc["p_device_token"] = DEVICE_TOKEN;
  doc["p_command_id"] = ack.commandId;
  doc["p_status"] = ack.status;
  doc["p_result"] = ack.result;
  doc["p_duration_ms"] = ack.durationMs;

  String body;
  serializeJson(doc, body);

  String resp;
  int code = 0;
  bool ok = postRpc("device_ack_command", body, resp, code);
  if (!ok) {
    Serial.printf("[RPC] device_ack_command failed HTTP %d\n", code);
  }
  return ok;
}

// ============================================================================
// Servo Safety & Non-Blocking Actuation State Machine
// ============================================================================

bool resolveServoTarget(const char* servoName, Servo*& outServo, int& outPin) {
  if (strcmp(servoName, "MG996R") == 0) {
    outServo = &g_servoMG996R;
    outPin = PIN_SERVO_MG996R;
    return true;
  }
  if (strcmp(servoName, "SG90") == 0) {
    outServo = &g_servoSG90;
    outPin = PIN_SERVO_SG90;
    return true;
  }
  return false;
}

void writeSafeServoAngle(Servo* s, int angle) {
  if (!s) return;
  int safeAngle = constrain(angle, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
  s->write(safeAngle);
}

void stopAndDetachActiveServo() {
  if (g_activeServo && g_activeServo->attached()) {
    g_activeServo->detach();
  }
  g_activeServo = nullptr;
  g_activeServoPin = -1;
  g_servoPhase = SERVO_IDLE;
}

void finishServoOperation(bool ok, const char* message) {
  uint32_t durationMs = millis() - g_servoStartMs;
  if (g_activeIsCloudCommand && g_activeCommandId[0] != '\0') {
    enqueueAck(
      g_activeCommandId,
      ok ? "done" : "failed",
      message,
      durationMs
    );
  }
  Serial.printf(
    "[SERVO] %s on %s finished (%s, %lums): %s\n",
    g_activeAction,
    g_activeServoName,
    ok ? "ok" : "error",
    static_cast<unsigned long>(durationMs),
    message
  );
  stopAndDetachActiveServo();
}

bool startServoAction(
  const char* action,
  const char* servoName,
  const char* commandId,
  bool isCloudCommand
) {
  if (g_servoPhase != SERVO_IDLE) {
    return false;
  }

  Servo* target = nullptr;
  int pin = -1;
  if (!resolveServoTarget(servoName, target, pin)) {
    if (isCloudCommand && commandId && commandId[0] != '\0') {
      enqueueAck(commandId, "failed", "error: invalid servo model", 0);
    }
    return false;
  }

  if (
    strcmp(action, "push_cycle") != 0 &&
    strcmp(action, "bypass_open") != 0 &&
    strcmp(action, "bypass_close") != 0
  ) {
    if (isCloudCommand && commandId && commandId[0] != '\0') {
      enqueueAck(commandId, "failed", "error: unknown action", 0);
    }
    return false;
  }

  g_activeServo = target;
  g_activeServoPin = pin;
  strncpy(g_activeServoName, servoName, sizeof(g_activeServoName) - 1);
  strncpy(g_activeAction, action, sizeof(g_activeAction) - 1);
  if (commandId) {
    strncpy(g_activeCommandId, commandId, sizeof(g_activeCommandId) - 1);
  } else {
    g_activeCommandId[0] = '\0';
  }
  g_activeIsCloudCommand = isCloudCommand;
  g_servoStartMs = millis();
  g_servoPhaseMs = g_servoStartMs;

  if (!g_activeServo->attached()) {
    g_activeServo->attach(g_activeServoPin, 500, 2400);
  }

  if (strcmp(action, "push_cycle") == 0) {
    writeSafeServoAngle(g_activeServo, SERVO_PUSHER_PUSH_ANGLE);
    g_servoPhase = SERVO_PUSH_EXTEND;
  } else if (strcmp(action, "bypass_open") == 0) {
    writeSafeServoAngle(g_activeServo, SERVO_BYPASS_OPEN_ANGLE);
    g_servoPhase = SERVO_BYPASS_MOVE;
  } else {
    writeSafeServoAngle(g_activeServo, SERVO_BYPASS_CLOSED_ANGLE);
    g_servoPhase = SERVO_BYPASS_MOVE;
  }

  return true;
}

void tickServoStateMachine() {
  if (g_servoPhase == SERVO_IDLE) return;

  uint32_t now = millis();
  // Hard timeout guarantee: a servo can never remain energized continuously
  if (now - g_servoStartMs >= SERVO_HARD_TIMEOUT_MS) {
    finishServoOperation(false, "error: servo hard timeout reached");
    return;
  }

  switch (g_servoPhase) {
    case SERVO_PUSH_EXTEND:
      if (now - g_servoPhaseMs >= 750UL) {
        g_servoPhase = SERVO_PUSH_HOLD;
        g_servoPhaseMs = now;
      }
      break;

    case SERVO_PUSH_HOLD:
      if (now - g_servoPhaseMs >= SERVO_PUSHER_HOLD_MS) {
        writeSafeServoAngle(g_activeServo, SERVO_PUSHER_REST_ANGLE);
        g_servoPhase = SERVO_PUSH_RETURN;
        g_servoPhaseMs = now;
      }
      break;

    case SERVO_PUSH_RETURN:
      if (now - g_servoPhaseMs >= 750UL) {
        finishServoOperation(true, "ok: push_cycle completed within safe limits");
      }
      break;

    case SERVO_BYPASS_MOVE:
      if (now - g_servoPhaseMs >= 700UL) {
        char msg[96];
        snprintf(msg, sizeof(msg), "ok: %s completed on %s", g_activeAction, g_activeServoName);
        finishServoOperation(true, msg);
      }
      break;

    case SERVO_IDLE:
    default:
      break;
  }
}

// ============================================================================
// Command Polling & Local Autonomy
// ============================================================================

void pollNextCommand() {
  if (g_servoPhase != SERVO_IDLE || WiFi.status() != WL_CONNECTED) {
    return;
  }

  JsonDocument reqDoc;
  reqDoc["p_node_id"] = NODE_ID;
  reqDoc["p_device_token"] = DEVICE_TOKEN;

  String reqBody;
  serializeJson(reqDoc, reqBody);

  String resp;
  int code = 0;
  if (!postRpc("device_next_command", reqBody, resp, code)) {
    return;
  }

  JsonDocument respDoc;
  DeserializationError err = deserializeJson(respDoc, resp);
  if (err || !respDoc.is<JsonArray>()) {
    return;
  }

  JsonArray arr = respDoc.as<JsonArray>();
  if (arr.size() == 0) {
    return;
  }

  JsonObject cmd = arr[0];
  const char* cmdId = cmd["id"] | "";
  const char* action = cmd["action"] | "";
  const char* servo = cmd["servo"] | "";

  if (cmdId[0] == '\0') return;
  if (isCommandAlreadyExecuted(cmdId)) {
    Serial.printf("[CMD] Ignoring already-executed command %s\n", cmdId);
    return;
  }

  markCommandExecuted(cmdId);
  Serial.printf("[CMD] Executing id=%s action=%s servo=%s\n", cmdId, action, servo);
  startServoAction(action, servo, cmdId, true);
}

void evaluateLocalAutonomy() {
#if LOCAL_AUTONOMY_ENABLED
  if (g_servoPhase != SERVO_IDLE) return;

  uint32_t now = millis();
  bool cloudOffline = (WiFi.status() != WL_CONNECTED) ||
                      (now - g_lastCloudOkMs > CLOUD_OFFLINE_THRESHOLD_MS);
  if (!cloudOffline) {
    g_localBypassOpened = false;
    return;
  }

  if (now - g_lastLocalAutonomyMs < LOCAL_AUTONOMY_COOLDOWN_MS) {
    return;
  }

  // Trigger emergency local bypass if flow stalled during backup
  if (
    !g_localBypassOpened &&
    g_latestUltrasonicValid &&
    g_latestUltrasonicCm <= LOCAL_BYPASS_TRIGGER_CM &&
    g_latestFlowPulses <= LOCAL_BYPASS_FLOW_MIN_PULSES
  ) {
    Serial.println("[LOCAL-AUTONOMY] Cloud offline + blockage signature -> opening bypass");
    if (startServoAction("bypass_open", LOCAL_AUTONOMY_BYPASS_SERVO, nullptr, false)) {
      g_localBypassOpened = true;
      g_lastLocalAutonomyMs = now;
      return;
    }
  }

  // Trigger emergency local push cycle when chamber nears full
  if (g_latestUltrasonicValid && g_latestUltrasonicCm <= LOCAL_CHAMBER_TRIGGER_CM) {
    Serial.println("[LOCAL-AUTONOMY] Cloud offline + chamber threshold -> running push_cycle");
    if (startServoAction("push_cycle", LOCAL_AUTONOMY_PUSHER_SERVO, nullptr, false)) {
      g_lastLocalAutonomyMs = now;
    }
  }
#endif
}

// ============================================================================
// Wi-Fi Non-Blocking Management
// ============================================================================

void tickWifi() {
  wl_status_t status = WiFi.status();
  uint32_t now = millis();

  if (status == WL_CONNECTED) {
    if (!g_wifiWasConnected) {
      g_wifiWasConnected = true;
      g_wifiRetryDelayMs = 2000UL;
      Serial.printf("[WIFI] Connected, IP=%s RSSI=%d dBm\n",
                    WiFi.localIP().toString().c_str(),
                    WiFi.RSSI());
    }
    setStatusLed(true);
    return;
  }

  if (g_wifiWasConnected) {
    g_wifiWasConnected = false;
    Serial.println("[WIFI] Connection lost; starting non-blocking backoff reconnect.");
  }
  setStatusLed((now / 250) % 2 == 0);

  if (now - g_lastWifiAttemptMs >= g_wifiRetryDelayMs) {
    g_lastWifiAttemptMs = now;
    Serial.printf("[WIFI] Reconnect attempt (next backoff %lums)\n",
                  static_cast<unsigned long>(g_wifiRetryDelayMs));
    WiFi.disconnect(false, false);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    g_wifiRetryDelayMs = min(g_wifiRetryDelayMs * 2UL, 30000UL);
  }
}

void flushPendingBuffers() {
  if (WiFi.status() != WL_CONNECTED) return;

  // Flush at most 1 pending ack per tick to stay non-blocking
  for (uint8_t i = 0; i < ACK_BUFFER_CAPACITY; i++) {
    if (g_ackBuffer[i].used) {
      if (sendAckRpc(g_ackBuffer[i])) {
        g_ackBuffer[i].used = false;
      }
      break;
    }
  }

  // Flush at most 1 buffered reading per tick
  TelemetryReading queued;
  if (peekReading(queued)) {
    if (sendReadingRpc(queued)) {
      popReading();
    }
  }
}

// ============================================================================
// Setup & Loop
// ============================================================================

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n[BOOT] Tech Nova Smart Drainage ESP32 starting...");

#if PIN_STATUS_LED >= 0
  pinMode(PIN_STATUS_LED, OUTPUT);
  digitalWrite(PIN_STATUS_LED, LOW);
#endif

  pinMode(PIN_ULTRASONIC_TRIG, OUTPUT);
  digitalWrite(PIN_ULTRASONIC_TRIG, LOW);
  pinMode(PIN_ULTRASONIC_ECHO, INPUT);

  pinMode(PIN_FLOW_SENSOR, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW_SENSOR), onFlowPulse, FLOW_INTERRUPT_MODE);

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  g_servoMG996R.setPeriodHertz(50);
  g_servoSG90.setPeriodHertz(50);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  g_lastWifiAttemptMs = millis();

  g_lastTelemetryMs = millis();
  g_lastCommandPollMs = millis();
  g_lastCloudOkMs = millis();
}

void loop() {
  uint32_t now = millis();

  // 1. Non-blocking Wi-Fi management and servo safety state machine
  tickWifi();
  tickServoStateMachine();

  // 2. Collect ultrasonic samples throughout the 5 s window
  if (now - g_lastUltraSampleMs >= ULTRASONIC_SAMPLE_GAP_MS) {
    g_lastUltraSampleMs = now;
    sampleUltrasonicOnce();
  }

  // 3. Every 5 s: snapshot flow pulses + ultrasonic median -> queue or POST
  if (now - g_lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
    uint32_t intervalMs = now - g_lastTelemetryMs;
    g_lastTelemetryMs = now;

    uint32_t pulses = 0;
    portENTER_CRITICAL(&g_flowMux);
    pulses = g_flowPulseCount;
    g_flowPulseCount = 0;
    portEXIT_CRITICAL(&g_flowMux);

    float medianCm = 0.0f;
    bool ultraOk = computeMedianUltrasonic(medianCm);
    g_ultraSampleCount = 0; // Fresh window for next 5s period

    g_latestUltrasonicValid = ultraOk;
    g_latestUltrasonicCm = medianCm;
    g_latestFlowPulses = pulses;

    TelemetryReading reading;
    reading.ultrasonicValid = ultraOk;
    reading.ultrasonicCm = medianCm;
    reading.flowPulses = pulses;
    reading.flowIntervalMs = intervalMs;
    reading.uptimeS = getUptimeSeconds();
    reading.wifiRssiValid = (WiFi.status() == WL_CONNECTED);
    reading.wifiRssi = reading.wifiRssiValid ? WiFi.RSSI() : 0;

    if (WiFi.status() == WL_CONNECTED) {
      if (!sendReadingRpc(reading)) {
        enqueueReading(reading);
      }
    } else {
      enqueueReading(reading);
    }

    evaluateLocalAutonomy();
  }

  // 4. Every 2.5 s: flush offline buffers and poll device_next_command
  if (now - g_lastCommandPollMs >= COMMAND_POLL_INTERVAL_MS) {
    g_lastCommandPollMs = now;
    flushPendingBuffers();
    pollNextCommand();
  }
}
