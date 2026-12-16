#!/usr/bin/env python3
"""Responsive layout test against the mock server (needs `pip install playwright` and Chrome).

    python3 tests/responsive_test.py                              # checks only
    python3 tests/responsive_test.py --shots docs/screenshots --prefix v6

Phones are emulated as a Huawei P smart (Android 9, Chrome user agent, touch). The viewports are the CSS sizes the page really
gets once the browser bars are counted: 360x560 (Chrome with its address bar on a 1080x2160 phone), 360x640, 360x720, 390x844,
412x915 and sideways 720x360. For every size and every main screen (Move, Move with a released servo, the More page, the
Set-limits wizard in its three steps, Control with the tilt controller, Control joint by joint) the test FAILS if:

  * two interactive elements (or an interactive element and a hint/note) overlap each other, the dock included;
  * a main button (the arc, the servo chips, Lower/Raise, the preset points, the wizard buttons, the stick, the two grip buttons,
    Release all...) is not entirely inside the visible area, i.e. cut by the bottom bar, the header or the screen edge;
  * the Move screen needs scrolling (page or its own scroller) or the page scrolls sideways;
  * the arc is too small to use, or a main touch target is smaller than 40 px (34 px for the small «Reset 0–180» chip).

Also runs the 8-joint profile (two rows of servo chips) and the English texts (longer) on the smallest sizes.
"""
import argparse, json, pathlib, subprocess, sys, time, urllib.parse, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
P1, P8 = 8852, 8853
URL, URL8 = f"http://127.0.0.1:{P1}/", f"http://127.0.0.1:{P8}/"
UA = "Mozilla/5.0 (Linux; Android 9; HUAWEI P smart) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
SIZES = [(360, 560), (360, 640), (360, 720), (390, 844), (412, 915), (720, 360)]
SHOT_SIZES = {(360, 560), (360, 720), (412, 915), (720, 360)}

SENSOR = """
if (typeof DeviceOrientationEvent === 'undefined') window.DeviceOrientationEvent = class extends Event { constructor(t, i) { super(t); Object.assign(this, i || {}); } };
window.__t = {beta: 30, gamma: 0, on: true};
setInterval(() => { if (window.__t.on) window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', {alpha: 0, beta: window.__t.beta, gamma: window.__t.gamma})); }, 33);
"""

AUDIT_JS = r"""
(cfg) => {
  const R = e => e.getBoundingClientRect(), W = innerWidth, H = innerHeight, out = {overlaps: [], off: [], scroll: [], small: [], missing: []};
  const isVis = el => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      if (e.hidden) return false; const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
    }
    const r = R(el); return r.width >= 2 && r.height >= 2;
  };
  const clip = el => {               // the visible part of el: cut by every scrolling/clipping ancestor
    const r = R(el); let L = r.left, T = r.top, Rt = r.right, B = r.bottom;
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const q = R(e); L = Math.max(L, q.left); T = Math.max(T, q.top); Rt = Math.min(Rt, q.right); B = Math.min(B, q.bottom); }
    }
    return {l: L, t: T, r: Rt, b: B};
  };
  const desc = el => (el.id ? '#' + el.id : el.tagName.toLowerCase()) + (el.className && el.className.baseVal === undefined && el.className ? '.' + String(el.className).trim().split(/\s+/).slice(0, 2).join('.') : (el.className && el.className.baseVal ? '.' + el.className.baseVal.split(' ')[0] : '')) + (el.dataset && (el.dataset.h || el.dataset.a || el.dataset.k || el.dataset.p) ? '[' + (el.dataset.h || el.dataset.a || el.dataset.k || el.dataset.p) + ']' : '') + (el.textContent && el.children.length < 3 ? ' "' + el.textContent.trim().slice(0, 18) + '"' : '');
  const scope = document.querySelector(cfg.scope);
  const sel = 'button,a[href],input:not([type=hidden]):not([type=file]),select,textarea,summary,[role=slider],.stick .base,.pad-poses,.pad-pts,.coach,.loose-note,.tilt-msg,.wb,.s-state,.tilt-read,.offline-note';
  const els = [...scope.querySelectorAll(sel)].filter(isVis).filter(el => {
    if (el.closest('svg.dial') && !el.matches('svg.dial')) return false;
    const sc = el.closest('.pad-poses,.pad-pts'); if (sc && sc !== el && getComputedStyle(sc).overflowX !== 'visible') return false;
    if (el.closest('.map-editor') && !cfg.editor) return false;
    return true;
  });
  const rects = els.map(el => ({el, c: clip(el)})).filter(o => o.c.r - o.c.l > 1 && o.c.b - o.c.t > 1);
  if (cfg.overlap !== false) for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.c.r, b.c.r) - Math.max(a.c.l, b.c.l), h = Math.min(a.c.b, b.c.b) - Math.max(a.c.t, b.c.t);
    if (w > 2 && h > 2) out.overlaps.push(`${desc(a.el)} x ${desc(b.el)} (${Math.round(w)}x${Math.round(h)} px)`);
  }
  // main controls entirely inside the visible area
  const chrome = document.querySelector('.chrome'), dock = document.querySelector('.dock');
  const top = cfg.bounds === 'pad' ? 0 : (chrome ? R(chrome).bottom : 0), bot = cfg.bounds === 'pad' ? H : (dock ? R(dock).top : H);
  for (const [s, min, tap, where] of cfg.primary) {
    const list = [...scope.querySelectorAll(s)].filter(isVis);
    if (list.length < min) { out.missing.push(`${s}: ${list.length} visible, expected ${min}`); continue; }
    for (const el of list) {
      const r = R(el);
      const T0 = where === 'screen' ? 0 : top, B0 = where === 'screen' ? H : bot;
      if (r.left < -1 || r.right > W + 1 || (where !== 'w' && (r.top < T0 - 1 || r.bottom > B0 + 1))) out.off.push(`${desc(el)} ${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)} outside ${Math.round(T0)}..${Math.round(B0)} x 0..${W}`);
      if (tap && Math.min(r.width, r.height) < (tap === true ? 40 : tap)) out.small.push(`${desc(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  const d = cfg.dial && document.querySelector(cfg.dial);
  if (d) { const r = R(d); if (r.width < 170 || r.height < 88) out.small.push(`arc ${Math.round(r.width)}x${Math.round(r.height)} is too small`); }
  const de = document.documentElement;
  if (de.scrollWidth > W + 1) out.scroll.push(`page scrolls sideways (${de.scrollWidth} > ${W})`);
  if (cfg.noScroll) {
    if (de.scrollHeight > H + 1 || document.body.scrollHeight > H + 1) out.scroll.push(`page scrolls (${Math.max(de.scrollHeight, document.body.scrollHeight)} > ${H})`);
    const v = document.querySelector(cfg.noScroll); if (v && v.scrollHeight > v.clientHeight + 1) out.scroll.push(`${cfg.noScroll} scrolls (${v.scrollHeight} > ${v.clientHeight})`);
  }
  out.n = els.length; return out;
}
"""

DOCK = [["#tab-move", 1, True, "screen"], ["#tab-pad", 1, True, "screen"], ["#tab-poses", 1, True, "screen"], ["#stop", 1, True, "screen"]]
MOVE = [[".servo.active .hold", 2, True], ["#picker button", 4, True], [".servo.active .pts .pt", 2, True], [".servo.active .moretg", 1, True], [".servo.active .s-name", 1, False]]
MORE = [[".servo.active .steps.sec .key", 4, True], [".servo.active .limrow .btn", 1, True], [".servo.active .flipbtn", 1, True], [".servo.active .moretg", 1, True]]
WIZ1 = [[".servo.active .hold", 2, True], ["[data-a=wizmark]", 1, True], ["[data-a=wizcancel]", 1, True], [".wiz-aux [data-a=flip]", 1, True]]
WIZ3 = [["[data-a=wizmid]", 1, True], ["[data-a=wizdone]", 1, True]]
PAD_TILT = [["#padStop", 1, True], ["#padBack", 1, True], ["#tiltZero", 1, True], [".tilt-right .grip", 2, True], ["#stickL .base", 1, True], [".tilt-right .ppt", 1, True]]
PAD_JUNTAS = [["#padStop", 1, True], ["#padBack", 1, True], [".pad-grip .grip", 2, True], ["#stickL .base", 1, True], ["#stickR .base", 1, True]]


def wait_up(url):
    for _ in range(80):
        try: urllib.request.urlopen(url + "api/state", timeout=0.5).read(); return
        except Exception: time.sleep(0.1)
    raise SystemExit("mock did not start on " + url)


def cmd(url, q): return urllib.request.urlopen(url + "c?q=" + urllib.parse.quote(q)).read().decode()
def get_ui(url): return urllib.request.urlopen(url + "ui").read()
def post_ui(url, raw): urllib.request.urlopen(urllib.request.Request(url + "ui", data=raw, method="POST")).read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots"); ap.add_argument("--prefix", default="v6")
    ap.add_argument("--quick", action="store_true", help="only 360x560, 412x915 and 720x360")
    a = ap.parse_args()
    out = pathlib.Path(a.shots) if a.shots else None
    if out: out.mkdir(parents=True, exist_ok=True)
    shot = lambda n: str(out / (f"{a.prefix}-{n}.png" if a.prefix else f"{n}.png"))
    sizes = [s for s in SIZES if s in {(360, 560), (412, 915), (720, 360)}] if a.quick else SIZES

    srv1 = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(P1), "--demo"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    srv8 = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(P8), "--profile", str(ROOT / "profiles" / "exemplo-8-servos.json")], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    problems, checks = [], []

    def ok(name, cond, detail=""):
        checks.append((name + (f"  -> {detail}" if (detail and not cond) else ""), bool(cond)))

    try:
        wait_up(URL); wait_up(URL8)
        ui0 = get_ui(URL)
        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)

            def ctx(w, h, locale="pt-PT"):
                c = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale=locale, user_agent=UA)
                c.add_init_script(SENSOR)
                pg = c.new_page()
                pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
                pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
                return c, pg

            def audit(pg, tag, scope="body", primary=(), no_scroll=None, dial=None, bounds="move", editor=False, overlap=True):
                r = pg.evaluate(AUDIT_JS, {"scope": scope, "primary": list(primary), "noScroll": no_scroll, "dial": dial, "bounds": bounds, "editor": editor, "overlap": overlap})
                ok(f"{tag}: no overlapping controls/hints ({r['n']} checked)", not r["overlaps"], "; ".join(r["overlaps"][:4]))
                ok(f"{tag}: main controls fully inside the visible area", not r["off"] and not r["missing"], "; ".join((r["off"] + r["missing"])[:4]))
                ok(f"{tag}: touch targets >= 40 px, arc usable", not r["small"], "; ".join(r["small"][:4]))
                if no_scroll is not None or r["scroll"]: ok(f"{tag}: no scrolling needed", not r["scroll"], "; ".join(r["scroll"]))
                return r

            def settle(pg, ms=450): pg.wait_for_timeout(ms)

            def open_more(pg):
                if not pg.locator("body.more").count(): pg.click(".servo.active .moretg"); settle(pg, 250)

            def close_more(pg):
                if pg.locator("body.more").count(): pg.click(".servo.active .moretg"); settle(pg, 250)

            def run_size(w, h, url=URL, locale="pt-PT", tag_extra="", many=False):
                tag = f"{w}x{h}{tag_extra}"
                sh = out and (w, h) in SHOT_SIZES and not many and locale == "pt-PT"
                c, pg = ctx(w, h, locale)
                pg.goto(url); pg.wait_for_selector(".servo.active .dial"); settle(pg, 700)
                ok(f"{tag}: user agent is Chrome on Android 9", "Android 9" in pg.evaluate("navigator.userAgent") and pg.evaluate("matchMedia('(pointer:coarse)').matches"))
                tall = h >= 800 and w < h
                # --- Move, first use (hint on, servo holding)
                nser = 8 if many else 4
                move = [[".servo.active .hold", 2, True], ["#picker button", nser, 36 if many else True], [".servo.active .pts .pt", 2, True], [".servo.active .moretg", 1, True]]
                audit(pg, f"{tag} Move", primary=move + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                if not (w > h or many): ok(f"{tag} Move: the first-use hint is shown (and the overlap check above covers it)", pg.locator(".servo.active .coach").is_visible())
                if sh: pg.screenshot(path=shot(f"mover-{w}x{h}"))
                if many:                                         # second servo too (the chip row is two lines of chips)
                    pg.click("#picker [data-p='5']"); settle(pg, 300)
                    audit(pg, f"{tag} Move servo 6", primary=move + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                    c.close(); return
                # --- Move, servo released (the state of the phone in the field: "Solto")
                cmd(url, "solta todos"); settle(pg, 1400)
                ok(f"{tag} Move released: shows the released note", pg.locator(".servo.active .loose-note").is_visible())
                audit(pg, f"{tag} Move released", primary=move + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                if sh: pg.screenshot(path=shot(f"mover-solto-{w}x{h}"))
                cmd(url, "1 72"); settle(pg, 800)
                # --- the More page
                open_more(pg)
                audit(pg, f"{tag} More", primary=MORE + DOCK)
                if sh: pg.screenshot(path=shot(f"mais-{w}x{h}"))
                close_more(pg)
                # --- Set-limits wizard
                open_more(pg) if not pg.locator(".servo.active .limrow [data-a=wiz]").is_visible() else None
                pg.locator(".servo.active .limrow [data-a=wiz]").click(); settle(pg, 500)
                ok(f"{tag} wizard: started", pg.locator("body.wizing").count() == 1)
                pg.wait_for_timeout(2600)                         # the toast of the first step is gone
                audit(pg, f"{tag} wizard step 1", primary=WIZ1 + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                if sh: pg.screenshot(path=shot(f"limites-passo1-{w}x{h}"))
                pg.click("[data-a=wizmark]"); settle(pg, 400)
                ok(f"{tag} wizard: step 2", pg.locator(".servo.active[data-wstep='2']").count() == 1)
                audit(pg, f"{tag} wizard step 2", primary=WIZ1 + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                cmd(url, "1 130"); settle(pg, 2200)
                pg.click("[data-a=wizmark]"); settle(pg, 500)
                ok(f"{tag} wizard: step 3", pg.locator(".servo.active[data-wstep='3']").count() == 1)
                pg.wait_for_timeout(2600)
                audit(pg, f"{tag} wizard step 3", primary=WIZ3 + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                if sh: pg.screenshot(path=shot(f"limites-passo3-{w}x{h}"))
                pg.click("[data-a=wizdone]"); settle(pg, 300)
                post_ui(url, ui0); cmd(url, "lim 1 20 150"); cmd(url, "1 72")
                # --- Control, tilt controller (default of the 4-DOF arm)
                pg.reload(); pg.wait_for_selector(".servo.active .dial"); settle(pg, 700)
                pg.click("#tab-pad"); settle(pg, 700)
                ok(f"{tag} Control: tilt controller on screen", pg.locator("#v-pad.tilt #bubbleSvg").is_visible())
                audit(pg, f"{tag} Control (tilt)", scope="#v-pad", primary=PAD_TILT, bounds="pad")
                if sh: pg.screenshot(path=shot(f"comando-{w}x{h}"))
                # --- Control, joint by joint
                pg.click("#padMapBtn"); settle(pg, 300); pg.click("#mapEditor [data-ctl='juntas']"); settle(pg, 300)
                if sh: pg.screenshot(path=shot(f"comando-mapeamento-{w}x{h}"))
                audit(pg, f"{tag} Control mapping editor", scope="#mapEditor", primary=[], bounds="pad", editor=True)
                pg.click("#mapDone"); settle(pg, 400)
                audit(pg, f"{tag} Control (joint by joint)", scope="#v-pad", primary=PAD_JUNTAS, bounds="pad")
                if sh: pg.screenshot(path=shot(f"comando-juntas-{w}x{h}"))
                pg.click("#padBack"); settle(pg, 300)
                post_ui(url, ui0)
                # --- Poses + Configure: nothing sideways, the controls inside the width
                pg.click("#tab-poses"); settle(pg, 400)
                audit(pg, f"{tag} Poses", primary=[["#poseName", 1, False, "w"], ["#poseForm .btn", 1, True, "w"]] + DOCK, bounds="pad", overlap=False)
                pg.click("#cfgBtn"); settle(pg, 500)
                audit(pg, f"{tag} Configure", primary=[], bounds="pad", overlap=False)
                c.close()

            def state(url=URL): return json.loads(urllib.request.urlopen(url + "api/state").read())["s"]

            def run_recovery(w, h):
                """the author's stuck shoulder: inverted with limits 125-177 and no way out. The page must say so in plain words and offer 0-180."""
                tag = f"{w}x{h} recovery"
                c, pg = ctx(w, h)
                ui = json.loads(ui0); ui.get("pontos", {}).pop("1", None); post_ui(URL, json.dumps(ui).encode())
                cmd(URL, "inv 1 1"); cmd(URL, "lim 1 125 177"); cmd(URL, "1 177"); time.sleep(0.5)
                pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); settle(pg, 900)
                txt = pg.inner_text(".servo.active .limline .lt")
                ok(f"{tag}: the limits and the swapped direction are written in plain words ({txt!r})", "125°–177°" in txt and "sentido trocado" in txt)
                ok(f"{tag}: «Repor 0–180» is on the first page", pg.locator(".servo.active .limfix").is_visible())
                audit(pg, f"{tag} Move", primary=[[".servo.active .hold", 2, True], [".servo.active .limfix", 1, 34], [".servo.active .pts .pt", 1, True]] + DOCK, no_scroll="#v-move", dial=".servo.active .dial")
                if out and (w, h) in SHOT_SIZES: pg.screenshot(path=shot(f"limites-presos-{w}x{h}"))
                pg.click(".servo.active .limfix"); settle(pg, 900)
                s0 = state()[0]
                ok(f"{tag}: «Repor 0–180» takes the firmware to 0-180 ({s0['mn']}-{s0['mx']})", (s0["mn"], s0["mx"]) == (0, 180))
                ok(f"{tag}: and the page says so", "Sem limites" in pg.inner_text(".servo.active .limline .lt"))
                # the swap explains itself and the servo stays where it is
                t_before = state()[0]["a"]
                open_more(pg); pg.click(".servo.active .flipbtn"); settle(pg, 500)
                ok(f"{tag}: swapping the direction says the servo did not move and how the angle changes", "não se mexeu" in pg.inner_text("#toast") and "para" in pg.inner_text("#toast"), pg.inner_text("#toast"))
                time.sleep(0.4)
                ok(f"{tag}: ... and the direction is shown as normal again", "sentido trocado" not in pg.inner_text(".servo.active .limline .lt") or state()[0]["inv"])
                close_more(pg)
                # the wizard lifts the limits while it runs (so the servo can go beyond the old ones) and gives them back on cancel
                post_ui(URL, json.dumps(ui).encode())                     # the reset above also wrote points: start again without them
                cmd(URL, "inv 1 1"); cmd(URL, "lim 1 125 177"); cmd(URL, "1 177"); time.sleep(0.6); pg.reload(); pg.wait_for_selector(".servo.active .dial"); settle(pg, 900)
                open_more(pg); pg.locator(".servo.active .limrow [data-a=wiz]").click(); settle(pg, 900)
                s1 = state()[0]
                ok(f"{tag}: the wizard lifts the old limits at once ({s1['mn']}-{s1['mx']})", (s1["mn"], s1["mx"]) == (0, 180))
                cmd(URL, "1 100"); time.sleep(0.8)
                ok(f"{tag}: ... so the servo can be taken beyond them (100 < 125)", state()[0]["t"] == 100)
                pg.wait_for_timeout(2500); pg.click("[data-a=wizcancel]"); settle(pg, 900)
                s2 = state()[0]
                ok(f"{tag}: cancelling gives the previous limits back ({s2['mn']}-{s2['mx']})", (s2["mn"], s2["mx"]) == (125, 177))
                # with points: the reset widens the two ends and keeps the points in between
                post_ui(URL, ui0); cmd(URL, "inv 1 0"); cmd(URL, "lim 1 20 150"); time.sleep(0.4)
                pg.reload(); pg.wait_for_selector(".servo.active .dial"); settle(pg, 900)
                pg.click(".servo.active .limfix"); settle(pg, 1000)
                pts = json.loads(get_ui(URL)).get("pontos", {}).get("1", []); a_ = sorted(q["a"] for q in pts)
                ok(f"{tag}: with points, the reset moves the two ends to 0 and 180 and keeps the middle ones ({a_})", a_[0] == 0 and a_[-1] == 180 and len(a_) == 4)
                s3 = state()[0]
                ok(f"{tag}: ... and the firmware follows ({s3['mn']}-{s3['mx']})", (s3["mn"], s3["mx"]) == (0, 180))
                post_ui(URL, ui0); cmd(URL, "lim 1 20 150"); cmd(URL, "1 72")
                c.close()

            for (w, h) in sizes: run_size(w, h)
            for (w, h) in ((360, 560), (720, 360)): run_recovery(w, h)
            for (w, h) in ((360, 560), (720, 360)): run_size(w, h, locale="en-GB", tag_extra=" EN")
            for (w, h) in sizes: run_size(w, h, url=URL8, tag_extra=" 8 joints", many=True)
            br.close()
    finally:
        srv1.terminate(); srv8.terminate()
    ok("no console errors/warnings", not problems, "; ".join(problems[:3]))
    bad = [n for n, c in checks if not c]
    for n, c in checks: print(("PASS " if c else "FAIL ") + n)
    print(f"\n{len(checks) - len(bad)}/{len(checks)} checks passed")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
