#!/usr/bin/env python3
"""v2.5: coupled limits (MeArm) in the app and in the mock firmware (needs `pip install playwright` and Chrome).

    python3 tests/acop_ui_test.py [--shots docs/screenshots]

Mock = a 2.5 board after its first boot: the author's calibration (13:10-55, 26:0-75, 27:5-175, 25:90-180) and his table
(10:0-75, 30:0-70, 50:10-50, 55:15-45). FAILS if:
  * the elbow's arc does not show the range the shoulder allows NOW («Limitado pelo ombro: 10–50°») or does not follow the shoulder;
  * the elbow can be dragged / pushed past that range from the app;
  * while the shoulder moves, the elbow is ever outside the range for the shoulder's angle at that moment, the shoulder gets
    blocked, or the elbow does not come back to the asked angle when the range opens again;
  * the table editor in «Mais» does not list the points or «Medir aqui» does not save the current angles;
  * the «Ponta» controller is missing for the factory arm or lets the elbow out of the coupled range.
"""
import argparse, json, pathlib, subprocess, sys, time, urllib.parse, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "mock"))
from mock_server import acop_intervalo  # noqa: E402  (same maths as src/acop.h)

PORT = 8871
URL = f"http://127.0.0.1:{PORT}/"
UA = "Mozilla/5.0 (Linux; Android 9; HUAWEI P smart) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
T0 = [(10, 0, 75), (30, 0, 70), (50, 10, 50), (55, 15, 45)]


def cmd(q): return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()
def full(): return json.loads(urllib.request.urlopen(URL + "api/state").read())
def state(): return full()["s"]


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--shots"); a = ap.parse_args()
    shots = pathlib.Path(a.shots) if a.shots else None
    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--acop", "default",
                            "--calib", "13:10-55,26:0-75,27:5-175,25:90-180"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    checks, problems = [], []
    ok = lambda n, c, d="": checks.append((n + (f"  -> {d}" if d and not c else ""), bool(c)))
    try:
        for _ in range(80):
            try: state(); break
            except Exception: time.sleep(0.1)
        # ---- firmware mirror (mock): the drag, sampled while it happens
        cmd("vel 15"); cmd("1 10"); cmd("4 70"); time.sleep(1.6)
        s = state(); ok(f"start: shoulder 10, elbow 70 ({s[0]['a']}, {s[3]['a']})", s[0]["a"] == 10 and s[3]["a"] == 70)
        cmd("1 55"); out, t0 = [], time.time()
        while time.time() - t0 < 1.6:
            s = state(); lo, hi = acop_intervalo(T0, s[0]["a"])
            if not lo <= s[3]["a"] <= hi: out.append((s[0]["a"], s[3]["a"], lo, hi))
            time.sleep(0.01)
        dt = time.time() - t0; s = state()
        ok(f"shoulder 10->55 with the elbow at 70: the elbow is never outside the allowed range ({len(out)} samples outside {out[:3]})", not out)
        ok(f"the shoulder is not blocked (arrived at {s[0]['a']}) and the elbow was dragged to 45 ({s[3]['a']})", s[0]["a"] == 55 and s[3]["a"] == 45)
        cmd("1 10"); time.sleep(1.6); s = state()
        ok(f"shoulder back to 10: the elbow returns to the asked 70 ({s[3]['a']})", s[0]["a"] == 10 and s[3]["a"] == 70)
        r = cmd("4 75"); time.sleep(0.4); cmd("1 50"); time.sleep(1.2); s = state()
        ok(f"(a) asking 75 at shoulder 50 leaves the elbow at 50 ({s[3]['a']}, target {s[3]['t']})", s[3]["a"] == 50 and s[3]["t"] == 50)
        cmd("joy 4:1"); time.sleep(0.4); cmd("joy"); s = state()
        ok(f"joy on the elbow stops at the coupled edge 50 ({s[3]['a']})", s[3]["a"] <= 50)
        cmd("4 30"); time.sleep(0.6)
        st = full()
        ok(f"/api/state carries the table and the elbow's range now ({st.get('acop')})", st.get("acop", {}).get("lo") == 10 and st["acop"]["hi"] == 50 and st["acop"]["t"][3] == [55, 15, 45])

        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)
            c = br.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="pt-PT", user_agent=UA)
            pg = c.new_page(); sent = []
            pg.on("request", lambda r: sent.append(urllib.parse.parse_qs(urllib.parse.urlparse(r.url).query).get("q", [""])[0]) if "/c?" in r.url else None)
            pg.on("pageerror", lambda e: problems.append(str(e)))
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(1200)
            pg.click("#picker [data-p='3']"); pg.wait_for_timeout(500)
            el = ".servo[data-s='3']"
            txt = (pg.text_content(f"{el} .cpl-t") or "")
            ok(f"elbow arc line: «{txt}»", txt == "Limitado pelo ombro: 10–50°")
            frac = pg.evaluate(f"""() => {{ const s = document.querySelector("{el} .dial"); return s.querySelector('.band').getTotalLength() / s.querySelector('.track').getTotalLength(); }}""")
            ok(f"the band is the allowed range 10–50 (40° of 180: {frac * 180:.1f}°)", abs(frac * 180 - 40) < 1.5)
            hatched = pg.get_attribute(f"{el} .cpl", "d") or ""
            ok(f"the part of the limits the shoulder takes away is hatched (0–10 and 50–75: {hatched.count('M')} segments)", hatched.count("M") == 2)
            if shots: pg.screenshot(path=str(shots / "mobile-cotovelo-acoplado.png"))
            # drag the knob to 70°: it must stop at 50
            box = pg.locator(f"{el} .dial").bounding_box(); k = box["width"] / 352
            import math
            x = box["x"] + (160 - 124 * math.cos(math.radians(70)) + 16) * k; y = box["y"] + (170 - 124 * math.sin(math.radians(70))) * k
            pg.mouse.click(x, y); pg.wait_for_timeout(900); s = state()
            ok(f"tapping the arc at 70° moves the elbow to 50 at most (target {s[3]['t']}, sent {[q for q in sent if q.startswith('4 ')][-1:]})", s[3]["t"] <= 50 and s[3]["a"] <= 50)
            plus = pg.inner_text(f"{el} .hold[data-h='1'] small")
            ok(f"the «Esticar» button says where it stops: «{plus}»", plus in ("até 50°", "no limite"))
            # the shoulder moves (another phone / a pose): the elbow's arc follows
            cmd("1 55"); pg.wait_for_timeout(1700)
            txt = (pg.text_content(f"{el} .cpl-t") or ""); s = state()
            ok(f"shoulder at 55: «{txt}», elbow dragged to {s[3]['a']}", txt == "Limitado pelo ombro: 15–45°" and s[3]["a"] <= 45)
            cmd("1 10"); pg.wait_for_timeout(1700)
            ok(f"shoulder at 10: «{pg.text_content(f'{el} .cpl-t')}»", (pg.text_content(f"{el} .cpl-t") or "") == "Limitado pelo ombro: 0–75°")
            ok("the shoulder's own arc has no coupling line", (pg.text_content(".servo[data-s='0'] .cpl-t") or "") == "")
            # ---- table editor in «Mais»
            cmd("1 40"); cmd("4 58"); pg.wait_for_timeout(1500)
            pg.click(f"{el} .moretg"); pg.wait_for_timeout(400)
            cal = pg.locator(f"{el} .cal")
            if not pg.locator(f"{el} .acoped").is_visible() and pg.locator(f"{el} .caltg").is_visible(): pg.click(f"{el} .caltg"); pg.wait_for_timeout(300)
            pg.locator(f"{el} .acoped").scroll_into_view_if_needed()
            rows = pg.locator(f"{el} .acoped .acrow[data-r]").count()
            ok(f"«Mais» has the table editor with the 4 measured points ({rows})", pg.locator(f"{el} .acoped").is_visible() and rows == 4)
            ok(f"the editor says the range now: «{pg.inner_text(f'{el} .acnow')}»", pg.inner_text(f"{el} .acnow") == "Agora: ombro 40° → cotovelo 5–60°")
            pg.click(f"{el} [data-a=acmeasure]"); pg.wait_for_timeout(900)
            t = full()["acop"]["t"]
            ok(f"«Medir aqui» saved the point shoulder 40 → elbow 5–58 ({t})", [40, 5, 58] in t and len(t) == 5)
            ok(f"the editor lists 5 points now ({pg.locator(f'{el} .acoped .acrow[data-r]').count()})", pg.locator(f"{el} .acoped .acrow[data-r]").count() == 5)
            if shots: pg.locator(f"{el} .acoped").screenshot(path=str(shots / "mobile-tabela-cotovelo.png"))
            # edit a value and save
            inp = pg.locator(f"{el} .acrow[data-r='2'] input[data-ac='2,2']"); inp.fill("57"); inp.press("Tab"); pg.wait_for_timeout(200)
            pg.click(f"{el} [data-a=acsave]"); pg.wait_for_timeout(800)
            ok(f"editing a max and «Guardar tabela» saves it ({full()['acop']['t'][2]})", full()["acop"]["t"][2] == [40, 5, 57])
            pg.click(f"{el} [data-a=acreset]"); pg.wait_for_timeout(800)
            ok(f"«Repor a tabela medida» restores the author's 4 points ({full()['acop']['t']})", full()["acop"]["t"] == [list(r) for r in T0])
            sw = pg.locator(f"{el} input[data-acp]"); sw.evaluate("e => e.click()"); pg.wait_for_timeout(900)
            ok(f"«Suspender» pauses the table on the board (on={full()['acop']['on']}) and the arc stops showing it", full()["acop"]["on"] is False and (pg.text_content(f"{el} .cpl-t") or "") == "")
            sw.evaluate("e => e.click()"); pg.wait_for_timeout(900)
            ok("switching it off brings the table back", full()["acop"]["on"] is True)
            pg.click(f"{el} .moretg"); pg.wait_for_timeout(300)
            # ---- «Ponta» on the Control tab
            cmd("vel 15"); cmd("1 52"); cmd("4 14"); cmd("3 90"); cmd("2 120"); pg.wait_for_timeout(1500)
            pg.click("#tab-pad"); pg.wait_for_timeout(700); pg.click("#padMapBtn"); pg.wait_for_timeout(400)
            has = pg.locator("#mapCtl [data-ctl=ik]").count() == 1
            ok(f"Control → Mapping offers «{pg.inner_text('#mapCtl [data-ctl=ik]') if has else '-'}»", has and pg.inner_text("#mapCtl [data-ctl=ik]") == "Ponta (cartesiano)")
            if has:
                pg.click("#mapCtl [data-ctl=ik]"); pg.wait_for_timeout(300); pg.click("#mapDone"); pg.wait_for_timeout(500)
                bb = pg.locator("#stickL .base").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
                pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx, cy - bb["height"] * 0.45, steps=4)
                out, seen, t0 = [], [], time.time()
                while time.time() - t0 < 2.0:
                    s = state(); lo, hi = acop_intervalo(T0, s[0]["a"]); seen.append((s[0]["a"], s[3]["a"]))
                    if not lo <= s[3]["a"] <= hi: out.append((s[0]["a"], s[3]["a"], lo, hi))
                    time.sleep(0.02)
                pg.mouse.up(); pg.wait_for_timeout(600)
                ok(f"Ponta, stick forward: the arm moves ({seen[0]} -> {seen[-1]})", seen[-1] != seen[0])
                ok(f"Ponta, stick forward: the elbow stays inside the coupled range ({len(out)} samples outside {out[:3]})", not out)
                ok(f"Ponta, stick forward: the shoulder goes forward (down) and the elbow follows the edge ({seen[0]} -> {seen[-1]})", seen[-1][0] < seen[0][0] and seen[-1][1] <= seen[0][1])
                if shots: pg.screenshot(path=str(shots / "mobile-comando-ponta.png"))
            br.close()
    finally:
        srv.terminate()
    for n, c in checks: print(("PASS " if c else "FAIL ") + n)
    for e in problems: print("PAGE ERROR " + e)
    bad = [n for n, c in checks if not c]
    print(f"{len(checks)} checks, {len(bad)} failed, {len(problems)} page errors")
    return 1 if bad or problems else 0


if __name__ == "__main__":
    sys.exit(main())
