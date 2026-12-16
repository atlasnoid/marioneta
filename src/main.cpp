// Marioneta — a web app + generic ESP32 firmware to drive hobby servos (robot arms, puppets, pan/tilt…).
// MIT licence — see LICENSE.
//
// * The robot is described at run time: how many actuators, which GPIO each one uses, limits, home,
//   direction, names. All of it is set from the web app (Configure tab) or with the `act …` commands and
//   saved on the ESP32 — no recompiling to change pins. Only pins in SAFE_PINS (config.h) are accepted.
// * Servos start RELEASED (no signal) until the first command, so nothing jumps at boot.
// * Wi-Fi access point, web app at http://192.168.4.1/ AND https://192.168.4.1/ (self-signed; browsers only give
//   web pages the phone's motion sensors and the Gamepad API on a secure context), text commands on the USB serial
//   port (115200) and on TCP port 23, OTA updates.
// * "Logical" angles: every number you send or read is in the actuator's own frame. `inv N 1` reverses it so
//   that "+" always means up/open, however the horn was mounted; the physical range stays the same.
//
// Commands (one per line; serial, TCP :23 and the web app's GET /c?q=… use the same parser; join several
// with ';').  N = actuator number (1..count)
//   N A                    move to A degrees, smoothly, inside its limits  ("todos A" = all)
//   ir N A [MS]            same, but this move runs at MS ms per degree (0 = jump; not saved): used by the preset points
//   lim N min max          allowed range (saved)          vel MS    speed in ms per degree, 0 = jump (saved)
//   solta N | solta todos  stop sending signal: goes limp; also stops sequences and joy
//   inv N 0|1              reverse direction; limits/home/poses are mirrored (saved)
//   nome N text            name (saved)                   defcasa N [A]  set home    casa [N|todos]  go home
//   act add PIN            add an actuator on GPIO PIN    act pin N PIN  change its pin
//   act del N              remove it (releases all)       act clear      remove everything incl. poses/sequences
//   joy 3:0.4,1:-0.2       continuous control: speed as a fraction -1..1 of the max speed, per actuator.
//                          Must be repeated at least every JOY_TIMEOUT_MS or everything stops by itself.
//                          `joy` alone stops.
//   pose save NAME | pose add NAME|a1,a2,… | pose go ID | pose del ID
//   seq save ID|LOOP|NAME|PID:MS,…  (ID 0 = new)   seq play ID | seq stop | seq del ID
//   acop                   coupled limits (MeArm): the elbow's range for each shoulder angle, physical degrees
//   acop set 10:0-75,30:0-70,…   save a new table · acop padrao  the measured one · acop off  no table
//   acop pausa 1|0         suspend the table until `acop pausa 0` or a reboot (to measure a new point; not saved)
//   ?                      status
// Bluetooth (2.6): the same lines over BLE, see src/ble_link.h
#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include "config.h"
#if ENABLE_OTA
#include <ArduinoOTA.h>
#endif
#include <WebServer.h>
#include <LittleFS.h>
#include <ESP32Servo.h>
#include "config.h"
#include "ui_gz.h"
#include "acop.h"
#if ENABLE_HTTPS
#include <esp_https_server.h>
#include "cert.h"
#endif

WebServer web(80);
WiFiServer srv(23);
WiFiClient cli;
Preferences pref;

int nAct = 0;
int pino[MAX_ACT];
int angulo[MAX_ACT], alvo[MAX_ACT];          // current / target angle (logical)
int limMin[MAX_ACT], limMax[MAX_ACT], casaAng[MAX_ACT];
bool inv[MAX_ACT], ligado[MAX_ACT];
int calMin[MAX_ACT], calMax[MAX_ACT];         // calibrated PHYSICAL range (Preferences «calib», written by the calibration page); 0–180 = none
Servo sv[MAX_ACT];                           // ESP32Servo: 50 Hz, attach(pin, US_MIN, US_MAX); detached = no signal = released
char nomes[MAX_ACT][15];
float fa[MAX_ACT], vj[MAX_ACT];              // joy: float target accumulator and commanded speed fraction
bool joyAtivo = false; unsigned long joyT = 0, joyLast = 0;
int VEL = DEFAULT_SPEED_MS;
int velA[MAX_ACT]; unsigned long tA[MAX_ACT];
unsigned long tMov[MAX_ACT];                      // 2.5.1: last pulse change per servo (auto-release)
int AUTOSOLTA = 2000;                              // ms without movement -> release (0 = off); 16/12: avoid servos straining     // per-move speed override (ms per degree), -1 = use VEL
unsigned long tUlt = 0;

struct Pose { uint16_t id; char name[17]; int16_t a[MAX_ACT]; };
struct Step { uint16_t pid; uint16_t ms; };
struct Seq { uint16_t id; char name[17]; uint8_t loop; uint8_t n; Step st[MAX_STEPS]; };
Pose poses[MAX_POSES]; int nPoses = 0; uint16_t nextPose = 1;
Seq seqs[MAX_SEQS];    int nSeqs = 0;  uint16_t nextSeq = 1;
int seqRun = 0, seqStep = -1, seqPhase = 0; unsigned long seqUntil = 0;

String trata(String l);
String k(const char* p, int i);

// ---------------------------------------------------------------- pins
bool pinoSeguro(int p) { for (unsigned i = 0; i < sizeof(SAFE_PINS) / sizeof(SAFE_PINS[0]); i++) if (SAFE_PINS[i] == p) return true; return false; }
bool pinoUsado(int p, int except = -1) { for (int i = 0; i < nAct; i++) if (i != except && pino[i] == p) return true; return false; }
// v2.4: the PWM is generated by ESP32Servo (the library the hardware test uses), not by hand-made LEDC calls.
// A servo is attached on its first move and detached when released, so "released" really means no pulse at all.
void anexa(int i) { if (sv[i].attached()) sv[i].detach(); }                      // nothing to prepare: attach happens on the first move
void desanexa(int i) { if (sv[i].attached()) sv[i].detach(); }

// ---------------------------------------------------------------- calibration (from the calibration page)
// Namespace «calib», keys mn0..mn3 / mx0..mx3 in the order of the pins 13, 26, 27, 25 (shoulder, elbow, base, gripper), physical
// degrees. They are hard stops: no limit set from the app can go past them. Matched by pin, so the actuator order does not matter.
// v2.5: key «acop» = the coupled-limits table (acop.h), also in «calib». The first boot of 2.5 writes the author's measured values
// (2026-12-16) once, flagged by «def25»; after that the calibration page and `acop set` own them.
static const int CAL_PINS[4] = {13, 26, 27, 25};
static const int CAL_DEF_MN[4] = {10, 0, 5, 90}, CAL_DEF_MX[4] = {55, 75, 175, 180};
#define ACOP_PIN_OMBRO 13
#define ACOP_PIN_COTOVELO 26
Acop acop; int iOmb = -1, iCot = -1; bool acopPausa = false;
int pedCot = 90;                              // the elbow target that was ASKED for (logical); alvo[iCot] is it clamped to the coupled range
void calPadrao() {
  Preferences c; if (!c.begin("calib", false)) return;
  if (!c.isKey("def25")) {
    for (int q = 0; q < 4; q++) { c.putInt(k("mn", q).c_str(), CAL_DEF_MN[q]); c.putInt(k("mx", q).c_str(), CAL_DEF_MX[q]); }
    if (!c.isKey("acop")) c.putString("acop", ACOP_PADRAO_TXT);
    c.putBool("def25", true);
    Serial.println("calib: the author's 2026-12-16 calibration and coupled-limits table written (once)");
  }
  c.end();
}
void acopCarrega() {
  acopPadrao(acop);
  Preferences c; if (c.begin("calib", true)) {
    if (c.isKey("acop")) { String s = c.getString("acop", ACOP_PADRAO_TXT); if (!acopParse(s.c_str(), acop)) acopPadrao(acop); }
    c.end();
  }
}
bool acopGrava(const Acop& t) {
  char b[128]; acopFormat(t, b, sizeof(b));
  Preferences c; if (!c.begin("calib", false)) return false;
  bool ok = c.putString("acop", b) == strlen(b) || strlen(b) == 0; c.end(); return ok;
}
bool calTem = false;
void calCarrega() {
  iOmb = iCot = -1;
  for (int i = 0; i < nAct; i++) { if (pino[i] == ACOP_PIN_OMBRO) iOmb = i; if (pino[i] == ACOP_PIN_COTOVELO) iCot = i; }
  for (int i = 0; i < MAX_ACT; i++) { calMin[i] = 0; calMax[i] = 180; }
  Preferences c; if (!c.begin("calib", true)) return;
  for (int i = 0; i < nAct; i++) for (int q = 0; q < 4; q++) {
    if (pino[i] != CAL_PINS[q] || !c.isKey(k("mn", q).c_str())) continue;
    int mn = constrain(c.getInt(k("mn", q).c_str(), 0), 0, 180), mx = constrain(c.getInt(k("mx", q).c_str(), 180), 0, 180);
    if (mx - mn >= 2) { calMin[i] = mn; calMax[i] = mx; calTem = true; }
  }
  c.end();
}
static inline int calLo(int i) { return inv[i] ? 180 - calMax[i] : calMin[i]; }   // calibrated range in the logical frame
static inline int calHi(int i) { return inv[i] ? 180 - calMin[i] : calMax[i]; }
void calAplica(int i) {                         // keep the limits inside the calibrated range
  limMin[i] = constrain(limMin[i], calLo(i), calHi(i)); limMax[i] = constrain(limMax[i], calLo(i), calHi(i));
  if (limMax[i] - limMin[i] < 1) { limMin[i] = calLo(i); limMax[i] = calHi(i); }
}

// ---------------------------------------------------------------- servos
static inline int fisico(int i, int a) { return inv[i] ? 180 - a : a; }
void pwm(int i, int a) {
  tMov[i] = millis();
  if (!sv[i].attached()) { sv[i].setPeriodHertz(50); sv[i].attach(pino[i], US_MIN, US_MAX); }
  sv[i].writeMicroseconds(map(fisico(i, a), 0, 180, US_MIN, US_MAX));
}

// ---------------------------------------------------------------- coupled limits (MeArm parallelogram), see acop.h
// (a) the elbow never gets a target outside the range allowed for the shoulder's CURRENT angle;
// (b) when the shoulder steps to an angle where the elbow would be outside, the elbow is dragged to the edge in the same tick
//     (≤ ACOP_PASSO_MAX degrees per shoulder degree; if it needs more, the shoulder waits for it). The shoulder is never blocked.
static inline bool acopAtivo() { return acop.n > 0 && !acopPausa && iOmb >= 0 && iCot >= 0; }
void cotRange(int ombroLog, int& lo, int& hi) {          // effective elbow range (logical) for a shoulder angle (logical)
  int pmn, pmx; acopIntervalo(acop, (float)fisico(iOmb, ombroLog), pmn, pmx);
  acopLogico(pmn, pmx, inv[iCot], lo, hi); acopEfetivo(lo, hi, limMin[iCot], limMax[iCot], lo, hi);
}
void acopAlvo() {                                         // (a): re-clamp the elbow's target to the range of the shoulder as it is now
  if (!acopAtivo()) return;
  int lo, hi; cotRange(angulo[iOmb], lo, hi);
  alvo[iCot] = constrain(pedCot, lo, hi);
  fa[iCot] = vj[iCot] != 0 ? constrain(fa[iCot], (float)lo, (float)hi) : (float)alvo[iCot];
}
void acopForca() {                                        // after a JUMP of the shoulder (speed 0, first command): the elbow jumps too
  if (!acopAtivo()) return;
  acopAlvo(); if (!ligado[iCot]) return;
  int lo, hi; cotRange(angulo[iOmb], lo, hi); int c = constrain(angulo[iCot], lo, hi);
  if (c != angulo[iCot]) { angulo[iCot] = c; pwm(iCot, c); }
}
// one degree of servo i towards its target, keeping the elbow inside the coupled range
void avanca(int i) {
  int d = alvo[i] > angulo[i] ? 1 : -1;
  if (acopAtivo() && i == iOmb && ligado[iCot]) {
    int c; bool pode = acopPassoOmbro(acop, fisico(i, angulo[i] + d), inv[iCot], limMin[iCot], limMax[iCot], angulo[iCot], c);
    if (c != angulo[iCot]) { angulo[iCot] = c; pwm(iCot, c); }
    if (!pode) return;                                    // the elbow is still catching up: the shoulder takes this degree next tick
    angulo[i] += d; pwm(i, angulo[i]); acopAlvo(); return;
  }
  if (acopAtivo() && i == iCot) {
    int lo, hi; cotRange(angulo[iOmb], lo, hi); int n = angulo[i] + d;
    if ((n < lo && d < 0) || (n > hi && d > 0)) { alvo[i] = angulo[i]; return; }   // never step further out of the range
  }
  angulo[i] += d; pwm(i, angulo[i]);
}

void seqStop() { seqRun = 0; seqStep = -1; }
void joyParaEm(int i) { if (vj[i] != 0) { vj[i] = 0; alvo[i] = angulo[i]; fa[i] = angulo[i]; if (i == iCot) pedCot = angulo[i]; } }   // spring-button release: stop exactly where it is
void joyZero() { for (int i = 0; i < MAX_ACT; i++) joyParaEm(i); joyAtivo = false; }
void solta(int i) { desanexa(i); ligado[i] = false; vj[i] = 0; velA[i] = -1; }

// fromSeq = true when the sequence runner itself issues the move (must not cancel the sequence)
void manda(int i, int a, bool fromSeq = false) {
  if (!fromSeq) seqStop();
  a = constrain(a, limMin[i], limMax[i]);
  if (i == iCot) { pedCot = a; if (acopAtivo()) { int lo, hi; cotRange(angulo[iOmb], lo, hi); a = constrain(a, lo, hi); } }   // (a)
  if (!ligado[i]) { angulo[i] = a; pwm(i, a); ligado[i] = true; if (i == iOmb) acopForca(); }   // first command: straight there (position unknown)
  alvo[i] = a; fa[i] = a; velA[i] = -1;
  if (VEL == 0) { angulo[i] = a; pwm(i, a); if (i == iOmb) acopForca(); }
}
// like manda(), but this one move runs at its own speed (ms per degree, 0 = jump)
void mandaVel(int i, int a, int ms) {
  manda(i, a);
  if (ms < 0 || ms == VEL) return;
  velA[i] = ms; tA[i] = millis();
  if (ms == 0) { angulo[i] = alvo[i]; pwm(i, alvo[i]); velA[i] = -1; if (i == iOmb) acopForca(); }
}

// ---------------------------------------------------------------- persistence
String k(const char* p, int i) { return String(p) + String(i); }
void gravaAct(int i) {
  pref.putInt(k("pn", i).c_str(), pino[i]);
  pref.putInt(k("mn", i).c_str(), limMin[i]); pref.putInt(k("mx", i).c_str(), limMax[i]);
  pref.putBool(k("iv", i).c_str(), inv[i]); pref.putInt(k("hm", i).c_str(), casaAng[i]); pref.putString(k("nm", i).c_str(), nomes[i]);
}
void gravaTodos() { pref.putUChar("na", nAct); for (int i = 0; i < nAct; i++) gravaAct(i); }
void gravaPoses() { if (nPoses) pref.putBytes("poses", poses, nPoses * sizeof(Pose)); else pref.remove("poses"); pref.putUShort("npid", nextPose); }
void gravaSeqs()  { if (nSeqs) pref.putBytes("seqs", seqs, nSeqs * sizeof(Seq)); else pref.remove("seqs"); pref.putUShort("nsid", nextSeq); }

// copy a user supplied name: printable only, no characters that would break the protocol or JSON,
// cut on a UTF-8 character boundary
void limpa(char* dst, size_t cap, const String& src) {
  size_t n = 0;
  for (size_t i = 0; i < src.length() && n < cap - 1; i++) {
    unsigned char c = src[i];
    if (c < 32 || c == '"' || c == '\\' || c == '|' || c == ',' || c == ':' || c == ';' || c == '<' || c == '>') continue;
    dst[n++] = c;
  }
  size_t i = n; while (i > 0 && ((unsigned char)dst[i - 1] & 0xC0) == 0x80) i--;       // drop an incomplete trailing UTF-8 character
  if (i > 0) { unsigned char lead = dst[i - 1]; size_t need = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1; if (n - (i - 1) < need) n = i - 1; }
  while (n > 0 && dst[n - 1] == ' ') n--;
  dst[n] = 0;
}

Pose* acharPose(int id) { for (int i = 0; i < nPoses; i++) if (poses[i].id == id) return &poses[i]; return nullptr; }
Seq*  acharSeq(int id)  { for (int i = 0; i < nSeqs; i++) if (seqs[i].id == id) return &seqs[i]; return nullptr; }

// ---------------------------------------------------------------- actuators (runtime configuration)
void novoAct(int p) {                 // append an actuator on pin p (already validated)
  int i = nAct++;
  pino[i] = p; limMin[i] = 0; limMax[i] = 180; casaAng[i] = 90; inv[i] = false; ligado[i] = false; nomes[i][0] = 0; velA[i] = -1;
  angulo[i] = alvo[i] = 90; fa[i] = 90; vj[i] = 0;
  for (int q = 0; q < nPoses; q++) poses[q].a[i] = -1;
  anexa(i);
}
void soltaTodos() { for (int i = 0; i < nAct; i++) solta(i); seqStop(); joyZero(); }
void removeAct(int n) {               // n is 0-based. Shifts the others down, so every servo is released
  soltaTodos();
  for (int i = 0; i < nAct; i++) desanexa(i);
  for (int i = n; i < nAct - 1; i++) {
    pino[i] = pino[i+1]; angulo[i] = angulo[i+1]; alvo[i] = alvo[i+1]; limMin[i] = limMin[i+1]; limMax[i] = limMax[i+1];
    casaAng[i] = casaAng[i+1]; inv[i] = inv[i+1]; strcpy(nomes[i], nomes[i+1]);
  }
  for (int q = 0; q < nPoses; q++) { for (int i = n; i < nAct - 1; i++) poses[q].a[i] = poses[q].a[i+1]; poses[q].a[nAct - 1] = -1; }
  nAct--;
  calCarrega();                       // the calibrated stops follow the pins
  for (int i = 0; i < nAct; i++) { ligado[i] = false; anexa(i); }
  gravaTodos(); pref.putUChar("na", nAct); gravaPoses();
}

// ---------------------------------------------------------------- sequences
bool chegou() { for (int i = 0; i < nAct; i++) if (ligado[i] && angulo[i] != alvo[i]) return false; return true; }
void seqComeca(Seq& q, int s) {
  seqStep = s; seqPhase = 0;
  Pose* p = acharPose(q.st[s].pid);
  if (p) for (int i = 0; i < nAct; i++) if (p->a[i] >= 0) manda(i, p->a[i], true);
}
void seqTick() {
  if (!seqRun) return;
  Seq* q = acharSeq(seqRun);
  if (!q || q->n == 0) { seqStop(); return; }
  if (seqPhase == 0) {
    if (chegou()) { seqPhase = 1; seqUntil = millis() + q->st[seqStep].ms; }
  } else if ((long)(millis() - seqUntil) >= 0) {
    int nx = seqStep + 1;
    if (nx >= q->n) { if (!q->loop) { seqStop(); return; } nx = 0; }
    seqComeca(*q, nx);
  }
}

// ---------------------------------------------------------------- joy (continuous remote control with dead-man timeout)
void joyTick() {
  unsigned long now = millis();
  float dt = (now - joyLast) / 1000.0f; joyLast = now; if (dt > 0.1f) dt = 0.1f;
  bool any = false; for (int i = 0; i < nAct; i++) if (vj[i] != 0) any = true;
  if (!any) { joyAtivo = false; return; }
  if (now - joyT > JOY_TIMEOUT_MS) { joyZero(); return; }               // controller went silent: stop
  float vmax = VEL > 0 ? min(110.0f, 1000.0f / VEL) : 110.0f;           // never ask for more than the smoothing can follow
  joyAtivo = true;
  for (int i = 0; i < nAct; i++) {
    if (vj[i] == 0 || !ligado[i]) continue;                             // released actuators are never engaged by joy
    float lo = limMin[i], hi = limMax[i];
    if (i == iCot && acopAtivo()) { int a, b; cotRange(angulo[iOmb], a, b); lo = a; hi = b; }   // the stick stops at the coupled edge
    fa[i] = constrain(fa[i] + vj[i] * vmax * dt, lo, hi);
    alvo[i] = (int)roundf(fa[i]); if (i == iCot) pedCot = alvo[i];
    if (VEL == 0) { angulo[i] = alvo[i]; pwm(i, alvo[i]); if (i == iOmb) acopForca(); }
  }
}

// ---------------------------------------------------------------- web
void jsonEstado(String& j) {
  j.reserve(4200);
  j = "{\"fw\":\"" FW_VERSION "\",\"vel\":" + String(VEL) + ",\"seq\":{\"run\":" + String(seqRun) + ",\"step\":" + String(seqStep) + "},\"s\":[";
  for (int i = 0; i < nAct; i++) {
    if (i) j += ",";
    j += "{\"n\":\"" + String(nomes[i]) + "\",\"pin\":" + String(pino[i]) + ",\"a\":" + String(angulo[i]) + ",\"t\":" + String(alvo[i]) + ",\"mn\":" + String(limMin[i]) + ",\"mx\":" + String(limMax[i]) +
         ",\"on\":" + (ligado[i] ? "true" : "false") + ",\"inv\":" + (inv[i] ? "true" : "false") + ",\"h\":" + String(casaAng[i]) + ",\"cmn\":" + String(calLo(i)) + ",\"cmx\":" + String(calHi(i)) + "}";
  }
  j += "]";
  // coupled limits: o/c = shoulder/elbow actuator (1-based), t = table (physical), lo/hi = the elbow's range right now (logical)
  if (iOmb >= 0 && iCot >= 0 && acop.n > 0) {
    j += ",\"acop\":{\"o\":" + String(iOmb + 1) + ",\"c\":" + String(iCot + 1) + ",\"on\":" + (acopAtivo() ? "true" : "false") + ",\"t\":[";
    for (int q = 0; q < acop.n; q++) { if (q) j += ","; j += "[" + String(acop.p[q].o) + "," + String(acop.p[q].mn) + "," + String(acop.p[q].mx) + "]"; }
    int lo = limMin[iCot], hi = limMax[iCot]; if (acopAtivo()) cotRange(angulo[iOmb], lo, hi);
    j += "],\"lo\":" + String(lo) + ",\"hi\":" + String(hi) + "}";
  }
  j += ",\"p\":[";
  for (int i = 0; i < nPoses; i++) {
    if (i) j += ",";
    j += "{\"id\":" + String(poses[i].id) + ",\"n\":\"" + String(poses[i].name) + "\",\"a\":[";
    for (int a = 0; a < nAct; a++) { if (a) j += ","; j += String(poses[i].a[a]); }
    j += "]}";
  }
  j += "],\"q\":[";
  for (int i = 0; i < nSeqs; i++) {
    if (i) j += ",";
    j += "{\"id\":" + String(seqs[i].id) + ",\"n\":\"" + String(seqs[i].name) + "\",\"l\":" + String(seqs[i].loop) + ",\"st\":[";
    for (int s = 0; s < seqs[i].n; s++) { if (s) j += ","; j += "[" + String(seqs[i].st[s].pid) + "," + String(seqs[i].st[s].ms) + "]"; }
    j += "]}";
  }
  j += "]}";
}
void noCache() { web.sendHeader("Cache-Control", "no-store"); }
String leFicheiro(const char* path) { File f = LittleFS.open(path, "r"); if (!f) return ""; String s = f.readString(); f.close(); return s; }
bool escreveFicheiro(const char* path, const String& s) {
  if (s.length() == 0) { LittleFS.remove(path); return true; }
  File f = LittleFS.open(path, "w"); if (!f) return false; size_t w = f.print(s); f.close(); return w == s.length();
}
bool httpsOn = false, bleOn = false;
String infoJson() {
  String j = "{\"app\":\"" APP_NAME "\",\"fw\":\"" FW_VERSION "\",\"chip\":\"" + String(ESP.getChipModel()) + "\",\"maxAct\":" + String(MAX_ACT) + ",\"types\":[\"servo\"],\"safePins\":[";
  for (unsigned i = 0; i < sizeof(SAFE_PINS) / sizeof(SAFE_PINS[0]); i++) { if (i) j += ","; j += String(SAFE_PINS[i]); }
  j += "],\"caps\":[\"poses\",\"sequences\",\"joy\",\"profile\",\"photo\",\"calib\",\"acop\"";
  if (httpsOn) j += ",\"https\"";
  if (bleOn) j += ",\"ble\"";
  j += "],\"joyTimeoutMs\":" + String(JOY_TIMEOUT_MS) +
       ",\"maxPoses\":" + String(MAX_POSES) + ",\"maxSeqs\":" + String(MAX_SEQS) + ",\"maxSteps\":" + String(MAX_STEPS) +
       ",\"maxPhotoBytes\":" + String(MAX_PHOTO_BYTES) + ",\"heap\":" + String(ESP.getFreeHeap()) +
       ",\"fsTotal\":" + String(LittleFS.totalBytes()) + ",\"fsUsed\":" + String(LittleFS.usedBytes());
  if (httpsOn) j += ",\"httpsPort\":443";
  return j + "}";
}
void rotas() {
  web.on("/", []() {
    web.sendHeader("Content-Encoding", "gzip");
    web.sendHeader("Cache-Control", "no-cache");
    web.send_P(200, "text/html; charset=utf-8", (PGM_P)UI_GZ, UI_GZ_LEN);
  });
  web.on("/api/state", []() { String j; jsonEstado(j); noCache(); web.send(200, "application/json", j); });
  web.on("/c", []() { noCache(); web.send(200, "text/plain; charset=utf-8", trata(web.arg("q"))); });
  web.on("/info", []() { noCache(); web.send(200, "application/json", infoJson()); });
  // UI extras (robot name, photo dots, control mapping): opaque JSON text saved on the ESP32 so every phone sees the same
  web.on("/ui", HTTP_ANY, []() {
    noCache();
    if (web.method() == HTTP_POST) {
      String b = web.arg("plain");
      if (b.length() > MAX_UI_BYTES) { web.send(413, "text/plain", "too big"); return; }
      web.send(escreveFicheiro("/ui.json", b) ? 200 : 500, "text/plain", "ok"); return;
    }
    String s = leFicheiro("/ui.json"); web.send(200, "application/json", s.length() ? s : String("{}"));
  });
  web.on("/foto", HTTP_ANY, []() {    // the robot photo as a data URL (the web app shrinks it first)
    noCache();
    if (web.method() == HTTP_POST) {
      String b = web.arg("plain");
      if (b.length() > MAX_PHOTO_BYTES) { web.send(413, "text/plain", "too big"); return; }
      web.send(escreveFicheiro("/foto.txt", b) ? 200 : 500, "text/plain", "ok"); return;
    }
    web.send(200, "text/plain", leFicheiro("/foto.txt"));
  });
  web.onNotFound([]() { web.send(404, "text/plain", "not found"); });
}

// ---------------------------------------------------------------- https (second server, same API)
// esp_https_server runs in its own FreeRTOS task (pinned to core 0 with the Wi-Fi stack). Everything it touches
// (commands, state, LittleFS) is protected by one recursive mutex that loop() also holds while it runs, so the two
// servers never interleave. The Arduino WebServer on :80 is unchanged.
SemaphoreHandle_t stateMux = nullptr;
struct Lock { Lock() { if (stateMux) xSemaphoreTakeRecursive(stateMux, portMAX_DELAY); } ~Lock() { if (stateMux) xSemaphoreGiveRecursive(stateMux); } };
#if ENABLE_HTTPS
httpd_handle_t httpsSrv = nullptr;
String urlDecode(const char* s) {
  String o; o.reserve(strlen(s));
  for (; *s; s++) {
    if (*s == '+') o += ' ';
    else if (*s == '%' && isxdigit((unsigned char)s[1]) && isxdigit((unsigned char)s[2])) { char h[3] = {s[1], s[2], 0}; o += (char)strtol(h, nullptr, 16); s += 2; }
    else o += *s;
  }
  return o;
}
String queryArg(httpd_req_t* r, const char* key) {
  size_t n = httpd_req_get_url_query_len(r); if (!n || n > 700) return "";
  char* q = (char*)malloc(n + 1); char* v = (char*)malloc(n + 1); String out;
  if (q && v && httpd_req_get_url_query_str(r, q, n + 1) == ESP_OK && httpd_query_key_value(q, key, v, n + 1) == ESP_OK) out = urlDecode(v);
  free(q); free(v); return out;
}
esp_err_t sendText(httpd_req_t* r, int code, const char* type, const String& body) {
  httpd_resp_set_status(r, code == 200 ? "200 OK" : code == 413 ? "413 Payload Too Large" : code == 404 ? "404 Not Found" : "500 Internal Server Error");
  httpd_resp_set_type(r, type); httpd_resp_set_hdr(r, "Cache-Control", "no-store");
  return httpd_resp_send(r, body.c_str(), body.length());
}
bool readBody(httpd_req_t* r, size_t maxLen, String& out) {            // false = too big or a read error
  size_t len = r->content_len; if (len > maxLen) return false;
  out = ""; out.reserve(len); char buf[512]; size_t got = 0;
  while (got < len) {
    int n = httpd_req_recv(r, buf, min(sizeof(buf), len - got)); if (n <= 0) { if (n == HTTPD_SOCK_ERR_TIMEOUT) continue; return false; }
    out.concat(buf, n); got += n;
  }
  return true;
}
esp_err_t hRoot(httpd_req_t* r) {
  httpd_resp_set_type(r, "text/html; charset=utf-8"); httpd_resp_set_hdr(r, "Content-Encoding", "gzip"); httpd_resp_set_hdr(r, "Cache-Control", "no-cache");
  return httpd_resp_send(r, (const char*)UI_GZ, UI_GZ_LEN);                  // the UI is read straight from flash, no lock needed
}
esp_err_t hState(httpd_req_t* r) { Lock l; String j; jsonEstado(j); return sendText(r, 200, "application/json", j); }
esp_err_t hCmd(httpd_req_t* r) { String q = queryArg(r, "q"); Lock l; return sendText(r, 200, "text/plain; charset=utf-8", trata(q)); }
// One WebSocket per page (wss://.../ws): the TLS handshake (about 1.4 s on the ESP32) happens once, then each command or
// state read is a small frame. Text frame in: "<id>|<command>" (or "<id>|@state"); text frame out: "<id>|<reply>".
esp_err_t hWs(httpd_req_t* r) {
  if (r->method == HTTP_GET) return ESP_OK;                                     // the upgrade handshake itself
  httpd_ws_frame_t f = {}; f.type = HTTPD_WS_TYPE_TEXT;
  esp_err_t e = httpd_ws_recv_frame(r, &f, 0); if (e != ESP_OK) return e;
  if (f.len == 0 || f.len > 700) return ESP_FAIL;
  uint8_t* buf = (uint8_t*)calloc(1, f.len + 1); if (!buf) return ESP_ERR_NO_MEM;
  f.payload = buf; e = httpd_ws_recv_frame(r, &f, f.len);
  if (e == ESP_OK && f.type == HTTPD_WS_TYPE_TEXT) {
    String m((const char*)buf); int bar = m.indexOf('|');
    String id = bar < 0 ? String("0") : m.substring(0, bar), c = bar < 0 ? m : m.substring(bar + 1), out;
    { Lock l; if (c == "@state") jsonEstado(out); else out = trata(c); }
    String resp = id + "|" + out;
    httpd_ws_frame_t o = {}; o.type = HTTPD_WS_TYPE_TEXT; o.payload = (uint8_t*)resp.c_str(); o.len = resp.length();
    e = httpd_ws_send_frame(r, &o);
  }
  free(buf); return e;
}
esp_err_t hInfo(httpd_req_t* r) { Lock l; return sendText(r, 200, "application/json", infoJson()); }
esp_err_t storeHandler(httpd_req_t* r, const char* path, size_t maxLen, const char* getType, const char* emptyGet) {
  if (r->method == HTTP_POST) {
    String b; if (!readBody(r, maxLen, b)) return sendText(r, 413, "text/plain", "too big");
    Lock l; return sendText(r, escreveFicheiro(path, b) ? 200 : 500, "text/plain", "ok");
  }
  Lock l; String s = leFicheiro(path); return sendText(r, 200, getType, s.length() ? s : String(emptyGet));
}
esp_err_t hUi(httpd_req_t* r) { return storeHandler(r, "/ui.json", MAX_UI_BYTES, "application/json", "{}"); }
esp_err_t hFoto(httpd_req_t* r) { return storeHandler(r, "/foto.txt", MAX_PHOTO_BYTES, "text/plain", ""); }
void startHttps() {
  if (ESP.getFreeHeap() < HTTPS_MIN_HEAP) { Serial.println("https: not enough free heap, staying on http only"); return; }
  httpd_ssl_config_t cfg = HTTPD_SSL_CONFIG_DEFAULT();
  cfg.cacert_pem = (const uint8_t*)HTTPS_CERT_PEM; cfg.cacert_len = sizeof(HTTPS_CERT_PEM);        // (this field is the server certificate)
  cfg.prvtkey_pem = (const uint8_t*)HTTPS_KEY_PEM; cfg.prvtkey_len = sizeof(HTTPS_KEY_PEM);
  cfg.httpd.core_id = 0;                                    // TLS work next to the Wi-Fi stack; loop() (servo timing) stays on core 1
  cfg.httpd.task_priority = tskIDLE_PRIORITY + 2;
  cfg.httpd.stack_size = 10240; cfg.httpd.max_open_sockets = HTTPS_MAX_CONN; cfg.httpd.max_uri_handlers = 10; cfg.httpd.lru_purge_enable = true;
  cfg.httpd.recv_wait_timeout = 8; cfg.httpd.send_wait_timeout = 8;
  if (httpd_ssl_start(&httpsSrv, &cfg) != ESP_OK) { httpsSrv = nullptr; Serial.println("https: server did not start, staying on http only"); return; }
  const struct { const char* uri; httpd_method_t m; esp_err_t (*fn)(httpd_req_t*); } routes[] = {
    {"/", HTTP_GET, hRoot}, {"/api/state", HTTP_GET, hState}, {"/c", HTTP_GET, hCmd}, {"/info", HTTP_GET, hInfo},
    {"/ui", HTTP_GET, hUi}, {"/ui", HTTP_POST, hUi}, {"/foto", HTTP_GET, hFoto}, {"/foto", HTTP_POST, hFoto}};
  for (auto& rt : routes) { httpd_uri_t u = {}; u.uri = rt.uri; u.method = rt.m; u.handler = rt.fn; httpd_register_uri_handler(httpsSrv, &u); }
  { httpd_uri_t u = {}; u.uri = "/ws"; u.method = HTTP_GET; u.handler = hWs; u.is_websocket = true; httpd_register_uri_handler(httpsSrv, &u); }
  httpsOn = true; Serial.println("https: ready on :443 (self-signed certificate)");
}
#endif

// ---------------------------------------------------------------- commands
String trata(String l) {
  l.trim(); String r = "";
  int sc = l.indexOf(';');                                  // several commands in one line: "1 80;3 100;4 60"
  if (sc >= 0) { r = trata(l.substring(0, sc)); r += trata(l.substring(sc + 1)); return r; }
  if (l == "?") {
    for (int i = 0; i < nAct; i++) r += "servo " + String(i + 1) + " = " + String(angulo[i]) + " (alvo " + String(alvo[i]) + ") lim " + String(limMin[i]) + "-" + String(limMax[i]) + (ligado[i] ? " ligado" : " solto") + (inv[i] ? " inv" : "") + " pin " + String(pino[i]) + ((calMin[i] > 0 || calMax[i] < 180) ? " cal " + String(calMin[i]) + "-" + String(calMax[i]) : "") + "\n";
    if (iOmb >= 0 && iCot >= 0) { char b[128]; acopFormat(acop, b, sizeof(b)); r += String("acop ") + (acop.n ? b : "off") + (acopPausa ? " (pausa)" : "") + "\n"; }
    return r;
  }
  if (l == "acop" || l.startsWith("acop ")) {
    String q = l.substring(4); q.trim();
    if (q.startsWith("set ") || q == "padrao" || q == "off") {
      Acop t; if (q == "padrao") acopPadrao(t); else if (q == "off") t.n = 0; else { String v = q.substring(4); v.trim(); if (!acopParse(v.c_str(), t)) return "erro acop\n"; }
      if (!acopGrava(t)) return "erro acop gravar\n";
      acop = t; acopAlvo();                                 // the elbow moves to the new range smoothly (normal speed), nothing jumps
    } else if (q == "pausa 1") { acopPausa = true; }
    else if (q == "pausa 0") { acopPausa = false; acopAlvo(); }
    else if (q.length()) return "erro acop\n";
    char b[128]; acopFormat(acop, b, sizeof(b)); return String("ok acop ") + (acop.n ? b : "off") + (acopPausa ? " pausa" : "") + "\n";
  }
  if (l == "joy" || l.startsWith("joy ")) {
    String q = l.substring(3); q.trim();
    float nv[MAX_ACT]; for (int i = 0; i < MAX_ACT; i++) nv[i] = 0;
    int pos = 0;
    while (pos < (int)q.length()) {
      int c = q.indexOf(',', pos); if (c < 0) c = q.length();
      String it = q.substring(pos, c); int d = it.indexOf(':');
      if (d > 0) { int n = it.substring(0, d).toInt(); if (n >= 1 && n <= nAct) nv[n-1] = constrain(it.substring(d + 1).toFloat(), -1.0f, 1.0f); }
      pos = c + 1;
    }
    bool any = false;
    for (int i = 0; i < nAct; i++) { if (nv[i] == 0) joyParaEm(i); else { if (vj[i] == 0) fa[i] = alvo[i]; vj[i] = nv[i]; any = true; } }
    if (any) { seqStop(); joyT = millis(); if (!joyAtivo) joyLast = joyT; }
    return "";
  }
  if (l.startsWith("act")) {
    String q = l.substring(3); q.trim();
    if (q.startsWith("add ")) {
      int p = q.substring(4).toInt();
      if (nAct >= MAX_ACT) return "erro cheio\n";
      if (!pinoSeguro(p)) return "erro pino " + String(p) + " nao permitido\n";
      if (pinoUsado(p)) return "erro pino " + String(p) + " ja usado\n";
      novoAct(p); calCarrega(); calAplica(nAct - 1); gravaTodos(); gravaPoses(); return "ok act " + String(nAct) + "\n";
    }
    if (q.startsWith("pin ")) {
      int n, p; if (sscanf(q.c_str(), "pin %d %d", &n, &p) != 2 || n < 1 || n > nAct) return "erro act\n";
      if (!pinoSeguro(p)) return "erro pino " + String(p) + " nao permitido\n";
      if (pinoUsado(p, n - 1)) return "erro pino " + String(p) + " ja usado\n";
      solta(n - 1); desanexa(n - 1); pino[n-1] = p; anexa(n - 1); calCarrega(); calAplica(n - 1); gravaAct(n - 1); return "ok act pin " + String(n) + " " + String(p) + "\n";
    }
    if (q.startsWith("del ")) { int n = q.substring(4).toInt(); if (n < 1 || n > nAct) return "erro act\n"; removeAct(n - 1); return "ok act del\n"; }
    if (q == "clear") {
      soltaTodos(); for (int i = 0; i < nAct; i++) desanexa(i);
      nAct = 0; nPoses = 0; nSeqs = 0; iOmb = iCot = -1; gravaTodos(); gravaPoses(); gravaSeqs(); return "ok act clear\n";
    }
    return "erro act\n";
  }
  if (l.startsWith("lim ")) {
    int n, mn, mx;
    if (sscanf(l.c_str(), "lim %d %d %d", &n, &mn, &mx) == 3 && n >= 1 && n <= nAct && mn < mx) {
      n--; limMin[n] = constrain(mn, calLo(n), calHi(n)); limMax[n] = constrain(mx, calLo(n), calHi(n));
      if (limMax[n] - limMin[n] < 1) { limMin[n] = calLo(n); limMax[n] = calHi(n); }   // asked for a range entirely outside the calibration
      alvo[n] = constrain(alvo[n], limMin[n], limMax[n]); fa[n] = alvo[n];                // never leave a target outside the new range
      if (n == iCot) { pedCot = constrain(pedCot, limMin[n], limMax[n]); acopAlvo(); }
      casaAng[n] = constrain(casaAng[n], limMin[n], limMax[n]); gravaAct(n);
      return "ok lim " + String(n + 1) + " " + String(limMin[n]) + "-" + String(limMax[n]) + "\n";
    }
    return "erro lim\n";
  }
  if (l.startsWith("vel ")) { VEL = max(0, (int)l.substring(4).toInt()); pref.putInt("vel", VEL); return "ok vel " + String(VEL) + "\n"; }
  if (l.startsWith("autosolta")) { String q = l.substring(9); q.trim(); if (q.length()) { AUTOSOLTA = max(0, (int)q.toInt()); pref.putInt("autosolta", AUTOSOLTA); } return "ok autosolta " + String(AUTOSOLTA) + "\n"; }
  if (l.startsWith("solta")) {
    String q = l.substring(5); q.trim(); seqStop();
    if (q == "todos") soltaTodos();
    else { int n = q.toInt(); if (n >= 1 && n <= nAct) solta(n - 1); }
    return "ok solta " + q + "\n";
  }
  if (l.startsWith("inv ")) {
    int n, v;
    if (sscanf(l.c_str(), "inv %d %d", &n, &v) == 2 && n >= 1 && n <= nAct) {
      int i = n - 1;
      if ((v != 0) != inv[i]) {
        inv[i] = (v != 0);
        int a = limMin[i]; limMin[i] = 180 - limMax[i]; limMax[i] = 180 - a;       // same physical range
        angulo[i] = 180 - angulo[i]; alvo[i] = 180 - alvo[i]; fa[i] = alvo[i]; casaAng[i] = 180 - casaAng[i];
        if (i == iCot) pedCot = 180 - pedCot;
        for (int p = 0; p < nPoses; p++) if (poses[p].a[i] >= 0) poses[p].a[i] = 180 - poses[p].a[i];
        gravaAct(i); gravaPoses();
      }
      return "ok inv " + String(n) + " " + String(v) + "\n";
    }
    return "erro inv\n";
  }
  if (l.startsWith("nome ")) {
    String q = l.substring(5); q.trim(); int sp = q.indexOf(' '); int n = q.substring(0, sp < 0 ? q.length() : sp).toInt();
    if (n >= 1 && n <= nAct) { limpa(nomes[n-1], sizeof(nomes[0]), sp < 0 ? String("") : q.substring(sp + 1)); gravaAct(n - 1); return "ok nome " + String(n) + "\n"; }
    return "erro nome\n";
  }
  if (l.startsWith("defcasa ")) {
    int n, a;
    int c = sscanf(l.c_str(), "defcasa %d %d", &n, &a);
    if (c >= 1 && n >= 1 && n <= nAct) { n--; if (c < 2) a = alvo[n]; casaAng[n] = constrain(a, limMin[n], limMax[n]); gravaAct(n); return "ok defcasa " + String(n + 1) + " " + String(casaAng[n]) + "\n"; }
    return "erro defcasa\n";
  }
  if (l == "casa" || l.startsWith("casa ")) {
    String q = l.substring(4); q.trim();
    if (q == "" || q == "todos") for (int i = 0; i < nAct; i++) manda(i, casaAng[i]);
    else { int n = q.toInt(); if (n >= 1 && n <= nAct) manda(n - 1, casaAng[n-1]); }
    return "ok casa\n";
  }
  if (l.startsWith("pose ")) {
    String q = l.substring(5);
    if (q.startsWith("save") || q.startsWith("add ")) {
      if (nPoses >= MAX_POSES) return "erro cheio\n";
      bool add = q.startsWith("add ");
      Pose& p = poses[nPoses]; p.id = nextPose;
      for (int i = 0; i < MAX_ACT; i++) p.a[i] = -1;
      String nm;
      if (add) {                                              // pose add NAME|a1,a2,...  (-1 = leave that actuator alone)
        String a = q.substring(4); int bar = a.indexOf('|'); nm = bar < 0 ? a : a.substring(0, bar);
        if (bar >= 0) { String v = a.substring(bar + 1); int pos = 0, i = 0;
          while (pos <= (int)v.length() && i < nAct) { int c = v.indexOf(',', pos); if (c < 0) c = v.length(); int x = v.substring(pos, c).toInt(); p.a[i++] = x < 0 ? -1 : constrain(x, 0, 180); pos = c + 1; } }
      } else {
        bool any = false; for (int i = 0; i < nAct; i++) any |= ligado[i];
        if (!any) return "erro nenhum servo ativo\n";
        nm = q.substring(4); for (int i = 0; i < nAct; i++) p.a[i] = ligado[i] ? alvo[i] : -1;
      }
      nm.trim(); limpa(p.name, sizeof(p.name), nm);
      if (!p.name[0]) snprintf(p.name, sizeof(p.name), "Pose %u", p.id);
      nextPose++; nPoses++; gravaPoses(); return "ok pose " + String(p.id) + "\n";
    }
    if (q.startsWith("go ")) {
      Pose* p = acharPose(q.substring(3).toInt());
      if (!p) return "erro pose\n";
      seqStop(); for (int i = 0; i < nAct; i++) if (p->a[i] >= 0) manda(i, p->a[i], true);
      return "ok pose go\n";
    }
    if (q.startsWith("del ")) {
      int id = q.substring(4).toInt(), j = 0;
      for (int i = 0; i < nPoses; i++) if (poses[i].id != id) poses[j++] = poses[i];
      if (j == nPoses) return "erro pose\n";
      nPoses = j;
      for (int s = 0; s < nSeqs; s++) { int m = 0; for (int t = 0; t < seqs[s].n; t++) if (seqs[s].st[t].pid != id) seqs[s].st[m++] = seqs[s].st[t]; seqs[s].n = m; }
      seqStop(); gravaPoses(); gravaSeqs(); return "ok pose del\n";
    }
    return "erro pose\n";
  }
  if (l.startsWith("seq ")) {
    String q = l.substring(4);
    if (q.startsWith("save ")) {
      String a = q.substring(5);
      int p1 = a.indexOf('|'), p2 = a.indexOf('|', p1 + 1), p3 = a.indexOf('|', p2 + 1);
      if (p1 < 0 || p2 < 0 || p3 < 0) return "erro seq\n";
      int id = a.substring(0, p1).toInt();
      Seq* s = id ? acharSeq(id) : nullptr;
      if (!s) { if (nSeqs >= MAX_SEQS) return "erro cheio\n"; s = &seqs[nSeqs++]; s->id = nextSeq++; }
      s->loop = a.substring(p1 + 1, p2).toInt() ? 1 : 0;
      String nm = a.substring(p2 + 1, p3); nm.trim(); limpa(s->name, sizeof(s->name), nm);
      if (!s->name[0]) snprintf(s->name, sizeof(s->name), "Seq %u", s->id);
      s->n = 0; String st = a.substring(p3 + 1); int pos = 0;
      while (pos < (int)st.length() && s->n < MAX_STEPS) {
        int c = st.indexOf(',', pos); if (c < 0) c = st.length();
        String it = st.substring(pos, c); int d = it.indexOf(':');
        if (d > 0) { s->st[s->n].pid = it.substring(0, d).toInt(); s->st[s->n].ms = constrain(it.substring(d + 1).toInt(), 0, 60000); s->n++; }
        pos = c + 1;
      }
      gravaSeqs(); return "ok seq " + String(s->id) + "\n";
    }
    if (q.startsWith("play ")) {
      Seq* s = acharSeq(q.substring(5).toInt());
      if (!s || s->n == 0) return "erro seq\n";
      seqRun = s->id; seqComeca(*s, 0); return "ok seq play\n";
    }
    if (q == "stop") { seqStop(); return "ok seq stop\n"; }
    if (q.startsWith("del ")) {
      int id = q.substring(4).toInt(), j = 0;
      for (int i = 0; i < nSeqs; i++) if (seqs[i].id != id) seqs[j++] = seqs[i];
      nSeqs = j; if (seqRun == id) seqStop(); gravaSeqs(); return "ok seq del\n";
    }
    return "erro seq\n";
  }
  if (l.startsWith("ir ")) {
    int n, a, ms = -1;
    int got = sscanf(l.c_str(), "ir %d %d %d", &n, &a, &ms);
    if (got >= 2 && n >= 1 && n <= nAct) { mandaVel(n - 1, a, got == 3 ? max(0, ms) : -1); return "ok ir " + String(n) + " " + String(a) + "\n"; }
    return "erro ir\n";
  }
  int sp = l.indexOf(' '); if (sp < 0) return "";
  String q = l.substring(0, sp); int a = l.substring(sp + 1).toInt();
  if (q == "todos") for (int i = 0; i < nAct; i++) manda(i, a);
  else { int n = q.toInt(); if (n >= 1 && n <= nAct) manda(n - 1, a); }
  return "ok " + q + " " + String(a) + "\n";
}

// ---------------------------------------------------------------- setup / loop
void carrega() {
  VEL = pref.getInt("vel", DEFAULT_SPEED_MS);
  AUTOSOLTA = pref.getInt("autosolta", 2000);
  int na = pref.getUChar("na", 255);
  bool primeira = (na == 255);                      // never configured: factory defaults (the 4-DOF arm)
  nAct = primeira ? DEFAULT_COUNT : min(na, MAX_ACT);
  for (int i = 0; i < nAct; i++) {
    pino[i] = pref.getInt(k("pn", i).c_str(), primeira ? DEFAULT_PINS[i] : -1);
    if (!pinoSeguro(pino[i])) pino[i] = DEFAULT_PINS[i % DEFAULT_COUNT];
    limMin[i] = pref.getInt(k("mn", i).c_str(), 0); limMax[i] = pref.getInt(k("mx", i).c_str(), 180);
    if (limMin[i] >= limMax[i]) { limMin[i] = 0; limMax[i] = 180; }
    inv[i] = pref.getBool(k("iv", i).c_str(), false);
    casaAng[i] = constrain(pref.getInt(k("hm", i).c_str(), 90), limMin[i], limMax[i]);
    String n = pref.getString(k("nm", i).c_str(), primeira && i < DEFAULT_COUNT ? DEFAULT_NAMES[i] : ""); limpa(nomes[i], sizeof(nomes[0]), n);
    alvo[i] = angulo[i] = constrain(90, limMin[i], limMax[i]); fa[i] = alvo[i]; ligado[i] = false; vj[i] = 0;
  }
  size_t b = pref.getBytesLength("poses");
  if (b > 0 && b % sizeof(Pose) == 0 && b / sizeof(Pose) <= MAX_POSES) { nPoses = b / sizeof(Pose); pref.getBytes("poses", poses, b); }
  b = pref.getBytesLength("seqs");
  if (b > 0 && b % sizeof(Seq) == 0 && b / sizeof(Seq) <= MAX_SEQS) { nSeqs = b / sizeof(Seq); pref.getBytes("seqs", seqs, b); }
  nextPose = pref.getUShort("npid", 1); nextSeq = pref.getUShort("nsid", 1);
  for (int i = 0; i < nPoses; i++) if (poses[i].id >= nextPose) nextPose = poses[i].id + 1;
  for (int i = 0; i < nSeqs; i++) if (seqs[i].id >= nextSeq) nextSeq = seqs[i].id + 1;
}

#include "ble_link.h"

void setup() {
  Serial.begin(115200);
  pref.begin("braco", false);                       // namespace kept from the first firmware so saved limits survive the update
  carrega();
  calPadrao();                                      // v2.5: the author's calibration + coupled table, once
  acopCarrega();
  calCarrega();                                     // the calibration page's stops (if any) bound every limit
  for (int i = 0; i < nAct; i++) { bool fora = limMin[i] < calLo(i) || limMax[i] > calHi(i); calAplica(i); casaAng[i] = constrain(casaAng[i], limMin[i], limMax[i]); alvo[i] = angulo[i] = fa[i] = constrain(alvo[i], limMin[i], limMax[i]); if (fora) gravaAct(i); }
  if (iCot >= 0) pedCot = alvo[iCot];
  ESP32PWM::allocateTimer(0); ESP32PWM::allocateTimer(1); ESP32PWM::allocateTimer(2); ESP32PWM::allocateTimer(3);
  for (int i = 0; i < nAct; i++) anexa(i);          // no signal = released
  LittleFS.begin(true);
  WiFi.mode(WIFI_AP); WiFi.softAP(WIFI_SSID, WIFI_PASS); srv.begin();
#if ENABLE_OTA
  ArduinoOTA.setHostname(OTA_HOSTNAME);
  if (strlen(OTA_PASSWORD)) ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.begin();
#endif
  stateMux = xSemaphoreCreateRecursiveMutex();
  rotas(); web.begin();
#if ENABLE_HTTPS
  startHttps();
#endif
  bleStart();
  Serial.println(APP_NAME " v" FW_VERSION " ready: servos released (no signal) until the first command");
}

String linhaSerie, linhaTcp;
// non-blocking line reader: returns true when a full line is available in `out`
bool leLinha(Stream& s, String& buf, String& out) {
  while (s.available()) {
    char c = s.read();
    if (c == '\n' || c == '\r') { if (buf.length()) { out = buf; buf = ""; return true; } continue; }
    if (buf.length() < 400) buf += c;
  }
  return false;
}

void loopBody() {
#if ENABLE_OTA
  ArduinoOTA.handle();
#endif
  web.handleClient();
  unsigned long now = millis();
  joyTick();
  acopAlvo();                                       // (a) every tick: the elbow's target follows the shoulder's current angle
  if (VEL > 0 && now - tUlt >= (unsigned long)VEL) {
    unsigned long n = (now - tUlt) / VEL;           // catch up if the loop was held up by a slow HTTP client
    if (n > 6) { n = 6; tUlt = now; } else tUlt += n * VEL;
    for (; n > 0; n--)
      for (int i = 0; i < nAct; i++) if (velA[i] < 0 && ligado[i] && angulo[i] != alvo[i]) avanca(i);
  } else if (VEL == 0) tUlt = now;
  for (int i = 0; i < nAct; i++) {                  // moves with their own speed (preset points)
    if (velA[i] < 0) continue;
    if (!ligado[i] || angulo[i] == alvo[i]) { velA[i] = -1; continue; }
    unsigned long n = (now - tA[i]) / (unsigned long)max(1, velA[i]);
    if (n == 0) continue;
    if (n > 8) { n = 8; tA[i] = now; } else tA[i] += n * velA[i];
    for (; n > 0 && angulo[i] != alvo[i]; n--) avanca(i);
  }
  if (AUTOSOLTA > 0 && !seqRun)                     // 2.5.1: release a servo that has been still for AUTOSOLTA ms
    for (int i = 0; i < nAct; i++)
      if (ligado[i] && angulo[i] == alvo[i] && vj[i] == 0 && now - tMov[i] > (unsigned long)AUTOSOLTA) solta(i);
  seqTick();
  bleTick();
  if (!cli || !cli.connected()) { WiFiClient n = srv.available(); if (n) { cli = n; cli.setNoDelay(true); linhaTcp = ""; } }
  String l;
  if (cli && cli.connected() && leLinha(cli, linhaTcp, l)) cli.print(trata(l));
  if (leLinha(Serial, linhaSerie, l)) Serial.print(trata(l));
}

void loop() {
  { Lock l; loopBody(); }
  if (httpsOn) vTaskDelay(1);                       // a mutex has no fairness: give the https task a chance to take it
}
