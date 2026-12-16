<p><img src="docs/brand/atlas-icon.svg" width="56" alt="Atlas Noid mark"></p>

# Marioneta
**by Atlas Noid** · [@atlasnoid](https://www.instagram.com/atlasnoid/)

**One phone-friendly app and one ESP32 firmware to run any hobby-servo robot — robot arms, puppets, pan/tilt heads — described by a shareable profile instead of code. Tilt your phone to steer the arm.**

> *Marioneta* is a provisional name. The project started as the controller for a 4-servo MeArm-style arm and was generalised on 15 Dec 2026. The look is the [Atlas Noid identity](docs/BRAND.md).

Join the robot's own Wi-Fi, open one page, and drive it: **tilt the phone** (gyroscope) to move the shoulder and the base, a stick for the elbow, two spring buttons for the gripper; a dial per servo with a safe range you set by eye; poses and sequences; a photo of *your* robot with numbered points you tap to pick a servo. No internet, no app store, no libraries to install on the phone — the whole UI (~106 KB gzip) lives inside the firmware.

<p align="center">
  <img src="docs/screenshots/mobile-comando-inclinacao.png" width="230" alt="Phone: tilt control, level bubble, left stick for the elbow, Open / Close spring buttons">
  &nbsp;
  <img src="docs/screenshots/mobile-mover.png" width="230" alt="Phone: robot photo with numbered points, one servo dial with its allowed range">
  &nbsp;
  <img src="docs/screenshots/mobile-configurar.png" width="230" alt="Phone: Configure, the robot photo with the actuators marked">
</p>
<p align="center"><img src="docs/screenshots/mobile-comando-inclinacao-horizontal.png" width="520" alt="Phone held sideways: stick, level bubble and gripper buttons"></p>
<p align="center"><img src="docs/screenshots/desktop-mover.png" width="820" alt="Desktop: four servos side by side"></p>

*(Português: [mais abaixo](#português).)*

## The idea

A robot is a **profile** (`profiles/*.json`): how many actuators, which GPIO each one uses, limits, home, direction, a photo with the actuators marked, how the remote control maps to them, saved poses and sequences. The app draws itself from the profile; the firmware reads its pins from the profile at run time — **no recompiling to change a pin**. Export your robot's profile, send it to a friend, import it on their ESP32. Add yours to [`profiles/`](profiles) with a pull request.

Today the actuator type is the hobby **servo**; the profile format already reserves room for `motor_dc`, `digital` and `pwm` ([docs/PROFILE.md](docs/PROFILE.md)).

## Controllers

The Control tab is driven by a **controller**: a small JS module with a common interface (inputs → joint targets), chosen in the profile (`comando.controlador`, available ones in `controladores`). See [`ui/controllers.js`](ui/controllers.js).

| Controller | Status | What it does |
|---|---|---|
| `inclinacao` (phone tilt) | **done, the default of the 4-DOF arm; needs https on a real phone — see [Tilt and HTTPS](#tilt-and-https)** | tilt the phone forward/back → shoulder, sideways → base (speed mode, dead zone, gain, zero); left stick → elbow (free axis configurable); right side → two spring buttons for the gripper |
| `juntas` (joints) | **done** | every stick axis / hold button moves one joint (speed or position mode, gain), with **layers** to cover more joints than axes (switch on the pad or with LB/RB) |
| `ik` (Cartesian) | **done for the 4-DOF arm, needs per-robot calibration** | the stick moves the *tip* (reach, height) and the angles are computed analytically (`ui/ik.js`, unit-tested, runs in the mock). Needs `cadeias` with the segment lengths and `calibracao` in the profile; a 6-DOF robot would need numeric IK (FABRIK/DLS) |
| `diferencial`, `mecanum` | planned | one stick → two (or four) motors; needs the `motor_dc` actuator type (F2) |
| `passada` (gait) | planned | stick = direction and speed, the controller computes the leg joints |
| `lider` (leader–follower) | planned | a second arm / potentiometers / feedback servos you move by hand, the robot copies (how LeRobot records data) |
| `linha-do-tempo` / teach mode | planned | timeline with interpolation, record while you move it |
| vision | planned | tap an object in the camera image and the arm goes there |

More joints than one ESP32 can drive? The actuator `canal` is already generic (`gpio:13` today); `pca:0x40/3` (PCA9685, 16 servos per board) and serial-bus servos with position/load feedback (STS3215 / SCS, as in SO-101) are reserved in the profile format but **not implemented** in the firmware yet. The Move screen already scales to 8+ joints (mini dials in the picker, photo with points).

## Bluetooth (2.6) — drive it from Chrome on Android without leaving your Wi-Fi

The firmware also advertises a BLE service named **Braco**. Open the app on its public https page (**https://atlasnoid.github.io/marioneta/**, installable, works offline after the first visit), tap **«Ligar ao braço (Bluetooth)»**, pick *Braco* in Chrome's list. The same command language, the same screens; the phone stays on its own Wi-Fi/mobile data. Because that page is https, **tilt control works** over Bluetooth.

| | |
|---|---|
| Name / service | `Braco` · `b1a3c0de-0001-4a7e-9a1f-5a7e4d41524f` |
| RX (write, write-no-response) | `b1a3c0de-0002-4a7e-9a1f-5a7e4d41524f` — lines `<id>\|<command>\n` |
| TX (notify) | `b1a3c0de-0003-4a7e-9a1f-5a7e4d41524f` — `M`/`E` + payload; replies, `~s` state, `~l` live, `~m` MTU |
| Protocol | the header of [`src/ble_link.h`](src/ble_link.h) |

Needs **Chrome on Android** (or desktop Chrome/Edge); iOS has no Web Bluetooth. On Android turn Bluetooth and Location on and allow «Nearby devices» if asked. **Flash note:** the Bluetooth build (`pio run -e braco -t upload`, USB) has one big app slot and **no OTA**; saved calibration and photo are kept (same NVS/LittleFS offsets, see [`partitions_ble.csv`](partitions_ble.csv)). `pio run -e braco_ota` is the previous build (https + Wi-Fi OTA, no Bluetooth). Anyone within ~10 m can connect (no pairing), like the open Wi-Fi password. The hosted app is built by `tools/build_pages.py` and published by `.github/workflows/pages.yml`; `?via=ble` forces Bluetooth on any page.

## Tilt and HTTPS

**The controller.** *Control → Tilt* is the default for the 4-DOF arm. Hold the phone the way you like (say at 30° from flat) and press **Zero**: that is the neutral. Tilting the phone **forward / back** raises / lowers the shoulder (arm reaches out / pulls back), tilting it **sideways** turns the base. It is a *speed* control (the further you tilt, the faster, integrated and limited by the firmware, so the profile's limits and reversed directions are respected). The **left stick** moves the elbow (its other axis is free: map it to anything), and the **right side** has two **spring buttons** for the gripper (Open / Close: they move while held and stop exactly where you let go). A small **level bubble** shows the tilt, the dead zone (dashed ring) and what each axis drives.

Settings live in the robot profile (`comando.inclinacao`, see [docs/PROFILE.md](docs/PROFILE.md)) and in *Control → ⚙ Mapping*: dead zone (±1–15°, default 4°), tilt for full speed (10–50°, default 25°), reverse forward/back, reverse sideways, which actuator each input drives and its gain.

**Safety rules** (all in `ui/tilt.js`, checked by `tests/tilt_test.py`):
- nothing moves until you press **Zero**, every time the screen opens; rotating the phone to landscape asks for a new zero (the frame changed);
- **phone lying flat** (within 8° of horizontal) = *rest*: tilt-driven motion stops, and it cannot restart until the phone is back inside the dead zone around your neutral, so lifting the phone never sweeps the arm. (The stick and the buttons stay live: they need a finger on them.) Zero refuses to be set closer than 15° to flat;
- no sensor data for 0.5 s, screen locked, app in the background, **link down** → everything stops and waits for the neutral; the firmware's own 500 ms dead-man stops the arm even if the phone dies mid-motion;
- gravity is computed from the orientation as a vector (no gimbal lock when the phone is held upright) and rotated by the screen angle, so landscape works.

**Why it needs HTTPS.** `DeviceOrientation` (and the Gamepad API) are *secure-context* features: Chrome on Android and Safari on iOS only deliver them to `https://` pages (or `localhost`), and `http://192.168.4.1` is neither. iOS also asks for permission once per session (a tap on **Enable tilt**). So plain HTTP cannot do tilt, whatever the app does.

**Options looked at**

| Option | Verdict |
|---|---|
| **The ESP32 also serves `https://192.168.4.1/`** with an embedded self-signed certificate (EC P-256, SAN `192.168.4.1`), same app, same API, same origin | **Chosen.** One URL, nothing to install, works on Android and iOS after accepting the browser warning once per phone. No mixed content, because the page and the robot are the same https origin |
| App hosted on a public https page (GitHub Pages…) that talks to `http://192.168.4.1` | Rejected: browsers block an https page from calling plain http (mixed content, and Private Network Access), and the phone has no internet while on the robot's Wi-Fi |
| Android Chrome flag `chrome://flags/#unsafely-treat-insecure-origin-as-secure` with `http://192.168.4.1` | Documented fallback for Android only (no iOS equivalent) |
| Wrap the app as a native app / PWA from a store | Not simpler; possible later |
| Do nothing | The stick and the buttons always work on plain http; the Tilt screen says why tilt is off and offers the https link |

**Using it.** Join the robot's Wi-Fi, open **https://192.168.4.1/**, accept the warning once (Chrome: *Advanced → Proceed to 192.168.4.1*; Safari: *Show Details → visit this website*), open *Control*, press **Zero**. If you open the http page instead, *Control* shows "Open the secure version (https)". The http page stays available as a fallback for everything else.

**Use http for everything except tilt.** A TLS handshake costs ~1.4 s on the ESP32 (plain http: ~0.02 s), so a request per command over https would feel dead. Open **http://192.168.4.1/** for Move, poses and set-up, and https only for the tilt. When the page *is* opened over https it keeps **one WebSocket** (`wss://192.168.4.1/ws`, frames `<id>|<command>` → `<id>|<reply>`, `@state` reads the state), so there is a single handshake per visit; if the socket cannot open it falls back to fetch.

**How it is built.** `esp_https_server` runs as a second server (task pinned to core 0 with the Wi-Fi stack, so servo timing on core 1 is not disturbed) with the same handlers as the Arduino `WebServer` on :80; one recursive mutex keeps both away from the robot state. At most 2 TLS connections (~40 KB of RAM each); it starts only if ≥ 110 KB of heap is free and otherwise the robot runs http-only. Cost: ~138 KB of flash (the firmware went from 78 % to 89 % of the OTA slot). Build http-only with `-DENABLE_HTTPS=0`.

**Limits.**
- The browser **warning** is unavoidable with a self-signed certificate (a trusted certificate for a private IP does not exist). It appears once per phone and browser.
- The committed certificate (`tools/cert/`, `src/cert.h`) is a **demo certificate shared by every build** and its private key is in this repository. TLS here is the browser's secure-context gate, not confidentiality: anyone on the robot's Wi-Fi can already drive it. Run `sh tools/make_cert.sh` and rebuild to give your robot its own.
- The first TLS handshake takes ~1–2 s (EC); a busy phone page can make servo motion slightly jerkier while it happens.
- **Not tested on a real phone yet.** Verified on the mock server with headless Chrome: the https origin is a secure context, a simulated orientation stream drives the arm, landscape/portrait frames, rest, no-sweep, link drop, iOS-style permission flow. The firmware's https server compiles and is untested on a board. Whether iOS Safari delivers motion events on a page opened after bypassing a certificate warning is the thing to check first on real hardware; if it does not, the answer is the Android flag or a native wrapper.

## Features

- **Per-servo dial** with the angle, the allowed range drawn on 0–180° (forbidden zones hatched), step keys −10/−1/+1/+10 (hold to repeat), drag to move.
- **Move**: a small **⇅ Swap direction** pill under the dial (and in the *Set limits* wizard) reverses that servo on the spot, as *Reverse direction* below. **Calibrate**: *Minimum here* / *Maximum here* with an explicit confirmation, *Reset 0–180*, **reverse direction** (so "+" always means up/open; limits, home and poses are mirrored so nothing moves), **home** per servo, editable names. Limits are enforced **in the firmware** (serial, TCP and the app all obey them).
- **Phone tilt** as the main remote control of the arm (see [Tilt and HTTPS](#tilt-and-https)): level bubble, dead zone, gain, zero, rest when flat, stops when the link drops.
- **Control tab** (remote control, portrait and landscape, with **layers** for robots with many joints): two sticks and two **spring buttons** — motion lasts exactly as long as you hold; release stops *exactly where the servo is* (a big object stops the gripper where it grips). A **mapping editor** says which stick axis / button moves which actuator, in *speed* or *position* mode, with a gain. Pose shortcuts, always-visible **Release all**, optional Gamepad API.
- **Safety cut**: continuous motion is a `joy` command integrated *in the firmware*; if the phone stops sending for 500 ms (screen locked, Wi-Fi lost, app closed) everything stops by itself.
- **Configure tab**: add/remove actuators, **pick the pin on a drawing of the board** (boot-strapping, flash, UART and input-only pins are greyed out and refused by the firmware), test with +/−, **upload a photo and tap it to mark each actuator** (on the Move screen, tapping a point selects that servo), **export/import the profile**, **export code**: `robot_config.h` + a minimal Arduino sketch that uses it, to program the robot on your own.
- **Poses** (record the current position of the active servos) and **sequences** (poses + waits, optional loop) that run on the ESP32, so they keep going if the phone sleeps.
- **Release all** on every screen, online/offline indicator, speed, **Atlas Noid look** (dark by default, light in Configure), **English and Portuguese** (follows the browser).
- Servos start **released** (no signal) after every boot, so nothing jumps when the board resets.
- Serial (115200) and TCP :23 text commands, OTA updates, a small HTTP API, a hardware-free **mock server** and a headless-Chrome test.

## What you need

| Part | Notes |
|---|---|
| ESP32 dev board | developed on an ESP32-DevKitC V4 (ESP32-WROOM-32) |
| Hobby servos + a mechanism | the reference robot is a 4-DOF MeArm-style arm (the Bot'n Roll ROB05029 kit is a clone) with 4 × MG90S |
| 5 V supply, sized for your servos (**2 A** for four MG90S) | **separate from USB** — servos draw current spikes the USB port cannot give |
| Jumper wires, 470–1000 µF capacitor (recommended) | capacitor across the 5 V rail near the servos |

## Wiring (reference arm)

![wiring](docs/wiring.svg)

| Servo | Joint | ESP32 pin |
|---|---|---|
| 1 | Shoulder (Ombro) | GPIO 13 |
| 2 | Gripper (Garra) | GPIO 25 |
| 3 | Base | GPIO 27 |
| 4 | Elbow (Cotovelo) | GPIO 26 |

Servo **red** → 5 V supply **+**; servo **brown/black** → supply **−**; signal (orange/yellow) → the GPIO. Supply **−** also goes to an ESP32 **GND** pin (common ground). The ESP32 is powered over USB. **Never power the servos from the ESP32's 5 V/USB pin.**
For another robot use any of the safe pins `4 13 14 16 17 18 19 21 22 23 25 26 27 32 33` and pick them in *Configure*. These first-boot defaults live in [`src/config.h`](src/config.h).

## Flash the firmware

You need [PlatformIO](https://platformio.org/install) (CLI or VS Code). The UI is already built into `src/ui_gz.h`.

```bash
pio run -e braco -t upload       # USB
pio device monitor               # optional: serial console, 115200
pio run -e ota -t upload         # later, over Wi-Fi (join the robot's network first)
```

If you edit anything in `ui/`, rebuild with `python3 tools/build_ui.py` (PlatformIO also runs it before every build).

## Use it

1. Power the servo supply, then the ESP32 (USB). The servos are limp — that is normal.
2. Join Wi-Fi **`Braco`**, password **`12345678`** (change both in `config.h`!), open **http://192.168.4.1/** (or **https://192.168.4.1/** for the tilt control: accept the warning once).
3. First time: open ⚙ **Configure**, name the robot, check the actuators and pins (the factory defaults describe the reference arm), upload a photo and tap each actuator on it.
4. **Calibrate** each servo (below), then drive it from **Move** or **Control**.

### Calibrate (once, in this order)

1. **Reverse** — in *Calibrate* on a servo, if "+" does not mean up/open, switch **Reverse direction**.
2. **Range** — move gently (−1/+1) to the lowest safe position, press **Minimum here**, confirm. Do the same at the other end with **Maximum here**. The teal band is what is allowed.
3. **Home** — go to a good rest position, press **Home here**.
4. **Poses / Control** — save poses; in *Control → ⚙ Mapping* choose what each stick moves.

## Safety

- **Never leave a servo buzzing against a mechanical stop.** A servo told to go where the mechanism cannot reach pushes at full torque, overheats and strips its gears. Set the range with small steps and press **Release all** the moment you hear a servo straining.
- Use a separate 5 V supply and a common ground; never power servos from USB.
- First run: choose the **Slow** speed.
- The Wi-Fi password is public by default and there is no other login: change `WIFI_PASS` before using the robot around other people, and keep fingers and cables out of reach.
- A hobby project, not a safety-rated machine.

## Commands (serial 115200, TCP :23, `GET /c?q=…`; join several with `;`)

| Command | What it does |
|---|---|
| `N A` / `todos A` | move actuator N / all to A° (smooth, inside limits) |
| `lim N min max` · `vel MS` | allowed range · ms per degree, 0 = jump (saved) |
| `solta N` / `solta todos` | release (stop the signal); also stops sequences and `joy` |
| `inv N 0\|1` · `nome N text` · `defcasa N [A]` · `casa [N\|todos]` | reverse (mirrors limits/home/poses) · name · set home · go home |
| `act add PIN` · `act pin N PIN` · `act del N` · `act clear` | configure actuators (safe pins only; del/clear release everything) |
| `joy 3:0.4,1:-0.2` · `joy` | continuous speed per actuator as a fraction −1…1; repeat within 500 ms or it stops; `joy` alone stops |
| `pose save NAME` · `pose add NAME\|a1,a2,…` · `pose go ID` · `pose del ID` | poses (max 16; `-1` = leave alone) |
| `seq save ID\|LOOP\|NAME\|PID:MS,…` · `seq play ID` · `seq stop` · `seq del ID` | sequences (max 6 × 12 steps); `ID` 0 = new |
| `acop` · `acop set 10:0-75,30:0-70,…` · `acop padrao` · `acop off` · `acop pausa 1\|0` | coupled limits (MeArm): elbow range per shoulder angle, physical degrees (saved in `calib`/`acop`; `pausa` is not saved) |
| `?` | status (one line per actuator, with its pin) |

**Calibration stops.** If the calibration page (a minimal ESP32Servo sketch) has saved stops in Preferences `calib` (`mn0..mn3`/`mx0..mx3`, pins 13, 26, 27, 25, physical degrees), the firmware reads them at boot and no limit can go past them; `/api/state` shows them as `cmn`/`cmx`. **The board is the source of truth**: the app never sends limits or direction on its own, only when you tap something.

**Coupled limits (2.5, MeArm-type arms).** On a parallelogram arm how far the elbow can go depends on the shoulder. The table `calib`/`acop` (shoulder → elbow min–max, physical degrees; shoulder = pin 13, elbow = pin 26) is interpolated linearly; in every move the elbow is kept inside the range for the shoulder's current angle and is dragged along, in the same tick, when the shoulder moves (the shoulder is never blocked). The first boot of 2.5 writes the reference arm's measured calibration and table once. Edit it in *Move → More* («Medir aqui») or with `acop set`; the maths is in `src/acop.h`.

## HTTP API

| Endpoint | |
|---|---|
| `GET /` | the app (gzip) |
| `GET /api/state` | JSON: `vel`, `seq{run,step}`, `s[]{n,pin,a,t,mn,mx,on,inv,h,cmn,cmx}`, `p[]`, `q[]` (`a` current, `t` target) |
| `GET /c?q=<command>` | run command line(s), returns the text reply |
| `GET /info` | version, chip, max actuators, `safePins`, capabilities, free heap/flash |
| `GET`/`POST /ui` | profile extras (name, photo points, control mapping), JSON ≤ 6 KB |
| `GET`/`POST /foto` | robot photo as a data URL ≤ 70 KB (empty POST deletes it) |

## Try the UI without hardware

```bash
python3 mock/mock_server.py --demo       # http://127.0.0.1:8080 — standard library only
python3 mock/mock_server.py --demo --https 8443   # also https://127.0.0.1:8443 (self-signed; accept once)
pip install playwright && python3 tests/ui_test.py                  # headless-Chrome test (43 checks)
python3 tests/responsive_test.py                                    # no overlap / no scroll at phone sizes (443 checks)
python3 tests/truth_test.py                                         # the app never overwrites the board; calibration stops; spring buttons
python3 tests/tilt_test.py                                          # tilt controller, safety rules, https, brand, contrast AA (48 checks)
node tests/ik_test.js                    # inverse-kinematics unit test
node tests/acop_test.js                  # coupled limits: app maths + «Ponta» under the table
c++ -std=c++17 -o /tmp/acop_test tests/acop_test.cpp && /tmp/acop_test   # coupled limits: the firmware's src/acop.h (add -isysroot …/MacOSX26.5.sdk if the linker rejects the newest SDK)
python3 tests/acop_ui_test.py                                       # coupled limits in the app and the mock (27 checks)
python3 mock/mock_server.py --acop default --calib 13:10-55,26:0-75,27:5-175,25:90-180   # like a 2.5 board after its first boot
python3 mock/mock_server.py --profile profiles/exemplo-8-servos.json   # 8 servos, 3 layers
python3 tests/ui_test.py --shots docs/screenshots --prefix ""       # regenerate the screenshots
python3 tests/tilt_test.py --shots docs/screenshots --prefix ""  # ...and the tilt ones
python3 tools/make_demo_image.py         # redraws the demo "photo" (needs Pillow)
```

The mock imitates the firmware's endpoints and command language (smooth motion, sequences, joy with the 500 ms dead-man, safe-pin rules). It is a separate Python implementation: it can show a UI bug, not a firmware bug.

## Project layout

```
src/main.cpp        firmware (actuators, commands, joy, sequences, HTTP + HTTPS, LittleFS)
src/acop.h          coupled limits (elbow range per shoulder angle), pure C++, unit-tested
src/config.h        first-boot defaults, safe pins, limits of the stores, Wi-Fi
src/ui_gz.h         GENERATED: the gzip-ed UI
src/cert.h          GENERATED: the demo self-signed certificate for https
ui/                 index.html, style.css, app.js (+ controllers.js, tilt.js, ik.js, pad.js, config.js), fonts/ — vanilla, no dependencies
tools/              build_ui.py (inline + gzip), make_cert.sh (https certificate), pio_pre.py, make_demo_image.py
mock/mock_server.py hardware-free simulator
tests/ui_test.py    Playwright test + screenshots;  tests/tilt_test.py  tilt/https/brand/contrast;  tests/ik_test.js  IK unit test (node)
profiles/           robot profiles (botnroll-4dof, exemplo-8-servos) — add yours here
docs/               PROFILE.md, DESIGN.md, BRAND.md, brand/, wiring.svg, screenshots/
```

## Known limitations

- **Coupled limits (2.5)** are tested with the mock and the unit tests, not yet on the board. «Ponta» on the factory arm uses placeholder geometry (zero/sinal): until they are measured, «forward» is the IK's forward, which may not be the arm's.
- **Firmware 2.x compiles (`pio run`) but has not run on hardware yet.** The runtime pin configuration, `joy`, LittleFS storage and `/info` are verified by the mock, not on a board. Expect a first-hardware pass.
- Only servos on GPIO today. `motor_dc` / `digital` / `pwm`, `pca:…` and serial-bus servos are in the profile format as intentions, not implemented.
- The IK controller's geometry assumes a planar 2-link arm with the gripper kept horizontal and simple servo↔angle mapping (`calibracao`); a real MeArm needs its linkage measured. Verified by maths (unit test) and in the mock, not on the arm.
- The real position is not measured (hobby servos have no feedback): the dial shows the angle the firmware *commands*; a loose servo's first move jumps straight to the chosen angle.
- Polling (~2–4 Hz) instead of WebSockets keeps the firmware dependency-free; readouts lag a fraction of a second.
- The ESP32 web server handles one request at a time: many open tabs can make motion slightly jerky.
- Gamepad API and phone tilt: browsers only expose them on secure origins, and `http://192.168.4.1` is not one; use `https://192.168.4.1/` (see [Tilt and HTTPS](#tilt-and-https)). Tested only with a simulated gamepad and a simulated orientation stream, not on a real phone.
- Firmware 2.1's https server compiles (`pio run`) but has not run on a board.
- The photo is stored as a data URL on LittleFS (≤ 70 KB). Changing the number of actuators releases all servos.
- No authentication beyond the Wi-Fi password. Needs a browser with CSS `oklch()`/`color-mix()` (iOS Safari 16.2+, Chrome 111+).

## Contributing

Issues and pull requests are welcome — especially **new robot profiles** in `profiles/` (with a photo and the mapping you like). Keep the UI dependency-free and the firmware compilable with a plain `pio run`.

## Credits and licence

MIT — see [LICENSE](LICENSE). The UI embeds [Unbounded](https://github.com/googlefonts/unbounded), [Geist](https://github.com/vercel/geist-font) and Geist Mono (SIL Open Font License 1.1, [`ui/fonts/OFL-*.txt`](ui/fonts)), subsetted to Latin. The Atlas mark is the channel's own ([`docs/brand/`](docs/brand)). The demo arm picture is an original illustration. Made by Atlas Noid.

---

# Português

**by Atlas Noid** · [@atlasnoid](https://www.instagram.com/atlasnoid/)

**Uma app para o telemóvel e um firmware para a ESP32 que controlam qualquer robô de servos — braços, marionetas, cabeças pan/tilt — descrito por um perfil partilhável em vez de código.**

*Marioneta* é um nome provisório. O projeto começou como controlador de um braço de 4 servos (tipo MeArm) e foi generalizado a 15/12/2026.

Liga-te ao Wi-Fi do próprio robô, abre uma página e controla-o: **inclina o telemóvel** (giroscópio) para mexer o ombro e a base, um joystick para o cotovelo, dois botões de mola para a garra; um mostrador por servo com um intervalo seguro definido à vista, um ecrã de comando com dois joysticks, poses e sequências, e uma **foto do teu robô** com pontos numerados onde tocas para escolher o servo. Sem internet, sem app store: a interface inteira (~64 KB) vai dentro do firmware.

## A ideia

Um robô é um **perfil** (`profiles/*.json`): quantos atuadores, que pino usa cada um, limites, casa, sentido, uma foto com os atuadores marcados, como o comando se liga a eles, poses e sequências. A app desenha-se a partir do perfil e o firmware lê os pinos do perfil **em tempo de execução — não é preciso recompilar para mudar um pino**. Exporta o perfil do teu robô, envia-o a um amigo, importa-o na ESP32 dele. Contribui com o teu em [`profiles/`](profiles).

## Materiais e ligações

ESP32 (testado numa DevKitC V4), servos de hobby (o robô de referência é o braço de 4 servos MG90S do kit Bot'n Roll ROB05029, clone do MeArm), **fonte de 5 V separada da USB** (2 A para quatro MG90S), fios e, de preferência, um condensador de 470–1000 µF nos 5 V.

| Servo | Articulação | Pino |
|---|---|---|
| 1 | Ombro | GPIO 13 |
| 2 | Garra | GPIO 25 |
| 3 | Base | GPIO 27 |
| 4 | Cotovelo | GPIO 26 |

Fio **vermelho** → **+** da fonte; **castanho/preto** → **−**; sinal → o GPIO; o **−** da fonte também vai a um **GND** da ESP32 (massa comum). A ESP32 leva USB. **Nunca alimentes servos pelo pino 5 V/USB da ESP32.** Esquema em [`docs/wiring.svg`](docs/wiring.svg). Para outro robô usa os pinos seguros `4 13 14 16 17 18 19 21 22 23 25 26 27 32 33` e escolhe-os em *Configurar*.

## Gravar

Instala o [PlatformIO](https://platformio.org/install) e corre `pio run -e braco -t upload` (USB); depois, por Wi-Fi: junta-te à rede do robô e corre `pio run -e ota -t upload`. Se mexeres em `ui/`, corre `python3 tools/build_ui.py`.

## Usar

1. Liga a fonte dos servos e depois a ESP32 (USB). Os servos ficam soltos — é normal.
2. Junta-te ao Wi-Fi **`Braco`**, palavra-passe **`12345678`** (muda-as em `config.h`) e abre **http://192.168.4.1/**.
3. Primeira vez: ⚙ **Configurar** — dá nome ao robô, confirma atuadores e pinos, carrega uma foto e toca nela para marcar cada atuador.
4. **Calibra** cada servo e usa **Mover** ou **Comando**.

**Comando por inclinação** (predefinido no braço de 4 servos): segura o telemóvel como te for cómodo e carrega em **Zerar**. Inclinar **para a frente/trás** mexe o ombro (o braço avança/recua), inclinar **para os lados** roda a base. É um comando de velocidade (quanto mais inclinas, mais depressa; os limites e os sentidos invertidos do perfil são respeitados). O **joystick esquerdo** mexe o cotovelo (o outro eixo é livre e configurável) e, à **direita**, dois **botões de mola** abrem e fecham a garra (param onde largares). Uma **bolha de nível** mostra a inclinação. Zona morta, ganho (inclinação para a velocidade máxima), inverter e o atuador de cada eixo configuram-se em ⚙ *Mapeamento* e ficam no perfil (`comando.inclinacao`).

**Segurança da inclinação:** nada mexe até carregares em *Zerar* (de cada vez que abres o ecrã); com o **telemóvel na horizontal** (a menos de 8° de deitado) a inclinação fica em **repouso** e o braço pára, e só volta quando trouxeres o telemóvel à posição neutra (levantá-lo não varre o braço); se a **ligação cair**, o sensor deixar de responder ou o ecrã bloquear, pára tudo e espera pelo neutro (o firmware também pára sozinho aos 500 ms). O joystick e os botões continuam ativos em repouso, porque precisam de um dedo.

**HTTPS (porquê e como):** o giroscópio (DeviceOrientation) e o Gamepad só funcionam em **contexto seguro**: o Chrome/Android e o Safari/iOS só os dão a páginas `https://`, e `http://192.168.4.1` não é seguro. Escolha: **a ESP32 também serve `https://192.168.4.1/`** com um certificado próprio (EC P-256) embutido, a mesma app e a mesma API; aceitas o aviso do navegador uma vez por telemóvel (Chrome: *Avançadas → Continuar*; Safari: *Mostrar detalhes → visitar este site*) e, no iOS, tocas em *Ativar inclinação* para autorizar o movimento. Alternativas rejeitadas: página https pública a falar com `http://192.168.4.1` (o navegador bloqueia: conteúdo misto) e a flag do Chrome `unsafely-treat-insecure-origin-as-secure` (serve só de reserva no Android). Em http o joystick e os botões funcionam sempre e o ecrã explica porque a inclinação está desligada. Custo: ~138 KB de flash e ~40 KB de RAM por ligação TLS (no máximo 2); sem memória livre, o robô arranca só com http. Limites: o aviso do navegador é inevitável; o certificado do repositório é de demonstração (a chave privada é pública): corre `sh tools/make_cert.sh` e recompila para teres o teu; **ainda não foi testado num telemóvel real nem numa placa** (só no simulador com o Chrome sem ecrã e um fluxo de orientação simulado). O primeiro teste em hardware: confirmar que o Safari/iOS entrega o movimento depois de aceitar o aviso.

**Comando (joint a joint)**: dois joysticks e dois **botões de mola** — o movimento dura enquanto seguras e, ao largar, **para exatamente onde está** (para pegar objetos grandes). Se o telemóvel deixar de enviar durante 500 ms, o firmware para tudo sozinho. No ⚙ *Mapeamento* escolhes o atuador de cada eixo/botão, o modo (velocidade ou posição) e o ganho.

**Calibração (uma vez, por esta ordem)**: 1) **Inverter sentido** se o «+» não for subir/abrir; 2) **Mínimo aqui** e **Máximo aqui** com passos pequenos, e confirma; 3) **Casa aqui**; 4) grava poses e mapeia o comando.

## Segurança

- **Nunca deixes um servo a zumbir contra um batente**: faz força máxima, aquece e estraga as engrenagens. Define o intervalo com passos pequenos e carrega em **Soltar tudo** assim que ouvires um servo a fazer esforço.
- Fonte de 5 V separada e massa comum; nada de servos pela USB.
- Na primeira vez usa a velocidade *Lento*.
- A palavra-passe do Wi-Fi é pública por omissão e não há outro login: muda `WIFI_PASS` antes de usares o robô perto de outras pessoas.
- Projeto de hobby, não uma máquina certificada.

## Testar sem hardware

`python3 mock/mock_server.py --demo` e abre http://127.0.0.1:8080. O mock imita a ESP32 (endpoints, comandos, movimento suave, sequências, `joy` com o corte de 500 ms e a regra dos pinos seguros).

## Limitações

**O firmware 2.0 compila mas ainda não correu em hardware** (pinos em tempo de execução, `joy`, LittleFS e `/info` só foram verificados no simulador). Por agora só servos. A posição real não é medida (os servos não têm retorno). O Gamepad API e a inclinação não estão disponíveis em `http://192.168.4.1` (só em origens seguras): usa `https://192.168.4.1/`. A foto fica guardada na ESP32 (≤ 70 KB).

Licença MIT.
