#!/usr/bin/env python3
"""Tilt controller + brand checks against the mock server (needs `pip install playwright` and Chrome).

    python3 tests/tilt_test.py                          # checks only
    python3 tests/tilt_test.py --shots docs/screenshots --prefix v3   # also writes the headline screenshots

The phone sensor is simulated by dispatching `deviceorientation` events (beta/gamma) from an init script; the mock robot
integrates the `joy` commands like the firmware does. Covers: zero before motion, dead zone, forward/sideways mapping, limits,
rest (flat) + no-sweep on lifting, link drop, landscape frame, mapping editor, insecure context, https, iOS permission,
no-sensor simulator, and WCAG AA contrast of the main screens in both themes.
"""
import argparse, json, pathlib, subprocess, sys, time, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
HP, SP = 8777, 8778
URL, SURL = f"http://127.0.0.1:{HP}/", f"https://127.0.0.1:{SP}/"

SENSOR = """
window.__t = {beta: 30, gamma: 0, on: true};
if (typeof DeviceOrientationEvent === 'undefined') window.DeviceOrientationEvent = class extends Event { constructor(t, i) { super(t); Object.assign(this, i || {}); } };
setInterval(() => { if (window.__t.on) window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', {alpha: 0, beta: window.__t.beta, gamma: window.__t.gamma})); }, 33);
"""

CONTRAST_JS = r"""
() => {
  const num = s => s.split(/[\s,\/]+/).filter(Boolean).map(Number);
  const parse = c => {
    let m = c.match(/^rgba?\(([^)]+)\)/); if (m) { const [r, g, b, a = 1] = num(m[1]); return { r, g, b, a }; }
    m = c.match(/^color\(srgb ([^)]+)\)/); if (m) { const [r, g, b, a = 1] = num(m[1]); return { r: r * 255, g: g * 255, b: b * 255, a }; }
    return null;
  };
  const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const bgOf = el => {
    const stack = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); const c = parse(cs.backgroundColor); if (c && c.a > 0) stack.push(c); if (c && c.a === 1) break; }
    let base = { r: 22, g: 22, b: 22, a: 1 }; const root = parse(getComputedStyle(document.body).backgroundColor); if (root && root.a === 1) base = root;
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base); return base;
  };
  const opac = el => { let o = 1; for (let e = el; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
  const out = [], seen = new Set();
  const visible = el => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return false; if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; return !el.closest('[hidden]'); };
  document.querySelectorAll('body *').forEach(el => {
    if (!visible(el)) return;
    const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
    if (!own) return;
    const cs = getComputedStyle(el), isSvg = el instanceof SVGElement;
    let fg = parse(isSvg ? cs.fill : cs.color); if (!fg) return;
    const bg = bgOf(el), o = opac(el); fg = { ...fg, a: fg.a * o };
    const f = over(fg, bg), l1 = lum(f), l2 = lum(bg), ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(cs.fontSize) * (isSvg ? (el.ownerSVGElement ? el.ownerSVGElement.getBoundingClientRect().width / (el.ownerSVGElement.viewBox.baseVal.width || 1) : 1) : 1);
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    const need = large ? 3 : 4.5;
    const key = own + '|' + ratio.toFixed(2);
    if (ratio < need && !seen.has(key)) { seen.add(key); out.push(`${ratio.toFixed(2)} < ${need}  "${own.slice(0, 40)}"  <${el.tagName.toLowerCase()} class="${(el.getAttribute('class') || '').slice(0, 30)}">  fg ${cs.color} bg rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`); }
  });
  return out;
}
"""

OVERFLOW_JS = r"""
() => {   // text or controls cut off by the viewport, and clipped text inside its own box
  const out = [];
  document.querySelectorAll('body *').forEach(el => {
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || el.closest('[hidden]')) return;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return;
    const clip = el.closest('.pad-poses,.picker,pre,.map-editor,.codebox'); if (clip) return;
    if (el.matches('button,a,input,select,.dial,.bubble,.stick,.grip,.tabs button,.conn,.brand')) {
      if (r.left < -1 || r.right > innerWidth + 1) out.push(`off-screen x: ${el.tagName} ${(el.className.baseVal ?? el.className)} ${Math.round(r.left)}..${Math.round(r.right)} of ${innerWidth}`);
    }
    if (r.width > 4 && el.children.length === 0 && el.textContent.trim() && cs.overflow !== 'visible' && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis') out.push(`clipped text: "${el.textContent.trim().slice(0, 30)}"`);
  });
  return out;
}
"""


def wait_up(url):
    for _ in range(60):
        try: urllib.request.urlopen(url + "api/state", timeout=0.5).read(); return
        except Exception: time.sleep(0.1)
    raise SystemExit("mock did not start")


def state(): return json.loads(urllib.request.urlopen(URL + "api/state").read())["s"]
def cmd(q): return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()


import urllib.parse  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots"); ap.add_argument("--prefix", default="v3")
    a = ap.parse_args()
    out = pathlib.Path(a.shots) if a.shots else None
    if out: out.mkdir(parents=True, exist_ok=True)
    shot = lambda n: str(out / (f"{a.prefix}-{n}.png" if a.prefix else f"{n}.png"))

    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(HP), "--https", str(SP), "--demo"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    problems, checks = [], []
    ok = lambda name, cond: checks.append((name, bool(cond)))
    try:
        wait_up(URL)
        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)

            def ctx(w, h, mobile=True, sensor=True, https=False, init=None, ua=None):
                c = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile,
                                   locale="pt-PT", ignore_https_errors=https, **({"user_agent": ua} if ua else {}))
                if sensor: c.add_init_script(SENSOR)
                if init: c.add_init_script(init)
                pg = c.new_page()
                pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
                pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
                return c, pg

            def open_pad(pg, url=URL):
                pg.goto(url); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(500)
                pg.click("#tab-pad"); pg.wait_for_timeout(500)

            def tilt(pg, beta, gamma=0): pg.evaluate(f"window.__t.beta={beta};window.__t.gamma={gamma}")
            def msg(pg): return pg.get_attribute("#tiltMsg", "data-st")
            def wait_st(pg, st, ms=2500):
                try: pg.wait_for_function(f"document.querySelector('#tiltMsg').dataset.st==='{st}'", timeout=ms); return True
                except Exception: return False
            def reset():
                cmd("solta todos"); [cmd(q) for q in ("lim 1 20 150", "inv 1 0", "inv 3 0", "1 72", "2 95", "3 130", "4 58")]; time.sleep(0.4)

            # ============ phone, portrait, secure (localhost) ============
            c, pg = ctx(390, 844)
            open_pad(pg)
            ok("tilt: default controller of the 4-DOF arm, bubble + zero button visible", pg.locator("#v-pad.tilt #bubbleSvg").is_visible() and pg.locator("#tiltZero").is_visible())
            ok("tilt: right stick hidden, left stick + two spring buttons on the right", not pg.locator("#stickR .base").is_visible() and pg.locator("#stickL .base").is_visible()
               and pg.locator("#tiltRight .grip").count() == 2 and pg.locator("#tiltRight .grip").first.is_visible())
            ok("tilt: asks for the neutral before anything moves", wait_st(pg, "needzero"))
            s0 = state()
            tilt(pg, 10); pg.wait_for_timeout(900)
            ok("tilt: no motion before Zero (phone tilted 20°)", state()[0]["t"] == s0[0]["t"])
            tilt(pg, 30); pg.wait_for_timeout(200)
            if out: pg.screenshot(path=shot("mobile-comando-inclinacao-zerar"))
            pg.click("#tiltZero"); ok("tilt: Zero at 30° arms the controller", wait_st(pg, "on"))
            s0 = state(); tilt(pg, 27); pg.wait_for_timeout(800)
            ok("tilt: dead zone (3°) does not move the arm", state()[0]["t"] == s0[0]["t"])
            tilt(pg, 12, 0); pg.wait_for_timeout(1300); s1 = state()
            ok("tilt: forward 18° raises the shoulder, base untouched", s1[0]["t"] > s0[0]["t"] + 8 and s1[2]["t"] == s0[2]["t"])
            if out:
                tilt(pg, 14, 12); pg.wait_for_timeout(600); pg.screenshot(path=shot("mobile-comando-inclinacao"))
            tilt(pg, 30, 0); pg.wait_for_timeout(700); t = state()[0]["t"]; pg.wait_for_timeout(500)
            ok("tilt: back to neutral stops exactly there", state()[0]["t"] == t and state()[0]["a"] == t)
            b0 = state()[2]["t"]; tilt(pg, 30, 15); pg.wait_for_timeout(1300); b1 = state()[2]["t"]
            ok("tilt: sideways turns the base (right = +)", b1 > b0 + 8)
            tilt(pg, 30, 0); pg.wait_for_timeout(600)
            # limits: hold forward until the shoulder reaches its max (150)
            tilt(pg, 10); pg.wait_for_timeout(5500); ok("tilt: respects the profile's limit (shoulder stops at 150)", state()[0]["t"] == 150)
            # rest: flat phone stops it and cannot sweep when lifted
            tilt(pg, 30); pg.wait_for_timeout(500); cmd("1 100"); pg.wait_for_timeout(1200)
            tilt(pg, 12); pg.wait_for_timeout(500); tilt(pg, 3); pg.wait_for_timeout(300)
            t = state()[0]["t"]; ok("tilt: phone lying flat = rest, arm stops", wait_st(pg, "rest") and True)
            pg.wait_for_timeout(500); ok("tilt: rest holds the arm still", state()[0]["t"] == t)
            if out: pg.screenshot(path=shot("mobile-comando-inclinacao-repouso"))
            for b in (8, 12, 16, 20, 24): tilt(pg, b); pg.wait_for_timeout(250)           # lifting through "forward" values
            pg.wait_for_timeout(300); ok("tilt: lifting the phone does not sweep the arm (waits for the neutral)", state()[0]["t"] == t and msg(pg) == "wait")
            tilt(pg, 30); ok("tilt: re-arms once the phone is back at the neutral", wait_st(pg, "on"))
            # left stick -> elbow, spring buttons -> gripper
            e0 = state()[3]["t"]; bb = pg.locator("#stickL .base").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
            pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx, cy - bb["height"] * 0.4, steps=4); pg.wait_for_timeout(900); pg.mouse.up(); pg.wait_for_timeout(400)
            ok("tilt: left stick up raises the elbow", state()[3]["t"] > e0 + 5)
            g0 = state()[1]["t"]; gb = pg.locator(".grip[data-g='1']")
            gb.dispatch_event("pointerdown", {"pointerId": 5, "isPrimary": True}); pg.wait_for_timeout(800); gb.dispatch_event("pointerup", {"pointerId": 5}); pg.wait_for_timeout(500)
            g1 = state()[1]["t"]; pg.wait_for_timeout(500)
            ok("tilt: Open (spring) moves the gripper and stops where released", g1 > g0 and state()[1]["t"] == g1)
            # link drop: nothing moves, and it needs the neutral again afterwards
            tilt(pg, 30); pg.wait_for_timeout(300); reset(); pg.wait_for_timeout(300)
            tilt(pg, 14); pg.wait_for_timeout(700); moving = state()[0]["t"]
            pg.route("**/*", lambda r: r.abort()); pg.wait_for_timeout(2400)
            ok("tilt: link down -> the page shows it and waits", msg(pg) == "wait")
            t1 = state()[0]["t"]; pg.wait_for_timeout(700)
            ok("tilt: link down -> the robot stopped by itself (dead-man)", state()[0]["t"] == t1)
            pg.unroute("**/*"); pg.wait_for_timeout(2500); t2 = state()[0]["t"]; pg.wait_for_timeout(700)
            ok("tilt: link back while still tilted -> stays stopped until neutral", state()[0]["t"] == t2 and msg(pg) == "wait")
            tilt(pg, 30); ok("tilt: neutral after the link came back re-arms", wait_st(pg, "on", 4000))
            problems.clear()                                    # the aborted requests were provoked on purpose
            # mapping editor
            reset(); pg.click("#padMapBtn"); pg.wait_for_timeout(400)
            ok("tilt: mapping editor lists tilt ↕, tilt ↔, left stick ↕ ↔ and the two buttons", pg.locator(".maprow").count() == 6 and pg.locator(".maprow[data-c='tilt.y']").count() == 1)
            ok("tilt: editor has dead zone, full-speed angle and two inversions", pg.locator("[data-ts='zonaMorta']").count() == 2 and pg.locator("[data-ts='anguloMax']").count() == 2 and pg.locator("[data-tinv]").count() == 2)
            if out: pg.screenshot(path=shot("mobile-mapeamento-inclinacao"))
            pg.locator("[data-ts='zonaMorta'][data-d='1']").click(); pg.wait_for_timeout(500)
            ui = json.loads(urllib.request.urlopen(URL + "ui").read())["comando"]
            ok("tilt: dead zone saved in the profile (/ui comando.inclinacao.zonaMorta = 5)", ui["inclinacao"]["zonaMorta"] == 5 and ui["controlador"] == "inclinacao")
            pg.locator("[data-tinv='Y']").evaluate("e => e.click()"); pg.wait_for_timeout(500)
            ui = json.loads(urllib.request.urlopen(URL + "ui").read())["comando"]
            ok("tilt: invert forward/back saved", ui["inclinacao"]["inverterY"] is True)
            pg.click("#mapDone"); pg.wait_for_timeout(300); tilt(pg, 30); pg.wait_for_timeout(300)
            pg.click("#tiltZero"); pg.wait_for_timeout(300); y0 = state()[0]["t"]; tilt(pg, 12); pg.wait_for_timeout(1300)
            ok("tilt: inverted forward/back now lowers the shoulder", state()[0]["t"] < y0 - 5)
            tilt(pg, 30); pg.wait_for_timeout(500)
            pg.click("#padMapBtn"); pg.wait_for_timeout(300); pg.locator("[data-tinv='Y']").evaluate("e => e.click()"); pg.locator("[data-ts='zonaMorta'][data-d='-1']").click(); pg.wait_for_timeout(500)
            pg.click("#mapDone"); pg.wait_for_timeout(200)
            # v5 «Trocar sentido»: the tilt and the stick speak the logical frame, so a swapped servo keeps obeying the same way inside its mirrored limits
            sw0 = state()[0]; cmd("inv 1 1"); pg.wait_for_timeout(500); sw1 = state()[0]
            ok(f"tilt: swapping the shoulder mirrors its limits ({sw0['mn']}–{sw0['mx']} -> {sw1['mn']}–{sw1['mx']})", sw1["inv"] and (sw1["mn"], sw1["mx"]) == (180 - sw0["mx"], 180 - sw0["mn"]))
            tilt(pg, 30); pg.wait_for_timeout(300); pg.click("#tiltZero"); pg.wait_for_timeout(300); y1 = state()[0]["t"]; tilt(pg, 12); pg.wait_for_timeout(1300); y2 = state()[0]["t"]
            ok(f"tilt: with the direction swapped, tilting forward still raises the logical angle ({y1} -> {y2}) and stays inside {sw1['mn']}–{sw1['mx']}", y2 > y1 + 5 and sw1["mn"] <= y2 <= sw1["mx"])
            tilt(pg, 30); pg.wait_for_timeout(500); cmd("inv 1 0"); pg.wait_for_timeout(300)
            ok("no console errors in the tilt session", not problems)
            if problems: print("  problems:", problems[:5])
            c.close()

            # ============ phone, landscape: the frame rotates with the screen ============
            reset()
            c, pg = ctx(844, 390)
            open_pad(pg)
            ok("landscape: screen angle is 90 and the layout has bubble, stick and two buttons", pg.evaluate("screen.orientation.angle") == 90
               and pg.locator("#bubbleSvg").is_visible() and pg.locator("#stickL .base").is_visible() and pg.locator(".grip[data-g='-1']").is_visible() and pg.locator("#padStop").is_visible())
            tilt(pg, 0, -30); wait_st(pg, "needzero"); pg.click("#tiltZero"); ok("landscape: Zero at 30° in landscape", wait_st(pg, "on"))
            s0 = state(); tilt(pg, 0, -12); pg.wait_for_timeout(1800); s1 = state()
            ok("landscape: tilting the far edge down is still 'forward' (shoulder +)", s1[0]["t"] > s0[0]["t"] + 6 and s1[2]["t"] == s0[2]["t"])
            tilt(pg, 0, -30); pg.wait_for_timeout(600); b0 = state()[2]["t"]; tilt(pg, 14, -30); pg.wait_for_timeout(1800)
            ok("landscape: right side down is still 'right' (base +)", state()[2]["t"] > b0 + 8)
            if out:
                tilt(pg, 9, -19); pg.wait_for_timeout(500); pg.screenshot(path=shot("mobile-comando-inclinacao-horizontal"))
            tilt(pg, 0, -30); pg.wait_for_timeout(500)
            ok("landscape: no overflow", not pg.evaluate(OVERFLOW_JS))
            c.close()

            # ============ insecure context (plain http on the robot's IP) ============
            reset()
            c, pg = ctx(390, 844, init="Object.defineProperty(window,'isSecureContext',{value:false})")
            open_pad(pg)
            ok("insecure http: by default Control stands in with the touch sticks (Toque)", "toque" in pg.evaluate("document.querySelector('#v-pad').className"))
            pg.click("#padMapBtn"); pg.wait_for_timeout(300); pg.click("#mapEditor [data-ctl='inclinacao']"); pg.wait_for_timeout(300); pg.click("#mapDone"); pg.wait_for_timeout(500)
            ok("insecure http: explains why tilt is off and offers the https page", wait_st(pg, "insecure") and pg.locator("#tiltSecureLink").is_visible()
               and pg.get_attribute("#tiltSecureLink", "href") == SURL and pg.locator("#tiltZero").is_disabled())
            e0 = state()[3]["t"]; bb = pg.locator("#stickL .base").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
            pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx, cy - bb["height"] * 0.4, steps=4); pg.wait_for_timeout(900); pg.mouse.up(); pg.wait_for_timeout(300)
            ok("insecure http: the stick and buttons still work", state()[3]["t"] > e0 + 5)
            tilt(pg, 10); pg.wait_for_timeout(600); ok("insecure http: tilting does nothing", wait_st(pg, "insecure"))
            if out: pg.screenshot(path=shot("mobile-comando-inclinacao-http"))
            c.close()

            # ============ https on the robot (self-signed): a secure context, same app, same API ============
            reset()
            c, pg = ctx(390, 844, https=True)
            open_pad(pg, SURL)
            ok("https: page is a secure context (DeviceOrientation / Gamepad allowed)", pg.evaluate("window.isSecureContext") is True and pg.evaluate("location.protocol") == "https:")
            wait_st(pg, "needzero"); tilt(pg, 30); pg.click("#tiltZero"); wait_st(pg, "on"); s0 = state(); tilt(pg, 12); pg.wait_for_timeout(1200)
            ok("https: tilt drives the arm through the https API", state()[0]["t"] > s0[0]["t"] + 8)
            ws_info = pg.evaluate("({open: !!(__ws.sock && __ws.sock.readyState === 1), sent: __ws.sent, fail: __ws.fail})")
            ok(f"https: commands and state go over ONE WebSocket (one TLS handshake): {ws_info}", ws_info["open"] and ws_info["sent"] > 10 and ws_info["fail"] == 0)
            n_http = pg.evaluate("performance.getEntriesByType('resource').filter(e => /\\/(c\\?|api\\/state)/.test(e.name)).length")
            ok(f"https: no per-command fetch requests ({n_http} /c or /api/state fetches)", n_http == 0)
            tilt(pg, 30); pg.wait_for_timeout(400)
            ok("https: no console errors", not problems)
            c.close()

            # ============ iOS: motion permission needs a tap ============
            reset(); problems.clear()
            ios_init = ("window.__perm=false; DeviceOrientationEvent.requestPermission=()=>new Promise(r=>{window.__perm=true;r('granted')});"
                        "setInterval(()=>{ if(!window.__perm) window.__t.on=false; else window.__t.on=true; },20);")
            c, pg = ctx(390, 844, init=ios_init, ua="Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")
            open_pad(pg)
            ok("iOS: shows 'Enable tilt' until the user grants motion access", wait_st(pg, "perm", 4000) and "Ativar" in pg.inner_text("#tiltZero"))
            pg.click("#tiltZero"); ok("iOS: after the tap the sensor flows and it asks for the neutral", wait_st(pg, "needzero", 4000))
            c.close()

            # ============ no sensor (desktop): drag the bubble to simulate ============
            reset(); problems.clear()
            c, pg = ctx(1440, 900, mobile=False, sensor=False)
            open_pad(pg)
            ok("no sensor: falls back to the bubble simulator", wait_st(pg, "sim", 4000))
            bb = pg.locator("#bubbleSvg").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
            s0 = state(); pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + bb["width"] * 0.3, cy - bb["height"] * 0.3, steps=4); pg.wait_for_timeout(1200)
            if out: pg.screenshot(path=shot("desktop-comando-inclinacao"))
            pg.mouse.up(); pg.wait_for_timeout(500); s1 = state(); t = s1[0]["t"]; pg.wait_for_timeout(500)
            ok("no sensor: dragging the bubble moves shoulder and base; letting go stops", s1[0]["t"] > s0[0]["t"] + 5 and s1[2]["t"] > s0[2]["t"] + 5 and state()[0]["t"] == t)
            ok("no sensor: no console errors", not problems)
            c.close()

            # ============ other screens (v3 set) ============
            reset(); problems.clear()
            for dev, (w, h, mob) in (("mobile", (390, 844, True)), ("desktop", (1440, 900, False))):
                c, pg = ctx(w, h, mob, sensor=False)
                pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(700)
                if out: pg.screenshot(path=shot(f"{dev}-mover"))
                if dev == "mobile":
                    ok("brand: header carries the Atlas mark, 'Marioneta' and 'by atlas noid'", pg.locator(".brand svg circle").count() == 3 and "by atlas noid" in pg.inner_text(".brand"))
                    ok("brand: fonts are Unbounded / Geist / Geist Mono and they loaded",
                       pg.evaluate("Promise.all([document.fonts.load('800 20px Unbounded'),document.fonts.load('400 16px Geist'),document.fonts.load('500 13px \"Geist Mono\"')]).then(a=>a.every(x=>x.length>0))"))
                    ok("brand: accent is the Atlas lilac #C7ABFF on graphite", pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()") == "#c7abff"
                       and pg.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(22, 22, 22)")
                    ok("brand: nothing overflows the phone (portrait)", not pg.evaluate(OVERFLOW_JS))
                    pg.click("#cfgBtn"); pg.wait_for_timeout(600)
                    pg.evaluate("window.scrollTo(0, document.querySelector('.csec:nth-of-type(2)').getBoundingClientRect().top + scrollY - 24)"); pg.wait_for_timeout(300)
                    if out: pg.screenshot(path=shot("mobile-configurar"))
                    ok("brand: Configure shows the A.T.L.A.S. line and the theme switch", "A.T.L.A.S." in pg.inner_text(".about") and pg.locator("[data-tema]").count() == 2)
                else:
                    pg.click("#cfgBtn"); pg.wait_for_timeout(600)
                    if out: pg.screenshot(path=shot("desktop-configurar"))
                c.close()
            c, pg = ctx(844, 390, True, sensor=False)
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(600)
            if out: pg.screenshot(path=shot("mobile-mover-horizontal"))
            pg.click("#cfgBtn"); pg.wait_for_timeout(600)
            pg.evaluate("window.scrollTo(0, document.querySelector('.csec:nth-of-type(2)').getBoundingClientRect().top + scrollY - 16)"); pg.wait_for_timeout(300)
            if out: pg.screenshot(path=shot("mobile-configurar-horizontal"))
            c.close()

            # ============ contrast (WCAG AA) + overflow on the main screens, both themes ============
            bad = []
            for theme in ("escuro", "claro"):
                for dev, (w, h, mob) in (("phone", (390, 844, True)), ("desktop", (1440, 900, False))):
                    c, pg = ctx(w, h, mob, sensor=True)
                    if theme == "claro": c.add_init_script("localStorage.setItem('marioneta.tema','claro')")
                    pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(500)
                    views = [("mover", lambda: None)]
                    views.append(("calibrar", lambda: (pg.click(".servo.active .moretg" if dev == "phone" else ".servo.active .cal .caltg"), pg.wait_for_timeout(250), pg.click(".servo.active [data-a=sethome]"), pg.wait_for_timeout(200))))
                    views.append(("limites", lambda: (pg.click(".servo.active .btn.primary[data-a=wiz]"), pg.wait_for_timeout(300))))
                    views.append(("poses", lambda: pg.click("#tab-poses")))
                    views.append(("configurar", lambda: pg.click("#cfgBtn")))
                    views.append(("comando", lambda: (pg.click("#tab-pad") if dev == "phone" else pg.click("#tab-pad"), pg.wait_for_timeout(700), tilt(pg, 30), pg.wait_for_timeout(200), pg.click("#tiltZero"), pg.wait_for_timeout(300))))
                    views.append(("mapeamento", lambda: (pg.click("#padMapBtn"), pg.wait_for_timeout(300))))
                    for name, go in views:
                        if name in ("poses", "configurar"): pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(300)
                        go(); pg.wait_for_timeout(400)
                        for line in pg.evaluate(CONTRAST_JS): bad.append(f"[{theme}/{dev}/{name}] {line}")
                        ov = pg.evaluate(OVERFLOW_JS)
                        for line in ov: bad.append(f"[{theme}/{dev}/{name}] {line}")
                        if name == "mapeamento": pg.click("#mapDone"); pg.click("#padBack"); pg.wait_for_timeout(200)
                    c.close()
            ok(f"contrast AA + overflow on 6 screens x 2 themes x 2 devices ({len(bad)} issues)", not bad)
            for l in bad[:40]: print("   ", l)
            br.close()
    finally:
        srv.terminate()
    width = max(len(n) for n, _ in checks)
    for name, good in checks: print(("PASS " if good else "FAIL ") + name)
    failed = [n for n, g in checks if not g]
    print("RESULT:", "OK" if not failed else f"FAILED ({len(failed)})")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
