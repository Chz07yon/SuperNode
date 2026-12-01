# Hardware Wiring & Power Budget Guide

This document covers the physical connections for the **Tech Nova Smart Drainage** prototype.

> **Important:**
> - There is **no pressure sensor** on this prototype.
> - Primary and secondary stationary filters have **no sensors** of their own.
> - Flow sensor model and `flow_pulses_per_litre` calibration are **not assumed** — bench-measure your specific sensor and enter `flow_pulses_per_litre` in **Devices & Settings**.
> - Which servo (`MG996R` vs `SG90`) drives the debris pusher vs bypass gate is configured in **Devices & Settings**, not hardcoded in the dashboard.

---

## 1. ESP32 GPIO Pin Map

Default assignments match `firmware/smart_drainage_esp32/config.example.h`:

| Component | Signal | ESP32 GPIO | Direction | Electrical / Conditioning Notes |
| --- | --- | --- | --- | --- |
| Ultrasonic Sensor | `TRIG` | `GPIO 5` | Output (3.3V) | Connects directly to 5V sensor `TRIG` (3.3V logic high is accepted by HC-SR04 / JSN-SR04T). |
| Ultrasonic Sensor | `ECHO` | `GPIO 18` | Input (3.3V max) | **MUST be level-shifted (5V → 3.3V)** via resistor divider or logic shifter. |
| Flow Sensor | `PULSE` | `GPIO 19` | Interrupt Input | Configure pull-up / level-shift per sensor output stage (open-collector vs 5V push-pull). |
| Servo (`MG996R`) | `PWM` | `GPIO 13` | Output (50 Hz PWM) | Power from **dedicated 5V–6V external supply**; signal to `GPIO 13`. |
| Servo (`SG90`) | `PWM` | `GPIO 14` | Output (50 Hz PWM) | Power from external 5V rail (not ESP32 3.3V pin); signal to `GPIO 14`. |
| Status Indicator | `LED` | `GPIO 2` | Output | Onboard LED on most ESP32 DevKit boards (`-1` to disable). |

> Avoid using strapping pins (`GPIO 0`, `GPIO 2`, `GPIO 12`, `GPIO 15`) for sensors that pull the line high/low at boot, and note `GPIO 34–39` are input-only without internal pull-ups.

---

## 2. Power Budget & Servo Isolation

| Rail / Device | Voltage | Idle Current | Typical Active | Peak / Stall Current | Power Source |
| --- | --- | --- | --- | --- | --- |
| ESP32 DevKit (Wi-Fi active) | 5V USB / VIN (3.3V core) | ~45 mA | ~120–160 mA | ~250–350 mA (Wi-Fi TX) | Dedicated 5V USB / regulated 5V |
| Ultrasonic Sensor | 5V DC | ~2 mA | ~15 mA | ~20 mA | 5V rail |
| Flow Pulse Sensor | 5V DC (verify datasheet) | ~5 mA | ~15 mA | ~25 mA | 5V rail |
| `SG90` Micro Servo | 4.8–5.0V DC | ~10 mA | ~150–250 mA | ~550–700 mA | External 5V supply |
| `MG996R` High-Torque Servo | 4.8–6.0V DC | ~10 mA | ~500–900 mA | **~2.0–2.5 A** | **Dedicated 5V–6V ≥ 3 A PSU** |

### Critical Power Rules
1. **Never power `MG996R` from the ESP32 `VIN`/`5V` pin or a laptop USB port.** A single stall or pusher load spike will drop the 5V rail and brown-out reset the ESP32.
2. **Mandatory Common Ground (`GND`):** Connect the negative (`GND`) terminal of the external servo power supply directly to the ESP32 `GND` pin and sensor `GND` so PWM and sensor signals share a common reference.
3. **Bulk Decoupling:** Place a `470 µF – 1000 µF` electrolytic capacitor across the external servo `5V/6V` and `GND` rail close to the servos to absorb mechanical startup transients.
4. **Hardware Hard-Timeout:** Firmware detaches servos after every movement and enforces `SERVO_HARD_TIMEOUT_MS` (`5000 ms` default) so a jammed mechanism cannot stall continuously.

---

## 3. Level-Shifting Notes (3.3V ESP32 Protection)

ESP32 GPIO pins are **not 5V tolerant**. Applying 5V directly to `GPIO 18` (`ECHO`) or `GPIO 19` (`PULSE`) risks permanent pin damage.

### Option A — Resistive Voltage Divider (Ultrasonic `ECHO`)
```text
Sensor ECHO (5V) ──[ 1.0 kΩ ]──┬──> ESP32 GPIO 18 (3.33V)
                               │
                           [ 2.0 kΩ ]
                               │
                              GND
```
Calculation: $5\text{V} \times \frac{2\text{k}\Omega}{1\text{k}\Omega + 2\text{k}\Omega} = 3.33\text{V}$.

### Option B — Flow Sensor Pulse Input (`GPIO 19`)
- **Open-collector / NPN Hall sensor:** Connect a `10 kΩ` pull-up resistor from `GPIO 19` to **ESP32 `3.3V`** (safe without a divider).
- **5V Push-Pull output:** Use a `1 kΩ / 2 kΩ` divider (same as above) or a BSS138 bidirectional level shifter (`HV = 5V`, `LV = 3.3V`).
- Check `FLOW_INTERRUPT_MODE` (`RISING` / `FALLING`) in `config.h` against your flow sensor's datasheet.

---

## 4. Bench Calibration Checklist (No Assumed Values)

1. **Flow Calibration (`flow_pulses_per_litre`):** Run a measured volume (e.g., `1.0 L` or `5.0 L`) of water through the flow sensor, observe raw `pulses/sec` on the dashboard or serial log, divide total pulses by litres, and enter the measured value in **Devices & Settings**.
2. **Ultrasonic Chamber Bounds (`chamber_empty_cm`, `chamber_full_cm`):** Measure the ultrasonic reading with the collection chamber empty (`chamber_empty_cm`) and at full fill mark (`chamber_full_cm`), then save both in **Devices & Settings**.
3. **Servo Mapping (`servo_debris_pusher`, `servo_bypass_gate`):** Explicitly assign `MG996R` and `SG90` in **Devices & Settings** to match your physical mechanical linkages.
