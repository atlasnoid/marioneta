#!/usr/bin/env python3
"""v2.4: the board is the source of truth (needs `pip install playwright` and Chrome).

    python3 tests/truth_test.py

FAILS if:
  * opening the app sends `lim` or `inv` (or any other command) to the board on its own, even when the saved points
    (profile extras on /ui) disagree with the board's limits — the bug that locked the shoulder at inv=1, 125–177;
  * the page does not show the board's limits and direction after opening;
  * the calibration page's stops (Preferences «calib», simulated by the mock's `_calib`) are not respected:
    «Reset» goes to the calibrated range, not past it; the wizard lifts the limits only up to the stops;
  * the spring buttons do not follow tap = 1°, hold = continuous `joy`, release = `joy` stop.
"""
import json, pathlib, subprocess, sys, time, urllib.parse, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8861
URL = f"http://127.0.0.1:{PORT}/"
UA = "Mozilla/5.0 (Linux; Android 9; HUAWEI P smart) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"


def cmd(q): return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()
def state(): return json.loads(urllib.request.urlopen(URL + "api/state").read())["s"]
def get_ui(): return json.loads(urllib.request.urlopen(URL + "ui").read())
def post_ui(d): urllib.request.urlopen(urllib.request.Request(URL + "ui", data=json.dumps(d).encode(), method="POST")).read()


def main():
    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--demo"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    checks, problems = [], []
    ok = lambda n, c, d="": checks.append((n + (f"  -> {d}" if d and not c else ""), bool(c)))
    try:
        for _ in range(80):
            try: state(); break
            except Exception: time.sleep(0.1)
        with sync_playwright() as p:
            try: br = p.chromium.launch(channel="chrome", headless=True)
            except Exception: br = p.chromium.launch(headless=True)

            def page(w=360, h=640):
                c = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="pt-PT", user_agent=UA)
                pg = c.new_page(); sent = []
                pg.on("request", lambda r: sent.append(urllib.parse.parse_qs(urllib.parse.urlparse(r.url).query).get("q", [""])[0]) if "/c?" in r.url else None)
                pg.on("pageerror", lambda e: problems.append(str(e)))
                return c, pg, sent

            # ---- 1. the shoulder as found: inverted, 125–177, while the saved points say 20…150
            ui = get_ui(); ui.setdefault("pontos", {})["1"] = [{"n": "Em baixo", "a": 20}, {"n": "Meio", "a": 80}, {"n": "Em cima", "a": 150}]; post_ui(ui)
            cmd("inv 1 1"); cmd("lim 1 125 177"); cmd("inv 2 0"); cmd("lim 2 0 180"); time.sleep(0.3)
            before = state()
            c, pg, sent = page()
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(3500)
            auto = [q for q in sent if q]
            ok(f"opening the app sends no command to the board ({auto})", not auto)
            after = state()
            ok(f"the board keeps its limits and direction (125–177 inv: {after[0]['mn']}–{after[0]['mx']} inv={after[0]['inv']})",
               [(s["mn"], s["mx"], s["inv"]) for s in after] == [(s["mn"], s["mx"], s["inv"]) for s in before])
            lt = pg.inner_text(".servo.active .limline .lt")
            ok(f"the page shows the board's limits and direction ({lt!r})", "125°–177°" in lt and "sentido trocado" in lt)
            ok("the /ui points were not rewritten by opening the page", [q["a"] for q in get_ui()["pontos"]["1"]] == [20, 80, 150])
            pts = pg.locator(".servo.active .pts .pt:not(.add) small").all_inner_texts()
            ok(f"the point chips follow the board (ends 125 and 177, the middle one outside is dropped: {pts})", pts[:1] == ["125°"] and pts[-1:] == ["177°"] and len(pts) == 2)
            # the board changes underneath (another tool): the page follows, still without sending anything
            sent.clear(); cmd("lim 1 130 170"); pg.wait_for_timeout(1500)
            ok("a change made elsewhere shows up without the app sending anything back", "130°–170°" in pg.inner_text(".servo.active .limline .lt") and not [q for q in sent if q])
            # moving is explicit: one tap = one degree, nothing else
            sent.clear(); t0 = state()[0]["t"]
            pg.locator(".servo.active .hold[data-h='1']").tap(); pg.wait_for_timeout(800)
            ok(f"a tap on the spring button moves 1° ({t0} -> {state()[0]['t']}; sent {sent})", state()[0]["t"] == min(t0 + 1, 170) and not any(q.startswith(("lim", "inv")) for q in sent))
            c.close()

            # ---- 2. spring buttons: hold = continuous joy, release = stop where it is
            cmd("inv 1 0"); cmd("lim 1 0 180"); cmd("1 90"); time.sleep(1.5)
            c, pg, sent = page()
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(1200)
            b = pg.locator(".servo.active .hold[data-h='1']").bounding_box()
            pg.mouse.move(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2); sent.clear()
            pg.mouse.down(); pg.wait_for_timeout(1400)
            mid = state()[0]["t"]; joys = [q for q in sent if q.startswith("joy 1:")]
            ok(f"holding sends repeated joy (keep-alive) and the servo keeps moving ({len(joys)} joy, 90 -> {mid})", len(joys) >= 3 and mid > 95)
            pg.mouse.up(); pg.wait_for_timeout(300); a1 = state()[0]["t"]; pg.wait_for_timeout(900); a2 = state()[0]["t"]
            ok(f"releasing sends `joy` and the servo stops where it is ({a1} -> {a2})", "joy" in sent and a1 == a2)
            c.close()

            # ---- 3. the calibration page's stops: shoulder 20–150 physical
            post_ui({k: v for k, v in get_ui().items() if k != "pontos"})
            cmd("_calib 13 20 150"); cmd("lim 1 0 180"); time.sleep(0.2)
            s0 = state()[0]
            ok(f"`lim 1 0 180` cannot go past the calibrated stops ({s0['mn']}–{s0['mx']})", (s0["mn"], s0["mx"]) == (20, 150) and (s0["cmn"], s0["cmx"]) == (20, 150))
            cmd("inv 1 1"); s0 = state()[0]
            ok(f"reversed, the stops are mirrored in the logical frame ({s0['cmn']}–{s0['cmx']}, limits {s0['mn']}–{s0['mx']})", (s0["cmn"], s0["cmx"]) == (30, 160) and (s0["mn"], s0["mx"]) == (30, 160))
            cmd("inv 1 0"); cmd("lim 1 60 100"); cmd("1 80"); time.sleep(0.8)
            c, pg, sent = page()
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(1200)
            lt = pg.inner_text(".servo.active .limline .lt"); fx = pg.inner_text(".servo.active .limfix")
            ok(f"the page says the limits and the calibrated range ({lt!r}, button {fx!r})", "60°–100°" in lt and "calibrado 20°–150°" in lt and fx == "Repor 20–150")
            pg.click(".servo.active .limfix"); pg.wait_for_timeout(900); s0 = state()[0]
            ok(f"«Repor» goes back to the calibrated range, not 0–180 ({s0['mn']}–{s0['mx']})", (s0["mn"], s0["mx"]) == (20, 150))
            cmd("lim 1 60 100"); pg.wait_for_timeout(1200)
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(250); pg.locator(".servo.active .limrow [data-a=wiz]").click(); pg.wait_for_timeout(900); s0 = state()[0]
            ok(f"the wizard lifts the limits up to the stops while it runs ({s0['mn']}–{s0['mx']})", (s0["mn"], s0["mx"]) == (20, 150))
            pg.wait_for_timeout(2500); pg.click("[data-a=wizcancel]"); pg.wait_for_timeout(900); s0 = state()[0]
            ok(f"cancelling the wizard gives the previous limits back ({s0['mn']}–{s0['mx']})", (s0["mn"], s0["mx"]) == (60, 100))
            c.close(); br.close()
    finally:
        srv.terminate()
    ok("no page errors", not problems, "; ".join(problems[:3]))
    bad = [n for n, c in checks if not c]
    for n, c in checks: print(("PASS " if c else "FAIL ") + n)
    print(f"\n{len(checks) - len(bad)}/{len(checks)} checks passed")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
