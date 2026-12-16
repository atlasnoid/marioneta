// Marioneta 2.6 — Bluetooth Low Energy link (NimBLE-Arduino). Included by main.cpp after trata()/jsonEstado()/infoJson().
//
// Why: the phone can drive the arm from an https page (Chrome Web Bluetooth) WITHOUT leaving its own Wi-Fi network.
// Wi-Fi AP + http stay as they were; this is one more way in, using the same command language as serial / TCP / HTTP.
//
// GATT (all UUIDs are in config.h):  service BLE_SVC_UUID
//   RX  (write / write-without-response)  phone -> arm.  Text lines  "<id>|<command>\n"  (UTF-8; a line may come in several writes).
//        <command> is anything trata() understands (same as /c?q=…) or one of
//          @state            full state JSON (same as /api/state)           @info    /info JSON
//          @ui               robot extras JSON (/ui)                         @foto    the robot photo data URL (/foto), streamed
//          @put ui|foto <offset> <total> <data>   upload in pieces (offset = bytes already sent). total 0 = delete. Replies "ok".
//   TX  (notify)  arm -> phone.  Every notification is  1 flag byte + payload;  flag 'M' = more follows, 'E' = last piece of this
//        message. Reassembled message is UTF-8 text, one of:
//          "<id>|<reply>"    answer to the line with that id (trata() text, or JSON/text of the @ commands)
//          "~s|<json>"       full state, pushed on subscribe, after commands that change more than angles, and every 2 s
//          "~m|<n>"          the negotiated ATT MTU (the app writes lines up to n-3 bytes without response, longer ones with response)
//          "~l|<json>"       live frame ~5 Hz when something moved (and a heartbeat every 1 s): {"s":[[a,t,on],…],"q":[run,step],"r":[lo,hi]}
//   Everything that touches the robot runs inside loop() under the same recursive mutex as the other transports (bleTick() is
//   called from loopBody()); the NimBLE host task only moves bytes between its callbacks and two queues.
#pragma once
#if ENABLE_BLE
#include <NimBLEDevice.h>
#include <deque>
#include <string>

static NimBLEServer* bleSrv = nullptr;
static NimBLECharacteristic* bleTx = nullptr;
static volatile bool bleConn = false, bleSub = false, bleDisc = false, bleNew = false, bleMtuNew = false;
static volatile uint16_t bleMtu = 23;
static SemaphoreHandle_t bleQLock = nullptr;
static std::deque<std::string> bleIn;                 // complete lines from the phone (filled by the host task, emptied by loop())
static std::string bleBuf;                            // partial line (host task only)
struct BleOut { std::string head; const char* file; size_t fsz; size_t pos; };   // head + (optional) the contents of a LittleFS file
static std::deque<BleOut> bleOut;                     // loop() only
static File bleFile;
static bool bleJoy = false, bleFullDirty = false;
static unsigned long bleLastFull = 0, bleLastLive = 0, bleLastSent = 0;
static String bleLiveSig;
static File blePutF; static size_t blePutGot = 0, blePutTot = 0; static char blePutWhat = 0;

class BleServerCb : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, NimBLEConnInfo& ci) override {
    bleMtu = 23; bleConn = true; bleNew = true;
    s->updateConnParams(ci.getConnHandle(), 6, 12, 0, 300);     // 7.5–15 ms: low latency for the joystick
  }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override { bleConn = false; bleSub = false; bleDisc = true; }   // advertising restarts by itself
  void onMTUChange(uint16_t mtu, NimBLEConnInfo&) override { bleMtu = mtu; bleMtuNew = true; }
};
class BleCharCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    NimBLEAttValue v = c->getValue(); const uint8_t* p = v.data(); size_t n = v.size();
    for (size_t i = 0; i < n; i++) {
      char ch = (char)p[i];
      if (ch == '\n' || ch == '\r') {
        if (!bleBuf.empty()) {
          xSemaphoreTake(bleQLock, portMAX_DELAY); if (bleIn.size() < 48) bleIn.push_back(bleBuf); xSemaphoreGive(bleQLock);
          bleBuf.clear();
        }
      } else if (bleBuf.size() < 1100) bleBuf += ch; else bleBuf.clear();     // absurd line: drop it
    }
  }
  void onSubscribe(NimBLECharacteristic*, NimBLEConnInfo&, uint16_t sub) override { bleSub = (sub & 1) != 0; if (bleSub) bleNew = true; }
};
static BleServerCb bleSrvCb; static BleCharCb bleChCb;

static void bleQueue(const std::string& head, const char* file = nullptr, size_t fsz = 0) { bleOut.push_back({head, file, fsz, 0}); }
static void blePutAbort() { if (blePutF) blePutF.close(); LittleFS.remove("/put.tmp"); blePutGot = blePutTot = 0; blePutWhat = 0; }

// "light" commands change only angles / on-off, which the live frames already carry; everything else asks for a full state
static bool bleLeve(const String& c) {
  return c.length() == 0 || isdigit((unsigned char)c[0]) || c.startsWith("joy") || c.startsWith("ir ") || c.startsWith("todos") || c.startsWith("casa") ||
         c.startsWith("solta") || c.startsWith("pose go") || c.startsWith("seq play") || c.startsWith("seq stop") || c.startsWith("acop pausa") || c == "?";
}
static String blePut(const String& rest) {            // "<ui|foto> <offset> <total> <data>"
  int a = rest.indexOf(' '), b = rest.indexOf(' ', a + 1), c = rest.indexOf(' ', b + 1);
  if (a < 0 || b < 0 || c < 0) return "erro put\n";
  String what = rest.substring(0, a); size_t off = rest.substring(a + 1, b).toInt(), tot = rest.substring(b + 1, c).toInt();
  const char* path = what == "ui" ? "/ui.json" : what == "foto" ? "/foto.txt" : nullptr;
  if (!path) return "erro put\n";
  if (tot > (what == "ui" ? (size_t)MAX_UI_BYTES : (size_t)MAX_PHOTO_BYTES)) { blePutAbort(); return "erro 413\n"; }
  if (tot == 0) { blePutAbort(); LittleFS.remove(path); return "ok\n"; }
  if (off == 0) { blePutAbort(); blePutF = LittleFS.open("/put.tmp", "w"); if (!blePutF) return "erro fs\n"; blePutTot = tot; blePutWhat = what[0]; }
  else if (!blePutF || off != blePutGot || tot != blePutTot || blePutWhat != what[0]) { blePutAbort(); return "erro seq\n"; }
  size_t n = rest.length() - (c + 1);
  if (blePutGot + n > blePutTot || blePutF.write((const uint8_t*)rest.c_str() + c + 1, n) != n) { blePutAbort(); return "erro put\n"; }
  blePutGot += n;
  if (blePutGot == blePutTot) { blePutF.close(); LittleFS.remove(path); bool ok = LittleFS.rename("/put.tmp", path); blePutGot = blePutTot = 0; blePutWhat = 0; return ok ? "ok\n" : "erro fs\n"; }
  return "ok\n";
}
static void bleLine(const std::string& line) {
  size_t bar = line.find('|'); if (bar == std::string::npos) return;
  std::string id = line.substr(0, bar); String c(line.c_str() + bar + 1); String out;
  if (c.endsWith("\r")) c.remove(c.length() - 1);
  if (c == "@state") jsonEstado(out);
  else if (c == "@info") out = infoJson();
  else if (c == "@ui") { out = leFicheiro("/ui.json"); if (!out.length()) out = "{}"; }
  else if (c == "@foto") {
    File f = LittleFS.open("/foto.txt", "r"); size_t n = f ? f.size() : 0; if (f) f.close();
    bleQueue(id + "|", n ? "/foto.txt" : nullptr, n); return;
  }
  else if (c.startsWith("@put ")) out = blePut(c.substring(5));
  else {
    if (c.startsWith("joy ")) bleJoy = true;
    out = trata(c);
    if (!bleLeve(c)) bleFullDirty = true;
  }
  bleQueue(id + "|" + out.c_str());
}
static void bleDrain() {
  if (!bleSub) { bleOut.clear(); if (bleFile) bleFile.close(); return; }
  size_t cap = (bleMtu > 23 ? (size_t)bleMtu : 23) - 3 - 1; if (cap > 240) cap = 240;
  for (int sent = 0; !bleOut.empty() && sent < 10; sent++) {
    BleOut& m = bleOut.front(); size_t total = m.head.size() + m.fsz, n = min(cap, total - m.pos);
    std::string pk(1, 'M');
    if (m.pos < m.head.size()) pk.append(m.head, m.pos, min(n, m.head.size() - m.pos));
    size_t want = n - (pk.size() - 1);
    if (want > 0) {
      if (!bleFile) { bleFile = LittleFS.open(m.file, "r"); if (!bleFile) { m.fsz = 0; total = m.head.size(); n = 0; want = 0; } else if (m.pos > m.head.size()) bleFile.seek(m.pos - m.head.size()); }
      char buf[240]; size_t r = want ? bleFile.read((uint8_t*)buf, want) : 0; pk.append(buf, r);
      if (r < want) { m.fsz = m.pos + (pk.size() - 1) - m.head.size(); total = m.pos + (pk.size() - 1); }   // file got shorter: end here
    }
    size_t got = pk.size() - 1; bool last = m.pos + got >= total;
    pk[0] = last ? 'E' : 'M';
    if (!bleTx->notify((const uint8_t*)pk.data(), pk.size())) return;           // stack buffers full: try again next tick
    m.pos += got; bleLastSent = millis();
    if (last) { if (bleFile) bleFile.close(); bleOut.pop_front(); }
  }
}
static void bleLive(String& j) {
  j = "{\"s\":[";
  for (int i = 0; i < nAct; i++) { if (i) j += ","; j += "[" + String(angulo[i]) + "," + String(alvo[i]) + "," + (ligado[i] ? "1" : "0") + "]"; }
  int lo = 0, hi = 180; if (iCot >= 0) { lo = limMin[iCot]; hi = limMax[iCot]; if (acopAtivo()) cotRange(angulo[iOmb], lo, hi); }
  j += "],\"q\":[" + String(seqRun) + "," + String(seqStep) + "],\"r\":[" + String(lo) + "," + String(hi) + "]}";
}
void bleTick() {
  if (!bleQLock) return;
  unsigned long now = millis();
  if (bleDisc) {                                       // phone gone: forget its queues; stop what it was steering
    bleDisc = false; bleOut.clear(); if (bleFile) bleFile.close(); blePutAbort(); bleLiveSig = "";
    xSemaphoreTake(bleQLock, portMAX_DELAY); bleIn.clear(); xSemaphoreGive(bleQLock); bleBuf.clear();
    if (bleJoy) { joyZero(); bleJoy = false; }
  }
  if (!bleConn) return;
  for (int n = 0; n < 6 && bleOut.size() < 40; n++) {
    std::string line; xSemaphoreTake(bleQLock, portMAX_DELAY);
    bool any = !bleIn.empty(); if (any) { line = bleIn.front(); bleIn.pop_front(); }
    xSemaphoreGive(bleQLock); if (!any) break;
    bleLine(line);
  }
  if (bleSub && bleMtuNew) { bleMtuNew = false; bleQueue(std::string("~m|") + String((int)bleMtu).c_str()); }   // the app sizes its writes with it
  if (bleSub && bleOut.size() < 12) {
    if (bleNew) bleQueue(std::string("~m|") + String((int)bleMtu).c_str());
    if (bleNew || (bleFullDirty && now - bleLastFull >= 250) || now - bleLastFull >= 2000) {
      String j; jsonEstado(j); bleQueue(std::string("~s|") + j.c_str());
      bleNew = bleFullDirty = false; bleLastFull = bleLastLive = bleLastSent = now; bleLiveSig = "";
    } else if (now - bleLastLive >= 200) {
      String j; bleLive(j); bleLastLive = now;
      if (j != bleLiveSig || now - bleLastSent >= 1000) { bleLiveSig = j; bleQueue(std::string("~l|") + j.c_str()); }
    }
  }
  bleDrain();
}
void bleStart() {
  if (ESP.getFreeHeap() < BLE_MIN_HEAP) { Serial.println("ble: not enough free heap, Bluetooth off"); return; }
  bleQLock = xSemaphoreCreateMutex();
  NimBLEDevice::init(BLE_NAME); NimBLEDevice::setMTU(247); NimBLEDevice::setPower(9);
  bleSrv = NimBLEDevice::createServer(); bleSrv->setCallbacks(&bleSrvCb);
  NimBLEService* svc = bleSrv->createService(BLE_SVC_UUID);
  NimBLECharacteristic* rx = svc->createCharacteristic(BLE_RX_UUID, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  rx->setCallbacks(&bleChCb);
  bleTx = svc->createCharacteristic(BLE_TX_UUID, NIMBLE_PROPERTY::NOTIFY); bleTx->setCallbacks(&bleChCb);
  bleSrv->start();
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->setName(BLE_NAME); adv->addServiceUUID(BLE_SVC_UUID); adv->enableScanResponse(true);
  bleOn = adv->start();
  Serial.println(bleOn ? "ble: advertising as «" BLE_NAME "»" : "ble: advertising did not start");
}
#else
void bleTick() {}
void bleStart() {}
#endif
