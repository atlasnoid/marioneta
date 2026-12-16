// Marioneta — build-time configuration. Edit here, not in main.cpp.
// Pins, limits, names and the rest of a robot's setup are NOT here: they are configured at run time from
// the web app (Configure tab) and saved on the ESP32. The values below are only the factory defaults used
// the very first time the board boots (they describe the Bot'n Roll / MeArm 4-DOF arm this project started with).
#pragma once

#define FW_VERSION "2.6.0"
#define APP_NAME "marioneta"

// Wi-Fi access point created by the ESP32. CHANGE THE PASSWORD if the robot is used anywhere public:
// anyone on this network can move it (there is no other login).
#define WIFI_SSID "Braco"
#define WIFI_PASS "12345678"      // WPA2 needs 8–63 characters
// https://192.168.4.1/ with a self-signed certificate (src/cert.h, made by tools/make_cert.sh). Needed for the phone-tilt
// controller and the Gamepad API: browsers only expose them to secure contexts, and plain http://192.168.4.1 is not one.
// The http:// page keeps working for everything else, and the robot starts without https if memory is short.
// Costs ~100 KB of flash and ~40 KB of RAM per open TLS connection (2 at most). Set to 0 to build http-only.
// 2.6.0: OFF by default. Bluetooth (below) + the https app on Cloudflare Pages give the phone a secure context without it, and
// NimBLE needs the flash (see CHANGELOG 2.6.0). Build with -DENABLE_HTTPS=1 to get it back (then the OTA slot is ~94 % full).
#ifndef ENABLE_HTTPS
#define ENABLE_HTTPS 0
#endif
#define HTTPS_MAX_CONN 2
#define HTTPS_MIN_HEAP 110000     // do not start https if less heap than this is free at boot
// Bluetooth Low Energy (NimBLE): the phone's Chrome drives the arm with Web Bluetooth from the https app, without leaving its own Wi-Fi.
// The protocol is described at the top of src/ble_link.h. Anyone within ~10 m can connect (no pairing), like the open Wi-Fi password.
#ifndef ENABLE_BLE
#define ENABLE_BLE 1
#endif
#define BLE_NAME "Braco"
#define BLE_SVC_UUID "b1a3c0de-0001-4a7e-9a1f-5a7e4d41524f"
#define BLE_RX_UUID  "b1a3c0de-0002-4a7e-9a1f-5a7e4d41524f"   // phone -> arm: write / write without response
#define BLE_TX_UUID  "b1a3c0de-0003-4a7e-9a1f-5a7e4d41524f"   // arm -> phone: notify
#define BLE_MIN_HEAP 70000                                    // do not start Bluetooth if less heap than this is free at boot
// Over-the-air updates (ArduinoOTA). Needs two app slots: the Bluetooth build uses one big slot (partitions_ble.csv), so it is OFF there.
#ifndef ENABLE_OTA
#define ENABLE_OTA 1
#endif
#define OTA_HOSTNAME "braco"
#define OTA_PASSWORD ""           // empty = no password for over-the-air upload

// Factory defaults (first boot only): actuator 1..N -> GPIO and name.
//   1 Shoulder (Ombro)  2 Gripper (Garra)  3 Base  4 Elbow (Cotovelo)
// GPIO 14 never answered on the original board, so the gripper uses GPIO 25.
#define DEFAULT_COUNT 4
static const int DEFAULT_PINS[DEFAULT_COUNT] = {13, 25, 27, 26};
static const char* const DEFAULT_NAMES[DEFAULT_COUNT] = {"Ombro", "Garra", "Base", "Cotovelo"};

// Output-capable GPIOs that are safe to use for servos on a classic ESP32 (not boot-strapping, not flash,
// not UART0, not input-only). The firmware refuses any other pin.
static const int SAFE_PINS[] = {4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};

// Pulse width that maps to 0° and 180° (MG90S: 500–2400 µs; narrow this if your servos hit their stops)
#define US_MIN 500
#define US_MAX 2400

#define DEFAULT_SPEED_MS 15       // milliseconds per degree (0 = jump)
#define JOY_TIMEOUT_MS 500        // "joy" (continuous remote control) stops by itself if no packet arrives for this long

#define MAX_ACT 12                // LEDC has 16 channels; 12 is plenty and keeps the state JSON small
#define MAX_POSES 16
#define MAX_SEQS 6
#define MAX_STEPS 12
#define MAX_UI_BYTES 6000         // /ui  : robot profile extras (photo dots, control mapping)
#define MAX_PHOTO_BYTES 70000     // /foto: robot photo as a data URL
