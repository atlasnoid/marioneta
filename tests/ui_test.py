#!/usr/bin/env python3
"""UI smoke test + screenshots against the mock server (needs `pip install playwright` and Chrome).

    python3 tests/ui_test.py                    # test only
    python3 tests/ui_test.py --shots docs/screenshots --prefix v1

Fails if the browser console prints any error/warning or a request fails.
"""
import argparse, pathlib, subprocess, sys, time, urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8765
URL = f"http://127.0.0.1:{PORT}/"


def wait_up():
    for _ in range(50):
        try:
            urllib.request.urlopen(URL + "api/state", timeout=0.5).read(); return
        except Exception:
            time.sleep(0.1)
    raise SystemExit("mock did not start")


def cmd(q):
    return urllib.request.urlopen(URL + "c?q=" + urllib.parse.quote(q)).read().decode()


import urllib.parse, json  # noqa: E402


def use_juntas(pg):
    """The 4-DOF demo robot defaults to the tilt controller; these older checks are about the joint-by-joint pad."""
    pg.click("#padMapBtn"); pg.wait_for_timeout(250)
    pg.click("#mapEditor [data-ctl='juntas']"); pg.wait_for_timeout(300)
    pg.click("#mapDone"); pg.wait_for_timeout(300)


def post_ui(raw):
    urllib.request.urlopen(urllib.request.Request(URL + "ui", data=raw, method="POST")).read()


def hold(pg, sel, ms):
    """press and hold a spring button for ms, then release (synthetic pointer events: works with has_touch)."""
    loc = pg.locator(sel)
    loc.dispatch_event("pointerdown", {"pointerId": 9, "isPrimary": True, "button": 0})
    pg.wait_for_timeout(ms)
    return loc


def release(pg, loc):
    loc.dispatch_event("pointerup", {"pointerId": 9, "isPrimary": True})


def shot(out, prefix, name):
    return str(out / (f"{prefix}-{name}.png" if prefix else f"{name}.png"))


def state():
    return json.loads(urllib.request.urlopen(URL + "api/state").read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots")
    ap.add_argument("--prefix", default="v1")
    ap.add_argument("--lang", default="pt")
    a = ap.parse_args()
    out = pathlib.Path(a.shots) if a.shots else None
    if out: out.mkdir(parents=True, exist_ok=True)

    srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--demo"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    problems, checks = [], []
    try:
        wait_up()
        with sync_playwright() as p:
            try:
                br = p.chromium.launch(channel="chrome", headless=True)
            except Exception:
                br = p.chromium.launch(headless=True)

            def ctx(w, h, mobile):
                c = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if mobile else 1,
                                   is_mobile=mobile, has_touch=mobile, locale="pt-PT" if a.lang == "pt" else "en-GB",
                                   color_scheme="light")
                pg = c.new_page()
                pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
                pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
                pg.on("requestfailed", lambda r: problems.append(f"requestfailed: {r.url}"))
                pg.on("response", lambda r: problems.append(f"http {r.status}: {r.url}") if r.status >= 400 else None)
                return c, pg

            # ---------- phone ----------
            c, pg = ctx(390, 844, True)
            pg.goto(URL); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(500)
            checks.append(("connection pill says online", "Online" in pg.inner_text("#conn")))
            if out: pg.screenshot(path=shot(out, a.prefix, f"mobile-move"))
            # v4: everything needed to MOVE a servo and see its limits is above the fold (390x844: the bottom bar starts at ~763)
            fold = pg.evaluate("""() => { const b = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
              return { dock: b('.dock').top, name: b('.servo.active .s-name').bottom, dial: b('.servo.active .dial').bottom, holds: b('.servo.active .holds').bottom, pts: b('.servo.active .pts').bottom, lim: b('.servo.active .limrow').bottom }; }""")
            checks.append((f"v4: name, angle, the two buttons, the points and the limits all above the fold (limits end at {fold['lim']:.0f} < bar at {fold['dock']:.0f})", fold["lim"] < fold["dock"] - 6))
            lab = pg.locator(".servo.active .hold b").all_inner_texts()
            checks.append((f"v4: the buttons say what they do, not +/- ({lab})", lab == ["Baixar", "Subir"]))
            checks.append(("v4: first-use hint is shown", pg.locator(".servo.active .coach").is_visible() and "segura" in pg.inner_text(".servo.active .coach")))
            checks.append(("v6: the photo is not on the first page of a phone (arc and buttons come first)", pg.locator("#photoStrip").is_hidden()))
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            checks.append(("v4: on the More page the photo is a small collapsed row", pg.locator("#photoStrip .ph").is_hidden() and pg.locator("#photoStrip .ph-toggle").is_visible()))
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mover-primeira-vez"))

            # tap +10 on servo 1
            before = state()["s"][0]["t"]
            pg.click(".servo.active .key[data-d='10']"); pg.wait_for_timeout(300)
            checks.append(("+10 moves servo 1", state()["s"][0]["t"] == before + 10))
            checks.append(("v4: hint goes away after the first move", pg.locator(".servo.active .coach").is_hidden()))
            # short tap on a spring button = 1 degree
            b1 = state()["s"][0]["t"]
            pg.click(".servo.active .hold[data-h='1']"); pg.wait_for_timeout(300)
            checks.append(("v4: short tap on «Subir» = +1°", state()["s"][0]["t"] == b1 + 1))
            # holding «Subir» moves continuously and stops exactly where released
            cmd("1 60"); pg.wait_for_timeout(800)
            t0 = state()["s"][0]["t"]
            loc = hold(pg, ".servo.active .hold[data-h='1']", 1000)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mover-subir"))
            mid = state()["s"][0]["t"]
            checks.append(("v4: holding «Subir» is held visually (accent)", "down" in (loc.get_attribute("class") or "")))
            release(pg, loc); pg.wait_for_timeout(500)
            t1 = state()["s"][0]
            pg.wait_for_timeout(600); t2 = state()["s"][0]
            checks.append((f"v4: holding «Subir» raises it continuously ({t0}° -> {mid}° -> {t1['t']}°)", mid > t0 + 8 and t1["t"] > mid - 1))
            checks.append(("v4: release stops exactly there (no creep)", t2["t"] == t1["t"] and t2["a"] == t2["t"]))
            # the hard limit holds against the spring button
            cmd("1 145"); pg.wait_for_timeout(500)
            loc = hold(pg, ".servo.active .hold[data-h='1']", 1500); release(pg, loc); pg.wait_for_timeout(500)
            checks.append(("v4: the spring button stops at the hard limit (150°)", state()["s"][0]["t"] == 150))
            checks.append(("v4: the button then says it is at the limit", "limite" in pg.inner_text(".servo.active .hold[data-h='1'] small")))
            # drag the dial
            box = pg.locator(".servo.active .dial").bounding_box()
            pg.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.3)
            pg.mouse.down(); pg.mouse.move(box["x"] + box["width"] * 0.82, box["y"] + box["height"] * 0.55, steps=6); pg.mouse.up()
            pg.wait_for_timeout(300)
            t = state()["s"][0]["t"]
            checks.append((f"drag respects the max limit (<=150, got {t})", 100 < t <= 150))
            # preset points: tap = fast go, stops exactly there
            pg.locator(".servo.active .pt[data-k='1']").click(); pg.wait_for_timeout(700)
            sx = state()["s"][0]
            checks.append((f"v4: tapping point «Pegar» goes to 55° and stops exactly there (t={sx['t']}, a={sx['a']})", sx["t"] == 55 and sx["a"] == 55))
            # the lock: flags are padlocked; unlock, drag the max flag outwards -> asks before widening
            lim0 = (state()["s"][0]["mn"], state()["s"][0]["mx"]); ui0 = urllib.request.urlopen(URL + "ui").read()
            pg.click(".servo.active [data-a=lock]"); pg.wait_for_timeout(200)
            checks.append(("v4: unlocking shows the flags as draggable", pg.locator(".servo.active .dial.unlocked").count() == 1))
            fb = pg.locator(".servo.active .flag.fb .fc").bounding_box(); db = pg.locator(".servo.active .dial").bounding_box()
            pg.mouse.move(fb["x"] + fb["width"] / 2, fb["y"] + fb["height"] / 2); pg.mouse.down()
            pg.mouse.move(db["x"] + db["width"] * 0.93, db["y"] + db["height"] * 0.78, steps=5); pg.mouse.up(); pg.wait_for_timeout(300)
            checks.append(("v4: widening a limit asks first («Isto alarga o limite de 150° para …»)", pg.locator(".servo.active .pconf").is_visible() and "alarga o limite" in pg.inner_text(".servo.active .pconf")))
            checks.append(("v4: nothing changed on the robot before confirming", (state()["s"][0]["mn"], state()["s"][0]["mx"]) == lim0))
            pg.wait_for_timeout(2600)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mover-alargar"))
            pg.click(".servo.active [data-a=pconfno]"); pg.wait_for_timeout(200)
            checks.append(("v4: cancelling keeps the limits", (state()["s"][0]["mn"], state()["s"][0]["mx"]) == lim0))
            # narrowing needs no confirmation
            fb = pg.locator(".servo.active .flag.fb .fc").bounding_box()
            pg.mouse.move(fb["x"] + fb["width"] / 2, fb["y"] + fb["height"] / 2); pg.mouse.down()
            pg.mouse.move(db["x"] + db["width"] * 0.80, db["y"] + db["height"] * 0.22, steps=6); pg.mouse.up(); pg.wait_for_timeout(500)
            nm_, nx_ = state()["s"][0]["mn"], state()["s"][0]["mx"]
            checks.append((f"v4: narrowing the max flag applies at once and the firmware enforces it (limit now {nm_}–{nx_})", nm_ == 20 and 100 < nx_ < 150))
            cmd("1 170"); pg.wait_for_timeout(500)
            checks.append(("v4: the firmware refuses to go past the new limit", state()["s"][0]["t"] <= nx_))
            # put things back (the demo profile extras + the firmware limits)
            post_ui(ui0); cmd("lim 1 20 150"); cmd("1 72")
            pg.reload(); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(900)
            # calibrate (more options): home confirmation strip
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)            # v6: «More options» is a page on phones
            pg.click(".servo.active [data-a=sethome]"); pg.wait_for_timeout(200)
            checks.append(("confirmation strip shown", pg.locator(".servo.active .confirm:not(.pconf)").is_visible()))
            if out:
                pg.wait_for_timeout(250); pg.screenshot(path=shot(out, a.prefix, f"mobile-calibrar"))
            pg.click(".servo.active [data-a=cancel]")
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            # picker → servo 2
            pg.click("#picker [data-p='1']"); pg.wait_for_timeout(250)
            checks.append(("picker switches servo", pg.locator(".servo[data-s='1']").is_visible()))
            pg.click("#picker [data-p='0']")
            if out:
                pg.evaluate("window.scrollTo(0,0)"); pg.wait_for_timeout(300)
                pg.screenshot(path=shot(out, a.prefix, f"mobile-servo"))
            # photo strip: tap a dot -> picks the servo
            checks.append(("photo strip with 4 numbered points", pg.locator("#photoStrip .dot").count() == 4))
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            pg.click("#photoStrip .ph-toggle"); pg.wait_for_timeout(250)
            checks.append(("v4: the photo opens on tap", pg.locator("#photoStrip .ph").is_visible()))
            pg.click("#photoStrip [data-dot='2']"); pg.wait_for_timeout(250)
            checks.append(("tapping a point on the photo selects that servo", pg.locator("#picker [data-p='2']").get_attribute("aria-selected") == "true"))
            pg.click("#picker [data-p='0']"); pg.wait_for_timeout(250)
            if out:
                pg.evaluate("window.scrollTo(0,0)"); pg.screenshot(path=shot(out, a.prefix, "mobile-mover-foto"))
            pg.click("#photoStrip .ph-toggle"); pg.wait_for_timeout(250)
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            if out:
                pg.evaluate("window.scrollTo(0,0)"); pg.screenshot(path=shot(out, a.prefix, "mobile-mover"))
            # ---- v4: «Definir limites» wizard, on the Base (it starts with no limits)
            ui_keep = urllib.request.urlopen(URL + "ui").read()
            pg.click("#picker [data-p='2']"); pg.wait_for_timeout(300)
            checks.append(("v4: a servo without limits invites you to set them («Definir agora»)", pg.locator(".servo.active .nolim").is_visible() and "ainda não tem limites" in pg.inner_text(".servo.active .nolim")))
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mover-sem-limites"))
            pg.click(".servo.active .nolim [data-a=wiz]"); pg.wait_for_timeout(500)
            checks.append(("v4: wizard step 1 keeps the arc and the spring buttons in view", "passo 1 de 3" in pg.inner_text(".servo.active .wiz").lower() and pg.locator(".servo.active .holds").is_visible() and pg.locator("#picker").is_hidden()))
            cmd("3 40"); pg.wait_for_timeout(2300)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-limites-passo1"))
            pg.click(".servo.active [data-a=wizmark]"); pg.wait_for_timeout(300)
            checks.append(("v4: wizard step 2", "passo 2 de 3" in pg.inner_text(".servo.active .wiz").lower()))
            cmd("3 140"); pg.wait_for_timeout(2500)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-limites-passo2"))
            pg.click(".servo.active [data-a=wizmark]"); pg.wait_for_timeout(800)
            sb = state()["s"][2]
            checks.append((f"v4: wizard step 3 «Pronto» with the result (limits {sb['mn']}–{sb['mx']})", "passo 3 de 3" in pg.inner_text(".servo.active .wiz").lower() and (sb["mn"], sb["mx"]) == (40, 140)))
            pj = json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("3", [])
            checks.append((f"v4: the two ends are saved as named points ({[(q['n'], q['a']) for q in pj]})", [(q["n"], q["a"]) for q in pj] == [("Esquerda", 40), ("Direita", 140)]))
            pg.wait_for_timeout(2600)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-limites-passo3"))
            pg.click(".servo.active [data-a=wizdone]"); pg.wait_for_timeout(400)
            checks.append(("v4: after the wizard the two points show as limit stops, and the banner is gone", pg.locator(".servo.active .pt.end").count() == 2 and pg.locator(".servo.active .nolim").is_hidden()))
            # cancel keeps the old limits (the wizard lifts them to 0-180 only while it runs)
            pg.click("#picker [data-p='1']"); pg.wait_for_timeout(300)
            pg.click(".servo.active .limrow [data-a=wiz]"); pg.wait_for_timeout(500)
            lifted = state()["s"][1]
            pg.click(".servo.active [data-a=wizcancel]"); pg.wait_for_timeout(700)
            back = state()["s"][1]
            checks.append((f"v4: the wizard lifts the limits while it runs ({lifted['mn']}–{lifted['mx']}) and cancelling restores them ({back['mn']}–{back['mx']})", (lifted["mn"], lifted["mx"]) == (0, 180) and (back["mn"], back["mx"]) == (40, 120)))
            # v5: «⇅ Trocar sentido» on Move: swaps the direction in one tap, limits/points stay on the same physical angles
            pg.click("#picker [data-p='1']"); pg.wait_for_timeout(300)
            t1 = state()["s"][1]
            pts1 = sorted(q["a"] for q in json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("2", []))
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)            # v6: direction, ±10° and limits are on the More page of a phone
            checks.append(("v5: Move (More page) has a «Trocar sentido» control", pg.locator(".servo.active .flipbtn").is_visible() and "trocar sentido" in pg.inner_text(".servo.active .flipbtn").lower()))
            pg.wait_for_timeout(2700)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mover-trocar-sentido"))
            pg.click(".servo.active .flipbtn"); pg.wait_for_timeout(900)
            f1 = state()["s"][1]
            pts1f = sorted(q["a"] for q in json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("2", []))
            checks.append((f"v5: swapping direction mirrors the limits ({t1['mn']}–{t1['mx']} -> {f1['mn']}–{f1['mx']}), the points ({pts1} -> {pts1f}) and the firmware flag", f1["inv"] and not t1["inv"] and (f1["mn"], f1["mx"]) == (180 - t1["mx"], 180 - t1["mn"]) and pts1f == sorted(180 - a_ for a_ in pts1)))
            checks.append(("v5/v6: toast says what happened and that the servo did not move (the angle goes from a to 180-a)", "sentido trocado" in pg.inner_text("#toast").lower() and "não se mexeu" in pg.inner_text("#toast").lower() and "para o outro lado" in pg.inner_text("#toast").lower()))
            checks.append(("v5: after swapping, the dial and the checkbox follow (tag «invertido»)", "invertido" in pg.inner_text(".servo.active .s-state").lower() and pg.locator(".servo.active input[data-a=inv]").is_checked()))
            lo1 = state()["s"][1]["t"]
            pg.click(".servo.active .moretg"); pg.wait_for_timeout(300)
            pg.locator(".servo.active .hold[data-h='1']").click(); pg.wait_for_timeout(700)
            checks.append(("v5: «+» still raises the logical angle after swapping, inside the limits", lo1 < state()["s"][1]["t"] <= f1["mx"]))
            # wizard: the swap is offered at step 1, and cancelling restores the (mirrored) limits
            pg.click(".servo.active .limrow [data-a=wiz]"); pg.wait_for_timeout(500)
            checks.append(("v5: wizard step 1 offers «Trocar sentido» with a hint", pg.locator(".servo.active .wiz [data-a=flip]").is_visible() and pg.locator(".servo.active .flipbtn").is_hidden()))
            pg.wait_for_timeout(2700)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-limites-trocar-sentido"))
            pg.click(".servo.active .wiz [data-a=flip]"); pg.wait_for_timeout(800)
            w1 = state()["s"][1]
            checks.append((f"v5: swapping inside the wizard works (inv {w1['inv']}, still 0–180 while it runs: {w1['mn']}–{w1['mx']})", (not w1["inv"]) and (w1["mn"], w1["mx"]) == (0, 180) and "passo 1 de 3" in pg.inner_text(".servo.active .wiz").lower()))
            pg.click(".servo.active [data-a=wizcancel]"); pg.wait_for_timeout(700)
            w2 = state()["s"][1]
            checks.append((f"v5: cancelling restores the limits in the new direction ({w2['mn']}–{w2['mx']} == {t1['mn']}–{t1['mx']})", (w2["mn"], w2["mx"]) == (t1["mn"], t1["mx"]) and not w2["inv"]))
            # v5: holding a spring button is one intention + sparse keep-alives (the firmware ramps and has its own 0.5 s dead-man), not a request per few ms
            pg.click("#picker [data-p='0']"); pg.wait_for_timeout(300)
            hold_reqs = []
            on_req = lambda r_: hold_reqs.append(r_.url)
            pg.on("request", on_req)
            hb_ = pg.locator(".servo.active .hold[data-h='1']").bounding_box()
            pg.mouse.move(hb_["x"] + hb_["width"] / 2, hb_["y"] + hb_["height"] / 2); pg.mouse.down(); pg.wait_for_timeout(2200); pg.mouse.up(); pg.wait_for_timeout(500)
            pg.remove_listener("request", on_req)
            n_c = sum(1 for u_ in hold_reqs if "/c?" in u_); n_st = sum(1 for u_ in hold_reqs if "/api/state" in u_)
            checks.append((f"v5: a 2.2 s hold sends {n_c} commands (~{n_c / 2.2:.1f}/s, was ~9/s) and {n_st} state reads (~{n_st / 2.2:.1f}/s)", n_c <= 13 and n_st <= 6 and any("joy%201%3A" in u_ for u_ in hold_reqs)))
            checks.append(("v5: releasing the button stops the joy (a bare «joy»)", any(u_.endswith("c?q=joy") for u_ in hold_reqs)))
            # a new point on the elbow (2 points -> 3): name suggested, saved, then edited with a long press and deleted
            pg.click("#picker [data-p='3']"); pg.wait_for_timeout(300)
            pg.click(".servo.active [data-a=ptadd]"); pg.wait_for_timeout(300)
            checks.append(("v4: «Guardar ponto aqui» opens the editor with a suggested name", pg.locator(".servo.active .ped").is_visible() and pg.input_value(".servo.active .ped-name") == "Meio"))
            pg.wait_for_timeout(2600)
            eb = pg.evaluate("[document.querySelector('.servo.active .ped').getBoundingClientRect().bottom, document.querySelector('.dock').getBoundingClientRect().top]")
            checks.append((f"v4: the point editor scrolls fully above the bottom bar (Save visible: {eb[0]:.1f} <= {eb[1]:.1f})", eb[0] <= eb[1]))
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-ponto-novo"))
            pg.click(".servo.active [data-a=ptsave]"); pg.wait_for_timeout(500)
            pe = json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("4", [])
            checks.append((f"v4: the new point is saved in the profile ({[(q['n'], q['a']) for q in pe]})", len(pe) == 3 and pe[1]["n"] == "Meio"))
            loc = pg.locator(".servo.active .pt[data-k='1']")
            loc.dispatch_event("pointerdown", {"pointerId": 3, "isPrimary": True, "button": 0}); pg.wait_for_timeout(800)
            checks.append(("v4: press and hold on a point opens the editor", pg.locator(".servo.active .ped").is_visible() and "Editar" in pg.inner_text(".servo.active .ped-h")))
            loc.dispatch_event("pointerup", {"pointerId": 3, "isPrimary": True})
            pg.click(".servo.active [data-a=ptdel]"); pg.wait_for_timeout(400)
            pe = json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("4", [])
            checks.append(("v4: deleting a point works (the ends stay: at least 2)", len(pe) == 2))
            pg.click(".servo.active .pt[data-k='0']", delay=0); pg.wait_for_timeout(300)
            # restore the demo state
            post_ui(ui_keep); cmd("lim 3 0 180"); cmd("lim 2 40 120"); cmd("lim 4 30 160")
            pg.reload(); pg.wait_for_selector(".servo.active .dial"); pg.wait_for_timeout(800)
            pg.click("#picker [data-p='0']"); pg.wait_for_timeout(250)
            # configure (phone)
            pg.click("#cfgBtn"); pg.wait_for_timeout(500)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-configurar"))
            pg.click("[data-act='add']"); pg.wait_for_timeout(400)
            checks.append(("pin picker shows the board with forbidden pins", pg.locator(".pin.bad").count() >= 10 and pg.locator(".pin.free").count() == 11))
            if out:
                pg.evaluate("document.querySelector('.pinpick').scrollIntoView({block:'start'})"); pg.wait_for_timeout(300)
                pg.screenshot(path=shot(out, a.prefix, "mobile-configurar-pinos"))
            n_before = len(state()["s"])
            pg.click(".pin.free[data-pin='4']"); pg.wait_for_timeout(700)
            checks.append(("adding an actuator on a free pin", len(state()["s"]) == n_before + 1 and state()["s"][-1]["pin"] == 4))
            r = cmd("act add 2")
            checks.append(("firmware rule: boot-strapping pin refused", r.startswith("erro")))
            r = cmd("act add 13")
            checks.append(("firmware rule: duplicate pin refused", r.startswith("erro")))
            pg.locator("[data-act='rm'][data-i='4']").click(); pg.locator("[data-act='rm'][data-i='4']").click(); pg.wait_for_timeout(700)
            checks.append(("removing an actuator", len(state()["s"]) == n_before))
            # restore engaged servos (removal releases everything)
            for q in ("1 72", "2 95", "3 130", "4 58"): cmd(q)
            pg.click("#cfgBtn"); pg.wait_for_timeout(300)
            # ---------- control pad (portrait) ----------
            pg.click("#tab-pad"); pg.wait_for_timeout(500)
            checks.append(("the 4-DOF arm opens on the tilt controller by default", pg.locator("#v-pad.tilt").count() == 1 and pg.locator("#tiltPanel").is_visible()))
            # v4: the gripper's points are quick buttons next to Open / Close
            checks.append(("v4: pad shows the gripper's 4 points as quick buttons", pg.locator("#padPts .ppt").count() == 4))
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-comando-pontos"))
            pg.locator("#padPts .ppt", has_text="Pegar copo").click(); pg.wait_for_timeout(700)
            sg = state()["s"][1]
            checks.append((f"v4: tapping «Pegar copo» on the pad closes the gripper to 62° and stops exactly there (t={sg['t']}, a={sg['a']})", sg["t"] == 62 and sg["a"] == 62))
            use_juntas(pg)
            checks.append(("v4: the points are also on the joint-by-joint pad", pg.locator("#padPts .ppt").count() == 4))
            reqs = []
            pg.on("request", lambda r: reqs.append(r.url) if "/c?q=" in r.url else None)
            b = pg.locator("#stickL .base").bounding_box(); cx, cy = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
            st0 = state()["s"]
            pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + b["width"] * 0.35, cy - b["height"] * 0.35, steps=4)
            pg.wait_for_timeout(1000)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-comando"))
            n_req = len(reqs)
            pg.mouse.up(); pg.wait_for_timeout(500)
            st1 = state()["s"]
            checks.append(("pad: left stick moves base (+) and shoulder (+)", st1[2]["t"] > st0[2]["t"] and st1[0]["t"] > st0[0]["t"]))
            checks.append((f"pad: <= 25 command requests/s (got {n_req} in ~1 s)", 3 <= n_req <= 25))
            pg.wait_for_timeout(600)
            checks.append(("pad: arm stops when stick is released", state()["s"][2]["t"] == st1[2]["t"] and state()["s"][2]["a"] == state()["s"][2]["t"]))
            g0 = state()["s"][1]["t"]
            pg.locator(".grip[data-g='-1']").dispatch_event("pointerdown", {"pointerId": 7, "isPrimary": True}); pg.wait_for_timeout(900)
            pg.locator(".grip[data-g='-1']").dispatch_event("pointerup", {"pointerId": 7}); pg.wait_for_timeout(400)
            g1 = state()["s"][1]; pg.wait_for_timeout(600); g2 = state()["s"][1]
            checks.append(("pad: holding Close closes the gripper progressively, release stops it exactly there", g1["t"] < g0 and g2["t"] == g1["t"] and g2["a"] == g2["t"]))
            pg.click("#padMapBtn") if False else None
            pg.click("#padMapBtn"); pg.wait_for_timeout(400)
            if out: pg.screenshot(path=shot(out, a.prefix, "mobile-mapeamento"))
            pg.locator(".maprow[data-c='joyE.x'] select").select_option("0"); pg.wait_for_timeout(600)
            ui = json.loads(urllib.request.urlopen(URL + "ui").read())
            ent = [e for e in ui["comando"]["camadas"][0]["mapeamento"] if e["controlo"] == "joyE.x"]
            checks.append(("mapping editor saves on the robot (/ui)", ent and ent[0]["atuador"] == 1))
            pg.locator(".maprow[data-c='joyE.x'] select").select_option("2"); pg.wait_for_timeout(500)
            pg.click("#mapDone"); pg.wait_for_timeout(200)
            pg.click("#padBack"); pg.wait_for_timeout(300)

            # poses tab
            pg.click("#tab-poses"); pg.wait_for_timeout(300)
            checks.append(("demo poses listed", pg.locator("#poseList li").count() == 3))
            if out: pg.screenshot(path=shot(out, a.prefix, f"mobile-poses"))
            pg.fill("#poseName", "Teste"); pg.click("#poseForm button"); pg.wait_for_timeout(600)
            checks.append(("save pose", any(x["n"] == "Teste" for x in state()["p"])))
            # play sequence, check it runs and the emergency button stops it
            pg.locator("[data-splay]").first.click(); pg.wait_for_timeout(500)
            checks.append(("sequence running", state()["seq"]["run"] != 0))
            if out: pg.screenshot(path=shot(out, a.prefix, f"mobile-sequencia"))
            pg.click("#stop"); pg.wait_for_timeout(500)
            s = state()
            checks.append(("emergency releases all and stops sequence", s["seq"]["run"] == 0 and not any(x["on"] for x in s["s"])))
            # loose state screenshot
            pg.click("#tab-move"); pg.wait_for_timeout(400)
            if out: pg.screenshot(path=shot(out, a.prefix, f"mobile-solto"))
            # language switch
            pg.click("#lang"); pg.wait_for_timeout(200)
            checks.append(("language switches to EN", "Release all" in pg.inner_text("#stop")))
            pg.click("#lang")
            # ---------- 8-servo robot: mini dials, layers ----------
            srv2 = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT + 1), "--profile", str(ROOT / "profiles" / "exemplo-8-servos.json")],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            try:
                U2 = f"http://127.0.0.1:{PORT + 1}/"
                for _ in range(50):
                    try: urllib.request.urlopen(U2 + "api/state", timeout=0.5).read(); break
                    except Exception: time.sleep(0.1)
                urllib.request.urlopen(U2 + "c?q=casa").read()
                st2 = lambda: json.loads(urllib.request.urlopen(U2 + "api/state").read())["s"]
                c8, p8 = ctx(390, 844, True)
                p8.goto(U2); p8.wait_for_selector(".servo.active .dial"); p8.wait_for_timeout(600)
                checks.append(("8 joints: picker shows 8 mini dials", p8.locator("#picker button").count() == 8 and p8.locator("#picker .mini").count() == 8))
                if out: p8.screenshot(path=shot(out, a.prefix, "mobile-8juntas-mover"))
                p8.click("#tab-pad"); p8.wait_for_timeout(500)
                checks.append(("layers: 3 layer chips on the pad", p8.locator("#padLayers button").count() == 3))
                if out: p8.screenshot(path=shot(out, a.prefix, "mobile-8juntas-comando"))
                p8.click("#padLayers button:nth-child(2)"); p8.wait_for_timeout(300)
                r0 = st2(); b = p8.locator("#stickL .base").bounding_box(); cx, cy = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
                p8.mouse.move(cx, cy); p8.mouse.down(); p8.mouse.move(cx + b["width"] * 0.4, cy, steps=4); p8.wait_for_timeout(900); p8.mouse.up(); p8.wait_for_timeout(500)
                r1 = st2()
                checks.append(("layers: layer 2 stick X moves joint 5 (Rotação), not joint 1 (Base)", r1[4]["t"] > r0[4]["t"] and r1[0]["t"] == r0[0]["t"]))
                p8.click("#padBack"); p8.wait_for_timeout(200); c8.close()
                c8, p8 = ctx(1440, 900, False)
                p8.goto(U2); p8.wait_for_selector(".servo .dial"); p8.wait_for_timeout(600)
                if out: p8.screenshot(path=shot(out, a.prefix, "desktop-8juntas"))
                c8.close()
            finally:
                srv2.terminate()
            # ---------- landscape pad ----------
            c2, pg2 = ctx(844, 390, True)
            pg2.goto(URL); pg2.wait_for_selector(".servo.active .dial"); pg2.wait_for_timeout(400)
            pg2.click("#tab-pad"); pg2.wait_for_timeout(500)
            checks.append(("landscape: sticks and gripper visible", all(pg2.locator(x).is_visible() for x in ("#stickL .base", "#stickR .base", ".grip[data-g='1']", "#padStop"))))
            if out: pg2.screenshot(path=shot(out, a.prefix, "mobile-comando-horizontal"))
            c2.close()

            # offline state
            srv.terminate(); srv.wait(); pg.wait_for_timeout(2600)
            checks.append(("offline pill after server stops", "Offline" in pg.inner_text("#conn")))
            if out: pg.screenshot(path=shot(out, a.prefix, f"mobile-offline"))
            c.close()

            problems.clear()  # connection errors above were provoked on purpose
            # restart the mock for desktop
            srv = subprocess.Popen([sys.executable, str(ROOT / "mock" / "mock_server.py"), "--port", str(PORT), "--demo"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            wait_up()
            for scheme, suffix in (("dark", ""), ("light", "-claro")):
                c = br.new_context(viewport={"width": 1440, "height": 900}, locale="pt-PT" if a.lang == "pt" else "en-GB")
                pg = c.new_page()
                if scheme == "light": pg.add_init_script("localStorage.setItem('marioneta.tema','claro')")
                pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
                pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
                pg.goto(URL); pg.wait_for_selector(".servo .dial"); pg.wait_for_timeout(500)
                if scheme == "dark":
                    checks.append(("desktop shows 4 dials", pg.locator(".servo .dial:visible").count() == 4))
                    checks.append(("dark is the default theme", pg.evaluate("document.documentElement.dataset.tema || 'escuro'") == "escuro"))
                if out: pg.screenshot(path=shot(out, a.prefix, f"desktop-mover{suffix}"))
                if scheme == "dark":
                    c.close(); c = br.new_context(viewport={"width": 1440, "height": 900}, locale="pt-PT")
                    pg = c.new_page()
                    pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
                    pg.add_init_script("window.__gp={connected:true,axes:[0.9,-0.9,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};navigator.getGamepads=()=>[window.__gp];")
                    pg.goto(URL); pg.wait_for_selector(".servo .dial"); pg.wait_for_timeout(400)
                    pg.click("#tab-pad"); pg.wait_for_timeout(300)
                    use_juntas(pg)
                    t0 = state()["s"]
                    pg.wait_for_timeout(900)
                    pg.evaluate("window.__gp.axes=[0,0,0,0]"); pg.wait_for_timeout(500)
                    t1 = state()["s"]
                    checks.append(("gamepad: left stick moves base and shoulder", t1[2]["t"] > t0[2]["t"] and t1[0]["t"] > t0[0]["t"]))
                    if out: pg.screenshot(path=shot(out, a.prefix, "desktop-comando"))
                    # ---- IK controller (analytic, tip control) ----
                    import math
                    def tip():
                        q = state()["s"]; th, ph = q[0]["t"], q[3]["t"]
                        return (80 * math.cos(math.radians(th)) + 80 * math.cos(math.radians(th - ph)) + 55,
                                80 * math.sin(math.radians(th)) + 80 * math.sin(math.radians(th - ph)))
                    pg.click("#padMapBtn"); pg.wait_for_timeout(300)
                    checks.append(("mapping editor offers the IK controller (profile has a chain)", pg.locator("[data-ctl='ik']").count() == 1))
                    pg.click("[data-ctl='ik']"); pg.wait_for_timeout(300)
                    if out: pg.screenshot(path=shot(out, a.prefix, "desktop-mapeamento-ik"))
                    pg.click("#mapDone"); pg.wait_for_timeout(300)
                    x0, y0 = tip()
                    b = pg.locator("#stickL .base").bounding_box(); cx, cy = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
                    pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx, cy + b["height"] * 0.4, steps=4); pg.wait_for_timeout(1100); pg.mouse.up(); pg.wait_for_timeout(700)
                    x1, y1 = tip()
                    checks.append((f"IK: stick down pulls the tip back by ~{x0 - x1:.0f} mm at the same height (dz {abs(y1 - y0):.0f} mm)", x0 - x1 > 8 and abs(y1 - y0) < 6))
                    pg.click("#padMapBtn"); pg.click("[data-ctl='juntas']"); pg.click("#mapDone")
                    pg.click("#padBack"); pg.wait_for_timeout(200)
                if scheme == "light":
                    # rename, invert, home
                    nm = pg.locator(".servo[data-s='1'] .s-name"); nm.fill("Pinça"); nm.press("Enter"); pg.wait_for_timeout(700)
                    checks.append(("rename servo (UTF-8)", state()["s"][1]["n"] == "Pinça"))
                    pg.locator(".servo[data-s='0'] .cal .caltg").click()
                    pg.locator(".servo[data-s='0'] .switch").click(); pg.wait_for_timeout(700)
                    s0 = state()["s"][0]
                    checks.append(("invert mirrors limits (20-150 -> 30-160)", s0["inv"] and (s0["mn"], s0["mx"]) == (30, 160)))
                    pm_ = json.loads(urllib.request.urlopen(URL + "ui").read()).get("pontos", {}).get("1", [])
                    checks.append((f"v4: invert mirrors the points too ({[q['a'] for q in pm_]})", sorted(q["a"] for q in pm_) == [30, 80, 125, 160]))
                    pg.locator(".servo[data-s='0'] [data-a=sethome]").click(); pg.locator(".servo[data-s='0'] [data-a=ok]").click(); pg.wait_for_timeout(700)
                    checks.append(("home set to current angle", state()["s"][0]["h"] == state()["s"][0]["t"]))
                    pg.locator(".servo[data-s='0'] [data-a=release]").click(); pg.wait_for_timeout(600)
                    checks.append(("release one servo", not state()["s"][0]["on"]))
                    pg.locator(".servo[data-s='0'] .hold[data-h='1']").click(); pg.wait_for_timeout(500)
                    checks.append(("loose servo re-engages on first move", state()["s"][0]["on"]))
                    for k in (1, 2, 3): pg.locator(f".servo[data-s='{k}'] .cal .caltg").click()
                    pg.wait_for_timeout(300)
                    if out: pg.screenshot(path=shot(out, a.prefix, "desktop-calibrar"))
                    # profile round-trip, code export, watchdog
                    pg.click("#cfgBtn"); pg.wait_for_timeout(500)
                    if out: pg.screenshot(path=shot(out, a.prefix, "desktop-configurar"))
                    with pg.expect_download() as dl: pg.click("[data-act='export']")
                    path = dl.value.path(); prof = json.loads(open(path, encoding="utf-8").read())
                    checks.append(("profile export has actuators, poses, mapping and photo", len(prof["atuadores"]) == 4 and len(prof["poses"]) >= 3 and "foto" in prof and prof["comando"]["camadas"][0]["mapeamento"] and prof["cadeias"] and prof["atuadores"][0]["canal"] == "gpio:13"))
                    pg.set_input_files("#profileFile", path); pg.wait_for_timeout(300)
                    pg.click("[data-act='importok']"); pg.wait_for_timeout(2500)
                    s_ = state()
                    checks.append(("profile import restores actuators and poses", len(s_["s"]) == 4 and [x["pin"] for x in s_["s"]] == [13, 25, 27, 26] and len(s_["p"]) == len(prof["poses"])))
                    pg.click("[data-act='code']"); pg.wait_for_timeout(300)
                    checks.append(("export code shows robot_config.h", "N_ACTUATORS 4" in pg.inner_text(".codebox pre")))
                    if out:
                        pg.evaluate("document.querySelector('.codebox').scrollIntoView({block:'start'})"); pg.wait_for_timeout(200)
                        pg.screenshot(path=shot(out, a.prefix, "desktop-codigo"))
                    for q in ("1 72", "2 95", "3 130", "4 58", "vel 15"): cmd(q)
                    t_a = state()["s"][2]["t"]; cmd("joy 3:1"); pg.wait_for_timeout(1400); t_b = state()["s"][2]["t"]; pg.wait_for_timeout(500)
                    checks.append(("dead-man (mock of the firmware rule): joy stops by itself within ~0.5 s", 0 < t_b - t_a <= 45 and state()["s"][2]["t"] == t_b))
                    pg.click("#cfgBtn"); pg.wait_for_timeout(200)
                    pg.click("#tab-poses"); pg.wait_for_timeout(300)
                    n0 = len(state()["q"])
                    pg.click("#builder summary"); pg.wait_for_timeout(300)
                    pg.click("#bAdd"); pg.wait_for_timeout(200)
                    pg.click("#bSave"); pg.wait_for_timeout(700)
                    checks.append(("sequence builder saves", len(state()["q"]) == n0 + 1 and len(state()["q"][-1]["st"]) == 2))
                    if out: pg.screenshot(path=shot(out, a.prefix, f"desktop-poses"))
                c.close()
            br.close()
    finally:
        srv.terminate()
    ok = True
    for name, res in checks:
        print(("PASS " if res else "FAIL ") + name); ok &= bool(res)
    for pr in problems:
        print("PROBLEM " + pr)
    if problems: ok = False
    print("RESULT:", "OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
