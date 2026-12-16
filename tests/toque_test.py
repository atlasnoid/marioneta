#!/usr/bin/env python3
"""2.5.2 «Toque» controller on plain http (no sensors): needs `pip install playwright` and Chrome.

    python3 tests/toque_test.py

Insecure context is simulated (isSecureContext=false), phone sideways. Checks: Control opens in Toque (not tilt) with the
left 2D stick, the right vertical stick and the two big gripper buttons; left stick X = base, Y = shoulder, right stick Y = elbow,
all three at the same time (multitouch); speed grows with the deflection; releasing stops; Open / Close hold; a servo released by
the board is re-engaged where it was on the first deflection; touch targets ≥ 56 px; touch-action none; no page errors.
"""
import json, pathlib, subprocess, sys, time, urllib.parse, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8881
URL = f"http://127.0.0.1:{PORT}/"
UA = "Mozilla/5.0 (Linux; Android 15; SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"


def cmd(q): return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()
def st(): return json.loads(urllib.request.urlopen(URL + "api/state").read())["s"]
def tg(): return [s["t"] for s in st()]


def main():
    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--demo"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    checks, problems, consoles = [], [], []
    ok = lambda n, c, d="": checks.append((n + (f"  -> {d}" if d and not c else ""), bool(c)))
    try:
        for _ in range(80):
            try: st(); break
            except Exception: time.sleep(0.1)
        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)
            c = br.new_context(viewport={"width": 780, "height": 360}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="pt-PT", user_agent=UA)
            c.add_init_script("Object.defineProperty(window,'isSecureContext',{value:false})")
            pg = c.new_page()
            pg.on("pageerror", lambda e: problems.append(str(e)))
            pg.on("console", lambda m: consoles.append(m.text) if m.type in ("error", "warning") else None)
            cmd("vel 15"); cmd("lim 1 0 180"); cmd("lim 2 0 180"); cmd("lim 3 0 180"); cmd("lim 4 0 180")
            for n, a in ((1, 60), (2, 100), (3, 90), (4, 60)): cmd(f"{n} {a}")
            time.sleep(1.5)
            pg.goto(URL); pg.wait_for_selector(".servo .dial"); pg.wait_for_timeout(800)
            pg.click("#tab-pad"); pg.wait_for_timeout(900)
            cls = pg.evaluate("document.querySelector('#v-pad').className")
            ok(f"insecure http: Control opens in Toque, not tilt ({cls})", "toque" in cls and "tilt" not in cls.split())
            ok("no tilt panel, no «needs https» block", not pg.locator("#tiltPanel").is_visible())
            ok("the two gripper buttons say «Abrir garra» / «Fechar garra»", pg.inner_text('.grip[data-g="1"] b').strip() == "Abrir garra" and pg.inner_text('.grip[data-g="-1"] b').strip() == "Fechar garra",
               pg.inner_text('.grip[data-g="1"] b') + "/" + pg.inner_text('.grip[data-g="-1"] b'))
            for sel, name in (('.grip[data-g="1"]', "Open"), ('.grip[data-g="-1"]', "Close"), ("#stickL .base", "left stick"), ("#stickR .base", "right stick")):
                bb = pg.locator(sel).bounding_box()
                if bb is None: ok(f"{name}: visible", False, sel); continue
                ok(f"{name}: touch target ≥ 56 px ({bb['width']:.0f}×{bb['height']:.0f})", bb["width"] >= 56 and bb["height"] >= 56)
            ok("touch-action: none on the pad and the sticks", pg.evaluate("[document.querySelector('#v-pad'),document.querySelector('#stickL .base'),document.querySelector('#stickR .base')].every(e=>getComputedStyle(e).touchAction==='none')"))
            cap = pg.inner_text("#stickL .cap") + " | " + pg.inner_text("#stickR .cap")
            ok(f"captions: left = Base ↔ + Ombro ↕, right = Cotovelo ↕ ({cap!r})", "Base" in cap and "Ombro" in cap and "Cotovelo" in cap)

            def geom(sel):
                b = pg.locator(sel).bounding_box(); return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2, b["width"] / 2, b["height"] / 2
            def down(sel, pid, fx, fy):
                cx, cy, rx, ry = geom(sel)
                pg.locator(sel).dispatch_event("pointerdown", {"pointerId": pid, "isPrimary": pid == 11, "button": 0, "pointerType": "touch", "clientX": cx + fx * rx * 0.8, "clientY": cy - fy * ry * 0.8})
            def move(sel, pid, fx, fy):
                cx, cy, rx, ry = geom(sel)
                pg.locator(sel).dispatch_event("pointermove", {"pointerId": pid, "isPrimary": pid == 11, "pointerType": "touch", "clientX": cx + fx * rx * 0.8, "clientY": cy - fy * ry * 0.8})
            def up(sel, pid):
                pg.locator(sel).dispatch_event("pointerup", {"pointerId": pid, "isPrimary": pid == 11, "pointerType": "touch"})

            # all three at once: left stick up-right, right stick up
            b0 = tg()
            down("#stickL .base", 11, 1.0, 1.0); down("#stickR .base", 12, 0, 1.0); pg.wait_for_timeout(900)
            b1 = tg()
            ok(f"left stick → (base, shoulder) and right stick (elbow) move together: shoulder {b0[0]}→{b1[0]}, base {b0[2]}→{b1[2]}, elbow {b0[3]}→{b1[3]}",
               b1[0] > b0[0] + 3 and b1[2] > b0[2] + 3 and b1[3] > b0[3] + 3)
            ok("the gripper did not move", b1[1] == b0[1], str(b1))
            up("#stickL .base", 11); up("#stickR .base", 12); pg.wait_for_timeout(900)
            b2 = tg(); pg.wait_for_timeout(600); b3 = tg()
            ok(f"releasing the sticks stops everything ({b2} → {b3})", b2 == b3)
            # opposite directions
            down("#stickL .base", 11, -1.0, -1.0); pg.wait_for_timeout(700); b4 = tg(); up("#stickL .base", 11); pg.wait_for_timeout(500)
            ok(f"left stick down-left goes the other way: shoulder {b3[0]}→{b4[0]}, base {b3[2]}→{b4[2]}", b4[0] < b3[0] - 2 and b4[2] < b3[2] - 2)
            # proportional
            cmd("1 60"); cmd("3 90"); pg.wait_for_timeout(600)
            a0 = tg(); down("#stickL .base", 11, 0, 0.3); pg.wait_for_timeout(800); a1 = tg(); up("#stickL .base", 11); pg.wait_for_timeout(500)
            cmd("1 60"); pg.wait_for_timeout(600)
            a2 = tg(); down("#stickL .base", 11, 0, 1.0); pg.wait_for_timeout(800); a3 = tg(); up("#stickL .base", 11); pg.wait_for_timeout(500)
            small, big = a1[0] - a0[0], a3[0] - a2[0]
            ok(f"speed grows with the deflection (30 %: {small}°, 100 %: {big}° in 0.8 s)", 0 < small < big)
            # gripper hold
            g0 = tg()[1]
            pg.locator('.grip[data-g="1"]').dispatch_event("pointerdown", {"pointerId": 21, "isPrimary": True, "button": 0}); pg.wait_for_timeout(800)
            g1 = tg()[1]; pg.locator('.grip[data-g="1"]').dispatch_event("pointerup", {"pointerId": 21, "isPrimary": True}); pg.wait_for_timeout(600); g2 = tg()[1]; pg.wait_for_timeout(500); g3 = tg()[1]
            ok(f"hold «Abrir garra» opens ({g0}→{g1}) and it stops where released ({g2}→{g3})", g1 > g0 + 3 and g2 == g3)
            pg.locator('.grip[data-g="-1"]').dispatch_event("pointerdown", {"pointerId": 22, "isPrimary": True, "button": 0}); pg.wait_for_timeout(800)
            g4 = tg()[1]; pg.locator('.grip[data-g="-1"]').dispatch_event("pointerup", {"pointerId": 22, "isPrimary": True}); pg.wait_for_timeout(400)
            ok(f"hold «Fechar garra» closes ({g3}→{g4})", g4 < g3 - 3)
            # directions are the board's logical ones: the same after `inv`
            cmd("inv 3 1"); cmd("3 90"); pg.wait_for_timeout(700); i0 = tg()[2]
            down("#stickL .base", 11, 1.0, 0); pg.wait_for_timeout(700); i1 = tg()[2]; up("#stickL .base", 11); pg.wait_for_timeout(400)
            ok(f"with the base direction swapped on the board, stick right still raises its logical angle ({i0}→{i1})", i1 > i0 + 3)
            cmd("inv 3 0")
            # re-engage after the board released it (autosolta)
            cmd("1 60"); pg.wait_for_timeout(500); cmd("solta 1"); pg.wait_for_timeout(900)
            ok("shoulder released by the board", st()[0]["on"] is False)
            down("#stickL .base", 11, 0, 1.0); pg.wait_for_timeout(1800); r1 = st()[0]
            up("#stickL .base", 11); pg.wait_for_timeout(400)
            ok(f"stick up re-engages the released shoulder where it was and moves it (on={r1['on']}, t={r1['t']})", r1["on"] and r1["t"] > 60)
            # fresh page (never seen engaged): a released servo is NOT engaged by the stick
            cmd("solta todos"); pg.wait_for_timeout(600)
            pg.reload(); pg.wait_for_selector(".servo .dial"); pg.click("#tab-pad"); pg.wait_for_timeout(900)
            down("#stickL .base", 11, 0, 1.0); pg.wait_for_timeout(1200); up("#stickL .base", 11)
            ok("a freshly opened pad does not engage servos that were never seen engaged", not any(s["on"] for s in st()), str([s["on"] for s in st()]))
            # mapping editor lists the five controls and the controller
            pg.click("#padMapBtn"); pg.wait_for_timeout(400)
            rows = pg.locator("#mapEditor .maprow").count()
            ok(f"mapping editor: Toque has 5 rows ({rows}) and the controller switch", rows == 5 and pg.locator("#mapEditor [data-ctl='toque'][aria-pressed='true']").count() == 1)
            c.close(); br.close()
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
