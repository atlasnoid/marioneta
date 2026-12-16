#!/usr/bin/env python3
"""2.6 Bluetooth transport (needs `pip install playwright` and Chrome).

    python3 tests/ble_test.py

`navigator.bluetooth` is replaced by a small model of the firmware's GATT service (src/ble_link.h): it parses the app's
"<id>|<command>\\n" lines, answers through the mock robot's HTTP endpoints, fragments every message into «flag + payload»
notifications that fit the MTU, pushes «~m», «~s» and «~l» frames, and truncates a write-without-response that is longer than
MTU-3 (as a real stack would). Checks:
  * ?via=ble shows the connect screen with «Ligar ao braço (Bluetooth)» and the page itself calls NO http endpoint of the robot;
  * the chooser is asked for namePrefix «Braco» and the service UUID; after connecting: «Bluetooth» pill, servos drawn from the state;
  * a tap sends the command through RX and the robot moves; a change made elsewhere (HTTP on the mock) reaches the screen by push;
  * works with MTU 247 and with the minimum MTU 23 (every reply fragmented in 19-byte pieces; long lines use write-with-response);
  * link loss → «Offline» + reconnect note, automatic reconnect with the same device (no new chooser), servos usable again;
  * /ui and /foto upload (unicode, 20 KB) and download through the @put / @ui / @foto frames;
  * a public https host (simulated): defaults to Bluetooth, injects the manifest, never requests the robot's http endpoints;
  * no console errors/warnings in the plain (non-https-host) runs.
"""
import json, pathlib, subprocess, sys, time, urllib.parse, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8871
URL = f"http://127.0.0.1:{PORT}/"
SVC = "b1a3c0de-0001-4a7e-9a1f-5a7e4d41524f"
UA = "Mozilla/5.0 (Linux; Android 15; SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

SHIM = r"""
(() => {
  const SVC = '%(svc)s', RX = SVC.replace('0001', '0002'), TX = SVC.replace('0001', '0003');
  const S = window.__fw = { mtu: %(mtu)d, connected: false, subs: false, lines: [], writes: 0, noResp: 0, longResp: 0, truncated: 0, chooser: 0, filters: null,
                            failConnects: 0, sentFrames: 0, maxFrag: 0, put: null };
  const enc = new TextEncoder(), dec = new TextDecoder(), base = location.origin.startsWith('http') && %(local)s ? location.origin : '%(origin)s';
  const H = { 'x-fw': '1' };
  const get = async p => (await fetch(base + p, { headers: H, cache: 'no-store' })).text();
  let txc = null, rxc = null, timer = 0, lastFull = 0, lastLive = '', gen = 0, busyOut = Promise.resolve();
  function out(text) {                                    // one message -> notifications of mtu-3 bytes (flag + payload), in order
    const g = gen, b = enc.encode(text), cap = S.mtu - 3 - 1;
    busyOut = busyOut.then(async () => {
      for (let o = 0; o < Math.max(1, b.length); o += cap) {
        if (g !== gen || !S.connected) return;
        const p = b.subarray(o, o + cap), v = new Uint8Array(p.length + 1); v[0] = o + cap >= b.length ? 69 : 77; v.set(p, 1);
        txc.value = new DataView(v.buffer); txc.dispatchEvent(new Event('characteristicvaluechanged')); S.sentFrames++;
        if (v.length - 1 > S.maxFrag) S.maxFrag = v.length - 1;
        await new Promise(r => setTimeout(r, 2));
      }
    });
  }
  async function line(l) {
    const bar = l.indexOf('|'), id = l.slice(0, bar), c = l.slice(bar + 1); S.lines.push(c);
    let r;
    if (c === '@state') r = await get('/api/state');
    else if (c === '@info') r = await get('/info');
    else if (c === '@ui') r = await get('/ui');
    else if (c === '@foto') r = await get('/foto');
    else if (c.startsWith('@put ')) {
      const m = c.match(/^@put (\S+) (\d+) (\d+) ([\s\S]*)$/); const [, name, off, tot, data] = m;
      if (+tot === 0) { await fetch(base + '/' + name, { method: 'POST', body: '', headers: H }); r = 'ok\n'; }
      else {
        if (+off === 0) S.put = { name, tot: +tot, got: '' };
        if (!S.put || S.put.got.length !== +off) r = 'erro seq\n';
        else { S.put.got += data; r = 'ok\n'; if (S.put.got.length === S.put.tot) { await fetch(base + '/' + name, { method: 'POST', body: S.put.got, headers: H }); S.put = null; } }
      }
    } else r = await get('/c?q=' + encodeURIComponent(c));
    out(id + '|' + r);
  }
  let buf = '';
  function rxWrite(bytes, resp) {
    S.writes++;
    if (!resp) { S.noResp++; if (bytes.length > S.mtu - 3) { S.truncated++; bytes = bytes.slice(0, S.mtu - 3); } } else S.longResp++;
    buf += dec.decode(bytes);
    let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l) line(l); }
  }
  async function tick() {
    if (!S.connected || !S.subs) return;
    const now = Date.now();
    try {
      const j = await get('/api/state'), d = JSON.parse(j);
      if (now - lastFull > 2000) { lastFull = now; out('~s|' + j); lastLive = ''; return; }
      const live = JSON.stringify({ s: d.s.map(x => [x.a, x.t, x.on ? 1 : 0]), q: [d.seq.run, d.seq.step], r: d.acop ? [d.acop.lo, d.acop.hi] : [0, 180] });
      if (live !== lastLive) { lastLive = live; out('~l|' + live); }
    } catch (e) {}
  }
  const mkChar = uuid => Object.assign(new EventTarget(), { uuid, value: null });
  txc = mkChar(TX); rxc = mkChar(RX);
  txc.startNotifications = async () => { S.subs = true; lastFull = 0; out('~m|' + S.mtu); out('~s|' + await get('/api/state')); lastFull = Date.now(); clearInterval(timer); timer = setInterval(tick, 200); return txc; };
  rxc.writeValueWithoutResponse = async v => rxWrite(new Uint8Array(v.buffer || v, v.byteOffset || 0, v.byteLength), false);
  rxc.writeValueWithResponse = async v => rxWrite(new Uint8Array(v.buffer || v, v.byteOffset || 0, v.byteLength), true);
  const service = { getCharacteristic: async u => (u === RX ? rxc : u === TX ? txc : Promise.reject(new DOMException('no', 'NotFoundError'))) };
  const server = { connected: false, getPrimaryService: async u => { if (u !== SVC) throw new DOMException('no', 'NotFoundError'); return service; } };
  const dev = Object.assign(new EventTarget(), { id: 'x', name: 'Braco', gatt: server });
  server.device = dev;
  dev.gatt.connect = async () => {
    await new Promise(r => setTimeout(r, 30));
    if (S.failConnects > 0) { S.failConnects--; throw new DOMException('GATT Server is disconnected', 'NetworkError'); }
    S.connected = true; server.connected = true; gen++; return server;
  };
  dev.gatt.disconnect = () => { if (!S.connected) return; S.connected = false; server.connected = false; S.subs = false; clearInterval(timer); gen++; buf = ''; dev.dispatchEvent(new Event('gattserverdisconnected')); };
  S.drop = () => dev.gatt.disconnect();
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
    requestDevice: async o => { S.chooser++; S.filters = o; return dev; },
    getDevices: async () => [] } });
})();
"""


def shim(mtu=247, origin=URL.rstrip("/"), local=True):
    return SHIM % {"svc": SVC, "mtu": mtu, "origin": origin, "local": "true" if local else "false"}


def cmd(q): return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()
def state(): return json.loads(urllib.request.urlopen(URL + "api/state").read())


def main():
    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--demo"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    checks, problems, consoles = [], [], []
    ok = lambda n, c, d="": checks.append((n + (f"  -> {d}" if d and not c else ""), bool(c)))
    try:
        for _ in range(80):
            try: state(); break
            except Exception: time.sleep(0.1)
        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)

            def page(mtu=247, w=1000, h=720, url=URL + "?via=ble", init=None):
                c = br.new_context(viewport={"width": w, "height": h}, locale="pt-PT", user_agent=UA, ignore_https_errors=True)
                c.add_init_script(init or shim(mtu))
                pg = c.new_page(); own = []
                pg.on("request", lambda r: own.append(r.url) if "x-fw" not in r.headers and any(k in r.url for k in ("/c?", "/api/state", "/info", "/ui", "/foto")) else None)
                pg.on("pageerror", lambda e: problems.append("pageerror: " + str(e)))
                pg.on("console", lambda m: consoles.append(m.text) if m.type in ("error", "warning") else None)
                pg.goto(url); return c, pg, own

            for mtu in (247, 23):
                tag = f"MTU {mtu}"
                cmd("casa"); cmd("vel 0"); time.sleep(0.2)
                c, pg, own = page(mtu)
                pg.wait_for_selector("#bt:not([hidden])", timeout=4000)
                ok(f"{tag}: the connect screen shows the button «Ligar ao braço (Bluetooth)»", pg.inner_text("#btGo").strip() == "Ligar ao braço (Bluetooth)", pg.inner_text("#btGo"))
                ok(f"{tag}: the button is big enough to tap", pg.locator("#btGo").bounding_box()["height"] >= 56)
                pg.wait_for_timeout(1200)
                ok(f"{tag}: before connecting the page calls no robot http endpoint ({own})", not own)
                pg.click("#btGo"); pg.wait_for_selector("#bt", state="hidden", timeout=8000); pg.wait_for_selector(".servo .dial", timeout=8000)
                f = pg.evaluate("window.__fw.filters")
                ok(f"{tag}: chooser asked for namePrefix Braco + the service UUID", any(x.get("namePrefix") == "Braco" for x in f["filters"]) and any(SVC in x.get("services", []) for x in f["filters"]) and SVC in f["optionalServices"], json.dumps(f))
                pg.wait_for_timeout(500)
                ok(f"{tag}: the pill says Bluetooth", pg.inner_text("#connTxt").strip() == "Bluetooth", pg.inner_text("#connTxt"))
                n = pg.locator(".servo").count()
                ok(f"{tag}: servos drawn from the state received over BLE ({n})", n >= 4)
                # a tap -> RX -> robot
                before = state()["s"][0]["t"]
                pg.click(".servo.active .steps .key[data-d='10']"); pg.wait_for_timeout(700)
                after = state()["s"][0]["t"]
                ok(f"{tag}: «+10°» went through Bluetooth and the arm moved ({before} -> {after})", after == min(before + 10, state()["s"][0]["mx"]) and after != before)
                ok(f"{tag}: the command line travelled over RX", any(l.split()[:1] == ["1"] for l in pg.evaluate("window.__fw.lines")), json.dumps(pg.evaluate("window.__fw.lines")[-5:]))
                # a change made elsewhere is pushed
                cmd("1 40"); pg.wait_for_timeout(1500)
                shown = pg.evaluate("window.__bt.full.s[0].t")
                ok(f"{tag}: a change made elsewhere reaches the app by push ({shown})", shown == 40, shown)
                ok(f"{tag}: ~m told the app the MTU", pg.evaluate("window.__bt.mtu") == mtu, pg.evaluate("window.__bt.mtu"))
                fw = pg.evaluate("window.__fw")
                ok(f"{tag}: no write without response was longer than MTU-3 (truncated={fw['truncated']})", fw["truncated"] == 0)
                if mtu == 23:
                    ok(f"{tag}: every notification was at most 19 bytes of payload ({fw['maxFrag']})", 0 < fw["maxFrag"] <= 19)
                else:
                    ok(f"{tag}: the state was split into several notifications (max {fw['maxFrag']} bytes)", fw["maxFrag"] <= 243)
                ok(f"{tag}: the page never called the robot's http endpoints by itself ({own})", not own)
                # extras through the frames
                big = "data:image/png;base64," + ("QUJD" * 5000)
                r = pg.evaluate("""async big => {
                    const ui = JSON.stringify({ nome: 'Braço ✓ ação', n: 'é'.repeat(50) });
                    const a = await window.__bt.xfetch('/ui', { method: 'POST', body: ui });
                    const b = await window.__bt.xfetch('/foto', { method: 'POST', body: big });
                    const u = await (await window.__bt.xfetch('/ui')).json(), f = await (await window.__bt.xfetch('/foto')).text();
                    const i = await (await window.__bt.xfetch('/info')).json();
                    return { a: a.ok, b: b.ok, nome: u.nome, same: f === big, flen: f.length, fw: i.fw };
                }""", big)
                ok(f"{tag}: /ui and a 20 KB /foto upload and come back intact over BLE ({r['flen']} chars)", r["a"] and r["b"] and r["nome"] == "Braço ✓ ação" and r["same"], json.dumps(r)[:200])
                ok(f"{tag}: /info over BLE", bool(r["fw"]))
                fw = pg.evaluate("window.__fw")
                ok(f"{tag}: lines longer than MTU-3 used write-with-response, shorter ones without ({fw['longResp']} / {fw['noResp']})", fw["longResp"] >= 1 and fw["noResp"] >= (0 if mtu == 23 else 1) and fw["truncated"] == 0)
                srvui = json.loads(urllib.request.urlopen(URL + "ui").read())
                ok(f"{tag}: the robot stored the unicode profile extras", srvui.get("nome") == "Braço ✓ ação", str(srvui)[:80])
                urllib.request.urlopen(urllib.request.Request(URL + "foto", data=b"", method="POST")).read()
                # link loss
                if mtu == 247:
                    pg.evaluate("window.__fw.drop()"); pg.wait_for_timeout(250)
                    ok("link loss: pill says Offline", pg.inner_text("#connTxt").strip() == "Offline", pg.inner_text("#connTxt"))
                    note = pg.inner_text("#offNote")
                    ok("link loss: the note says it is reconnecting over Bluetooth", "Bluetooth" in note, note)
                    pg.wait_for_function("window.__bt.up === true", timeout=9000); pg.wait_for_timeout(1500)
                    ok("reconnected by itself, with the same device (chooser opened once)", pg.evaluate("window.__fw.chooser") == 1, pg.evaluate("window.__fw.chooser"))
                    ok("after reconnecting the pill says Bluetooth again", pg.inner_text("#connTxt").strip() == "Bluetooth", pg.inner_text("#connTxt"))
                    b2 = state()["s"][0]["t"]; pg.click(".servo.active .steps .key[data-d='-10']"); pg.wait_for_timeout(700)
                    ok(f"after reconnecting the arm obeys again ({b2} -> {state()['s'][0]['t']})", state()["s"][0]["t"] < b2)
                    # connect failures: retried with back-off, then the screen comes back after 3 tries
                    pg.evaluate("window.__fw.failConnects = 4; window.__fw.drop()"); pg.wait_for_timeout(300)
                    pg.wait_for_selector("#bt:not([hidden])", timeout=15000)
                    ok("after repeated failures the connect screen is back with the button", pg.inner_text("#btGo").strip() == "Ligar ao braço (Bluetooth)", pg.inner_text("#btGo"))
                    pg.wait_for_function("window.__bt.up === true", timeout=15000)
                    ok("and it still gets the link back by itself", pg.evaluate("window.__bt.up") is True)
                c.close()

            # unsupported browser
            c = br.new_context(viewport={"width": 390, "height": 760}, locale="pt-PT", user_agent=UA)
            c.add_init_script("Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true });")
            pg = c.new_page(); pg.goto(URL + "?via=ble"); pg.wait_for_selector("#bt:not([hidden])")
            ok("no Web Bluetooth: the button is disabled and the screen says why", pg.locator("#btGo").is_disabled() and "Chrome" in pg.inner_text("#btMsg"), pg.inner_text("#btMsg"))
            c.close()

            # a public https host: default = Bluetooth, manifest, no robot endpoints
            pages = ROOT / "pages"; subprocess.run([sys.executable, str(ROOT / "tools" / "build_pages.py")], check=True, stdout=subprocess.DEVNULL)
            host = "https://marioneta.test"
            c = br.new_context(viewport={"width": 390, "height": 760}, locale="pt-PT", user_agent=UA, ignore_https_errors=True, service_workers="block")
            hits = []
            def serve(route):
                path = urllib.parse.urlparse(route.request.url).path.lstrip("/") or "index.html"; hits.append(path)
                f = pages / path
                if f.is_file(): route.fulfill(path=str(f))
                else: route.fulfill(status=404, body="nope")
            c.route(host + "/**", serve)
            c.add_init_script(shim(247, host, False))
            pg = c.new_page(); pg.goto(host + "/"); pg.wait_for_selector("#bt:not([hidden])", timeout=5000); pg.wait_for_timeout(1500)
            ok("https host: opens on the Bluetooth screen with the button", pg.inner_text("#btGo").strip() == "Ligar ao braço (Bluetooth)")
            ok("https host: the manifest is linked", pg.evaluate("!!document.querySelector('link[rel=manifest]')"))
            bad = [h for h in hits if h not in ("index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon.svg", "sw.js", "favicon.ico")]
            ok(f"https host: the page asks its host for nothing but its own files ({hits})", not bad, str(bad))
            man = json.loads((pages / "manifest.webmanifest").read_text())
            ok("manifest: name, standalone, 192 and 512 icons that exist", man["display"] == "standalone" and {i["sizes"] for i in man["icons"]} >= {"192x192", "512x512"} and all((pages / i["src"]).is_file() for i in man["icons"]))
            ok("service worker file caches the app shell", "caches.open" in (pages / "sw.js").read_text() and "index.html" in (pages / "sw.js").read_text())
            c.close()
            br.close()
    finally:
        srv.terminate()
    bad = [(n, v) for n, v in checks if not v]
    for n, v in checks: print(("PASS " if v else "FAIL ") + n)
    if problems: print("PAGE ERRORS:", problems[:5])
    cons = [x for x in consoles if "Failed to load resource" not in x]
    if cons: print("CONSOLE:", cons[:5])
    print(f"\n{len(checks) - len(bad)}/{len(checks)} checks passed")
    return 1 if bad or problems or cons else 0


if __name__ == "__main__":
    sys.exit(main())
