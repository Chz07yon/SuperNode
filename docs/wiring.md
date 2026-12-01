# Hardware Wiring, Power Budget & Safety Guide

> **Sensors NOT used:** The **flow sensor** and **pressure sensor** have been physically removed from the project and must not be wired or enabled in firmware.
>
> **Active hardware:** Main ESP32 (HC-SR04 ultrasonic sensor + single pusher servo), ESP32-CAM (OV2640 RGB565 on-demand capture), external 5V–6V servo power supply, and laptop bridge on the same 2.4 GHz Wi-Fi hotspot.

---

## 1. Main ESP32 Pin Map

| Peripheral | Signal | ESP32 GPIO | Direction | Notes |
| --- | --- | --- | --- | --- |
| Ultrasonic Sensor | `TRIG` | `GPIO 5` | Output | 3.3V trigger pulse works reliably on HC-SR04 |
| Ultrasonic Sensor | `ECHO` | `GPIO 18` | Input | **5V -> 3.3V voltage divider required** (e.g., `1 kΩ` + `2 kΩ`) |
| Pusher Servo (`MG996R`) | `PWM` | `GPIO 13` | Output | Power servo from external `5V–6V >= 3A` supply with **shared GND** |

## 2. ESP32-CAM & Hotspot Peer Communication

- Both Main ESP32 (`MAIN_ESP_URL`, e.g. `http://10.78.165.12`) and ESP32-CAM (`CAMERA_URL`, e.g. `http://10.78.165.149`) connect to the same **2.4 GHz** hotspot with static IPs configured in `config.h`.
- Main ESP32 calls the ESP32-CAM HTTP endpoints directly: `GET /capture`, `GET /verdict-status`, `GET /delete`.
- The laptop bridge polls Main ESP32 (`GET /status`, `GET /readings?since=<seq>`) and ESP32-CAM (`GET /status`, `GET /frame`, `GET /verdict?v=<n>&push=<0|1>`).
- Neither ESP32 holds Supabase credentials.

## 3. Critical Safety Rules

1. **5V -> 3.3V Level Shifting (`GPIO 18` ECHO):** Never wire 5V HC-SR04 `ECHO` directly into an ESP32 GPIO pin. Use a `1 kΩ` / `2 kΩ` resistor divider (`5V * 2/(1+2) = 3.33V`).
2. **External Servo Supply + Shared GND:** Never power `MG996R` from the ESP32's `3V3` or `VIN` USB rail. Use an external `5V–6V >= 3A` supply and tie its negative rail to the ESP32 `GND`.
3. **Optional Chamber Calibration:** Only enter `chamber_empty_cm` and `chamber_full_cm` in **Devices & Settings** if the ultrasonic sensor is mounted to measure the collection chamber; otherwise leave them empty so ultrasonic distance is displayed neutrally.
