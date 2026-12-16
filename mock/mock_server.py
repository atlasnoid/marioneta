#!/usr/bin/env python3
"""Simulated robot: imitates the ESP32 firmware's HTTP endpoints so the UI can be developed and tested
without hardware.

    python3 mock/mock_server.py            # http://127.0.0.1:8080
    python3 mock/mock_server.py --port 9000 --demo

Endpoints (same as the firmware): GET /  ·  /api/state  ·  /info  ·  /c?q=<command>  ·  /ui (GET/POST)  ·  /foto (GET/POST)
The command language is the same one the firmware speaks on serial and TCP :23 (see src/main.cpp).
Standard library only (Python 3.8+).
"""
import argparse, json, pathlib, ssl, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "tools"))
from build_ui import build_html  # noqa: E402

MAX_ACT, MAX_POSES, MAX_SEQS, MAX_STEPS = 12, 16, 6, 12
SAFE_PINS = [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33]
JOY_TIMEOUT = 0.5
DEFAULT_PINS = [13, 25, 27, 26]
DEFAULT_NAMES = ["Ombro", "Garra", "Base", "Cotovelo"]
# coupled limits (src/acop.h): shoulder angle -> elbow [min, max], physical degrees; pins 13 (shoulder) and 26 (elbow)
ACOP_PADRAO = [(10, 0, 75), (30, 0, 70), (50, 10, 50), (55, 15, 45)]
ACOP_MAX, ACOP_PASSO_MAX, ACOP_PIN_O, ACOP_PIN_C = 8, 2, 13, 26


def acop_parse(txt):
    """'10:0-75,30:0-70' -> sorted list, '' -> [] (off); raises ValueError like acopParse() returns false."""
    out = []
    for it in [x.strip() for x in txt.split(",") if x.strip()]:
        o, _, r = it.partition(":"); mn, _, mx = r.partition("-")
        o, mn, mx = int(o), int(mn), int(mx)
        if not (0 <= o <= 180 and 0 <= mn <= mx <= 180) or any(q[0] == o for q in out) or len(out) >= ACOP_MAX: raise ValueError
        out.append((o, mn, mx))
    return sorted(out)


def acop_fmt(t): return ",".join(f"{o}:{a}-{b}" for o, a, b in t)


def acop_intervalo(t, o):
    import math
    if not t: return 0, 180
    if o <= t[0][0]: return t[0][1], t[0][2]
    if o >= t[-1][0]: return t[-1][1], t[-1][2]
    for (o0, a0, b0), (o1, a1, b1) in zip(t, t[1:]):
        if o <= o1:
            f = (o - o0) / (o1 - o0); lo, hi = a0 + f * (a1 - a0), b0 + f * (b1 - b0)
            mn, mx = math.ceil(lo - 1e-4), math.floor(hi + 1e-4)
            return mn, max(mn, mx)
    return t[-1][1], t[-1][2]


def acop_efetivo(lo, hi, lmn, lmx):
    a, b = max(lo, lmn), min(hi, lmx)
    if a > b: a = b = hi if lmn > hi else lo
    return a, b


def acop_arrasta(cur, lo, hi, m=ACOP_PASSO_MAX):
    if cur < lo: return cur + m if lo - cur > m else lo
    if cur > hi: return cur - m if cur - hi > m else hi
    return cur


class Act:
    def __init__(self, pin, name=""):
        self.pin, self.name = pin, name
        self.angle = self.target = 90
        self.fa = 90.0
        self.mn, self.mx, self.home = 0, 180, 90
        self.inv = False
        self.on = False
        self.vj = 0.0
        self.vel_a = -1          # per-move speed override (ms per degree), -1 = global
        self.t_a = 0.0


class Robot:
    def __init__(self):
        self.lock = threading.RLock()
        self.acts = [Act(p, n) for p, n in zip(DEFAULT_PINS, DEFAULT_NAMES)]
        self.vel = 15
        self.poses = []   # {id,n,a[]}
        self.seqs = []    # {id,n,l,st:[[pid,ms]]}
        self.next_pose = self.next_seq = 1
        self.run = 0
        self.step = -1
        self._seq = None
        self._t_last = time.monotonic()
        self._joy_t = 0.0
        self._joy_last = time.monotonic()
        self.ui = "{}"
        self.foto = ""
        self.calib = {}   # pin -> (min, max) physical, as in Preferences «calib»
        self.acop = []    # coupled-limits table (off by default in the mock; `acop padrao` or --acop default turns it on)
        self.acop_pausa = False
        self.ped_cot = 90 # the elbow target that was ASKED for (logical)

    # ---- coupled limits (mirror of src/main.cpp: acopAtivo / cotRange / acopAlvo / acopForca / avanca)
    def _io_ic(self):
        io = next((i for i, x in enumerate(self.acts) if x.pin == ACOP_PIN_O), -1)
        ic = next((i for i, x in enumerate(self.acts) if x.pin == ACOP_PIN_C), -1)
        return io, ic

    def _acop_on(self):
        io, ic = self._io_ic()
        return bool(self.acop) and not self.acop_pausa and io >= 0 and ic >= 0

    def _cot_range(self, ombro_log):
        io, ic = self._io_ic(); o, c = self.acts[io], self.acts[ic]
        pmn, pmx = acop_intervalo(self.acop, 180 - ombro_log if o.inv else ombro_log)
        lo, hi = (180 - pmx, 180 - pmn) if c.inv else (pmn, pmx)
        return acop_efetivo(lo, hi, c.mn, c.mx)

    def _acop_alvo(self):
        if not self._acop_on(): return
        io, ic = self._io_ic(); c = self.acts[ic]
        lo, hi = self._cot_range(self.acts[io].angle)
        c.target = max(lo, min(hi, self.ped_cot))
        c.fa = max(lo, min(hi, c.fa)) if c.vj else float(c.target)

    def _acop_forca(self):
        if not self._acop_on(): return
        self._acop_alvo(); io, ic = self._io_ic(); c = self.acts[ic]
        if not c.on: return
        lo, hi = self._cot_range(self.acts[io].angle); c.angle = max(lo, min(hi, c.angle))

    def _avanca(self, i):
        x = self.acts[i]; d = 1 if x.target > x.angle else -1
        io, ic = self._io_ic()
        if self._acop_on() and i == io and self.acts[ic].on:
            c = self.acts[ic]; lo, hi = self._cot_range(x.angle + d)
            c.angle = acop_arrasta(c.angle, lo, hi)
            if not lo <= c.angle <= hi: return
            x.angle += d; self._acop_alvo(); return
        if self._acop_on() and i == ic:
            lo, hi = self._cot_range(self.acts[io].angle); n = x.angle + d
            if (n < lo and d < 0) or (n > hi and d > 0): x.target = x.angle; return
        x.angle += d

    # ---- helpers
    def _cal(self, x):                       # calibrated range in the logical frame (like calLo/calHi in the firmware)
        mn, mx = self.calib.get(x.pin, (0, 180))
        return (180 - mx, 180 - mn) if x.inv else (mn, mx)

    def _cal_apply(self, x):
        lo, hi = self._cal(x)
        x.mn, x.mx = max(lo, min(hi, x.mn)), max(lo, min(hi, x.mx))
        if x.mx - x.mn < 1: x.mn, x.mx = lo, hi
        x.target = max(x.mn, min(x.mx, x.target)); x.fa = float(x.target); x.home = max(x.mn, min(x.mx, x.home))

    def _clean(self, s, n=16):
        return "".join(c for c in s if c >= " " and c not in "|,:;\"\\<>")[:n].strip()

    def _stop_seq(self):
        self.run, self.step, self._seq = 0, -1, None

    def _move(self, i, a, from_seq=False, ms=None):
        if not from_seq:
            self._stop_seq()
        x = self.acts[i]
        a = max(x.mn, min(x.mx, a))
        io, ic = self._io_ic()
        if i == ic:
            self.ped_cot = a
            if self._acop_on(): lo, hi = self._cot_range(self.acts[io].angle); a = max(lo, min(hi, a))
        if not x.on:
            x.angle, x.on = a, True
            if i == io: self._acop_forca()
        x.target, x.fa = a, float(a)
        x.vel_a = -1
        if ms is not None and ms >= 0 and ms != self.vel:
            if ms == 0: x.angle = a
            else: x.vel_a, x.t_a = ms, time.monotonic()
        if self.vel == 0 or ms == 0:
            if self.vel == 0: x.angle = a
            if i == io: self._acop_forca()

    def _release_all(self):
        for x in self.acts:
            x.on, x.vj = False, 0.0
        self._stop_seq()

    # ---- motion + sequence + joy (called ~200 Hz by a thread)
    def tick(self):
        with self.lock:
            now = time.monotonic()
            dt = min(0.1, now - self._joy_last); self._joy_last = now
            if any(x.vj for x in self.acts):
                if now - self._joy_t > JOY_TIMEOUT:
                    for i, x in enumerate(self.acts):        # dead-man: controller went silent -> stop exactly where it is
                        if x.vj:
                            x.target, x.fa, x.vj = x.angle, float(x.angle), 0.0
                            if i == self._io_ic()[1]: self.ped_cot = x.angle
                else:
                    vmax = min(110.0, 1000.0 / self.vel) if self.vel > 0 else 110.0
                    io, ic = self._io_ic()
                    for i, x in enumerate(self.acts):
                        if x.vj and x.on:
                            lo, hi = (self._cot_range(self.acts[io].angle) if i == ic and self._acop_on() else (x.mn, x.mx))
                            x.fa = max(lo, min(hi, x.fa + x.vj * vmax * dt))
                            x.target = int(round(x.fa))
                            if i == ic: self.ped_cot = x.target
                            if self.vel == 0:
                                x.angle = x.target
                                if i == io: self._acop_forca()
            self._acop_alvo()
            if self.vel > 0:
                steps = int((now - self._t_last) * 1000 // self.vel)
                if steps > 0:
                    self._t_last += steps * self.vel / 1000
                    for _ in range(min(steps, 6)):
                        for i, x in enumerate(self.acts):
                            if x.on and x.angle != x.target and x.vel_a < 0:
                                self._avanca(i)
            else:
                self._t_last = now
            for i, x in enumerate(self.acts):                # moves with their own speed (preset points)
                if x.vel_a < 0: continue
                if not x.on or x.angle == x.target: x.vel_a = -1; continue
                n = int((now - x.t_a) * 1000 // max(1, x.vel_a))
                if n > 0:
                    x.t_a += n * x.vel_a / 1000
                    for _ in range(min(n, 8)):
                        if x.angle != x.target: self._avanca(i)
            if self.run and self._seq:
                self._seq_tick(now)

    def _arrived(self):
        return all((not x.on) or x.angle == x.target for x in self.acts)

    def _seq_tick(self, now):
        s = self._seq
        q = next((x for x in self.seqs if x["id"] == self.run), None)
        if not q or not q["st"]:
            return self._stop_seq()
        if s["phase"] == "go":
            if self._arrived():
                s["phase"], s["until"] = "hold", now + q["st"][self.step][1] / 1000
        elif now >= s["until"]:
            nxt = self.step + 1
            if nxt >= len(q["st"]):
                if not q["l"]:
                    return self._stop_seq()
                nxt = 0
            self._seq_begin(q, nxt)

    def _seq_begin(self, q, k):
        self.step, self._seq = k, {"phase": "go", "until": 0}
        p = next((x for x in self.poses if x["id"] == q["st"][k][0]), None)
        if p:
            for i in range(len(self.acts)):
                if i < len(p["a"]) and p["a"][i] >= 0:
                    self._move(i, p["a"][i], from_seq=True)

    # ---- command language (mirrors the firmware)
    def cmd(self, line):
        if ";" in line:
            return "".join(self.cmd(x) for x in line.split(";"))
        with self.lock:
            l = line.strip()
            n_act = len(self.acts)
            if l == "?":
                return "".join(
                    f"servo {i+1} = {x.angle} (alvo {x.target}) lim {x.mn}-{x.mx} "
                    f"{'ligado' if x.on else 'solto'}{' inv' if x.inv else ''} pin {x.pin}\n" for i, x in enumerate(self.acts)) + \
                    (f"acop {acop_fmt(self.acop) or 'off'}{' (pausa)' if self.acop_pausa else ''}\n" if min(self._io_ic()) >= 0 else "")
            w = l.split(None, 1)
            if not w:
                return ""
            h, rest = w[0], (w[1].strip() if len(w) > 1 else "")
            try:
                if h == "acop":
                    if rest.startswith("set ") or rest in ("padrao", "off"):
                        t = list(ACOP_PADRAO) if rest == "padrao" else [] if rest == "off" else acop_parse(rest[4:])
                        self.acop = t; self._acop_alvo()
                    elif rest == "pausa 1": self.acop_pausa = True
                    elif rest == "pausa 0": self.acop_pausa = False; self._acop_alvo()
                    elif rest: return "erro acop\n"
                    return f"ok acop {acop_fmt(self.acop) or 'off'}{' pausa' if self.acop_pausa else ''}\n"
                if h == "joy":
                    nv = [0.0] * n_act
                    for it in rest.split(","):
                        if ":" in it:
                            a, v = it.split(":", 1)
                            if 1 <= int(a) <= n_act: nv[int(a) - 1] = max(-1.0, min(1.0, float(v)))
                    anyv = False
                    ic = self._io_ic()[1]
                    for i, x in enumerate(self.acts):
                        if nv[i] == 0:
                            if x.vj:
                                x.target, x.fa = x.angle, float(x.angle)    # spring button released: stop exactly where it is
                                if i == ic: self.ped_cot = x.angle
                            x.vj = 0.0
                        else:
                            if not x.vj: x.fa = float(x.target)
                            x.vj = nv[i]; anyv = True
                    if anyv:
                        self._stop_seq(); self._joy_t = time.monotonic()
                    return ""
                if h == "ir":
                    f = rest.split()
                    i, a = int(f[0]), int(f[1]); ms = int(f[2]) if len(f) > 2 else None
                    if not 1 <= i <= n_act: return "erro ir\n"
                    self._move(i - 1, a, ms=max(0, ms) if ms is not None else None)
                    return f"ok ir {i} {a}\n"
                if h == "act":
                    sub, _, a = rest.partition(" ")
                    if sub == "add":
                        p = int(a)
                        if len(self.acts) >= MAX_ACT: return "erro cheio\n"
                        if p not in SAFE_PINS: return f"erro pino {p} nao permitido\n"
                        if any(x.pin == p for x in self.acts): return f"erro pino {p} ja usado\n"
                        self.acts.append(Act(p))
                        for q in self.poses: q["a"].append(-1)
                        return f"ok act {len(self.acts)}\n"
                    if sub == "pin":
                        n, p = [int(v) for v in a.split()[:2]]
                        if not 1 <= n <= n_act: return "erro act\n"
                        if p not in SAFE_PINS: return f"erro pino {p} nao permitido\n"
                        if any(x.pin == p for j, x in enumerate(self.acts) if j != n - 1): return f"erro pino {p} ja usado\n"
                        self.acts[n-1].on = False; self.acts[n-1].pin = p
                        return f"ok act pin {n} {p}\n"
                    if sub == "del":
                        n = int(a)
                        if not 1 <= n <= n_act: return "erro act\n"
                        self._release_all(); del self.acts[n-1]
                        for q in self.poses: del q["a"][n-1]
                        return "ok act del\n"
                    if sub == "clear":
                        self.acts, self.poses, self.seqs = [], [], []
                        self._stop_seq(); return "ok act clear\n"
                    return "erro act\n"
                if h == "_calib":                     # MOCK ONLY: what the calibration page writes to Preferences «calib» (physical degrees, by pin)
                    pin, mn, mx = [int(x) for x in rest.split()[:3]]
                    if mx - mn >= 2: self.calib[pin] = (max(0, mn), min(180, mx))
                    else: self.calib.pop(pin, None)
                    for x in self.acts: self._cal_apply(x)
                    return f"ok _calib {pin}\n"
                if h == "lim":
                    n, mn, mx = [int(x) for x in rest.split()[:3]]
                    if 1 <= n <= n_act and mn < mx:
                        x = self.acts[n-1]; lo, hi = self._cal(x)
                        x.mn, x.mx = max(lo, min(hi, mn)), max(lo, min(hi, mx))
                        if x.mx - x.mn < 1: x.mn, x.mx = lo, hi
                        x.target = max(x.mn, min(x.mx, x.target)); x.fa = float(x.target)
                        x.home = max(x.mn, min(x.mx, x.home))
                        if n - 1 == self._io_ic()[1]: self.ped_cot = max(x.mn, min(x.mx, self.ped_cot)); self._acop_alvo()
                        return f"ok lim {n} {x.mn}-{x.mx}\n"
                    return "erro lim\n"
                if h == "vel":
                    self.vel = max(0, int(rest)); return f"ok vel {self.vel}\n"
                if h == "solta":
                    self._stop_seq()
                    if rest == "todos":
                        self._release_all()
                    else:
                        n = int(rest)
                        if 1 <= n <= n_act: self.acts[n-1].on = False; self.acts[n-1].vj = 0.0
                    return f"ok solta {rest}\n"
                if h == "inv":
                    n, v = [int(x) for x in rest.split()[:2]]
                    if 1 <= n <= n_act and bool(v) != self.acts[n-1].inv:
                        i, x = n - 1, self.acts[n-1]
                        x.inv = bool(v)
                        x.mn, x.mx = 180 - x.mx, 180 - x.mn
                        x.angle, x.target, x.home = 180 - x.angle, 180 - x.target, 180 - x.home
                        x.fa = float(x.target)
                        if i == self._io_ic()[1]: self.ped_cot = 180 - self.ped_cot
                        for p in self.poses:
                            if p["a"][i] >= 0: p["a"][i] = 180 - p["a"][i]
                    return f"ok inv {n} {v}\n"
                if h == "nome":
                    n, _, t = rest.partition(" ")
                    if 1 <= int(n) <= n_act: self.acts[int(n)-1].name = self._clean(t, 14)
                    return "ok nome\n"
                if h == "defcasa":
                    p = rest.split(); n = int(p[0])
                    if 1 <= n <= n_act:
                        x = self.acts[n-1]
                        a = int(p[1]) if len(p) > 1 else x.target
                        x.home = max(x.mn, min(x.mx, a))
                    return "ok defcasa\n"
                if h == "casa":
                    idx = range(n_act) if rest in ("", "todos") else [int(rest) - 1]
                    for i in idx:
                        if 0 <= i < n_act: self._move(i, self.acts[i].home)
                    return "ok casa\n"
                if h == "pose":
                    sub, _, a = rest.partition(" ")
                    if sub in ("save", "add"):
                        if len(self.poses) >= MAX_POSES: return "erro cheio\n"
                        vals = [-1] * n_act
                        if sub == "add":
                            name, _, v = a.partition("|")
                            for i, t in enumerate(v.split(",")[:n_act]):
                                if t.strip(): x = int(t); vals[i] = -1 if x < 0 else min(180, x)
                        else:
                            if not any(x.on for x in self.acts): return "erro nenhum servo ativo\n"
                            name = a
                            vals = [x.target if x.on else -1 for x in self.acts]
                        pid = self.next_pose; self.next_pose += 1
                        self.poses.append({"id": pid, "n": self._clean(name) or f"Pose {pid}", "a": vals})
                        return f"ok pose {pid}\n"
                    if sub == "go":
                        p = next((x for x in self.poses if x["id"] == int(a)), None)
                        if p:
                            self._stop_seq()
                            for i in range(n_act):
                                if p["a"][i] >= 0: self._move(i, p["a"][i], from_seq=True)
                        return "ok pose go\n"
                    if sub == "del":
                        pid = int(a)
                        self.poses = [x for x in self.poses if x["id"] != pid]
                        for q in self.seqs: q["st"] = [s for s in q["st"] if s[0] != pid]
                        return "ok pose del\n"
                if h == "seq":
                    sub, _, a = rest.partition(" ")
                    if sub == "save":
                        sid, lp, name, steps = a.split("|", 3)
                        st = [[int(x.split(":")[0]), max(0, int(x.split(":")[1]))] for x in steps.split(",") if x][:MAX_STEPS]
                        sid = int(sid)
                        q = next((x for x in self.seqs if x["id"] == sid), None) if sid else None
                        if not q:
                            if len(self.seqs) >= MAX_SEQS: return "erro cheio\n"
                            q = {"id": self.next_seq}; self.next_seq += 1; self.seqs.append(q)
                        q.update({"n": self._clean(name) or "Seq", "l": int(lp), "st": st})
                        return f"ok seq {q['id']}\n"
                    if sub == "play":
                        q = next((x for x in self.seqs if x["id"] == int(a)), None)
                        if q and q["st"]:
                            self.run = q["id"]; self._seq_begin(q, 0)
                        return "ok seq play\n"
                    if sub == "stop":
                        self._stop_seq(); return "ok seq stop\n"
                    if sub == "del":
                        self.seqs = [x for x in self.seqs if x["id"] != int(a)]
                        if self.run == int(a): self._stop_seq()
                        return "ok seq del\n"
                sp = l.find(" ")
                if sp > 0:
                    q, a = l[:sp], int(l[sp+1:].split()[0])
                    if q == "todos":
                        for i in range(n_act): self._move(i, a)
                    elif 1 <= int(q) <= n_act:
                        self._move(int(q) - 1, a)
                    return f"ok {q} {a}\n"
            except (ValueError, IndexError):
                return "erro\n"
            return ""

    def state(self):
        with self.lock:
            return {
                "fw": "mock", "vel": self.vel, "seq": {"run": self.run, "step": self.step},
                "s": [{"n": x.name, "pin": x.pin, "a": x.angle, "t": x.target, "mn": x.mn, "mx": x.mx,
                       "on": x.on, "inv": x.inv, "h": x.home, "cmn": self._cal(x)[0], "cmx": self._cal(x)[1]} for x in self.acts],
                **self._acop_state(),
                "p": [{"id": p["id"], "n": p["n"], "a": p["a"]} for p in self.poses],
                "q": [{"id": q["id"], "n": q["n"], "l": q["l"], "st": q["st"]} for q in self.seqs],
            }

    def _acop_state(self):
        io, ic = self._io_ic()
        if io < 0 or ic < 0 or not self.acop: return {}
        c = self.acts[ic]; lo, hi = self._cot_range(self.acts[io].angle) if self._acop_on() else (c.mn, c.mx)
        return {"acop": {"o": io + 1, "c": ic + 1, "on": self._acop_on(), "t": [list(q) for q in self.acop], "lo": lo, "hi": hi}}

    def info(self):
        return {"app": "marioneta", "fw": "mock", "chip": "ESP32-D0WDQ6 (mock)", "maxAct": MAX_ACT, "types": ["servo"],
                "safePins": SAFE_PINS, "caps": ["poses", "sequences", "joy", "profile", "photo", "calib", "acop"] + (["https"] if HTTPS_PORT else []),
                **({"httpsPort": HTTPS_PORT} if HTTPS_PORT else {}),
                "joyTimeoutMs": int(JOY_TIMEOUT * 1000), "maxPoses": MAX_POSES, "maxSeqs": MAX_SEQS,
                "maxSteps": MAX_STEPS, "maxPhotoBytes": 70000, "heap": 180000, "fsTotal": 1441792, "fsUsed": len(self.foto) + len(self.ui)}

    def load_profile(self, path):
        """Apply a robot profile file (same steps the web app performs on import)."""
        p = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
        self.cmd("act clear")
        acts = p["atuadores"]
        for a in acts:
            self.cmd(f"act add {a['pino']}")
        for i, a in enumerate(acts, 1):
            self.cmd(f"inv {i} {1 if a.get('inverter') else 0}"); self.cmd(f"lim {i} {a['min']} {a['max']}")
            self.cmd(f"defcasa {i} {a['casa']}"); self.cmd(f"nome {i} {a.get('nome', '')}")
        ids = {}
        for q in p.get("poses", []):
            r = self.cmd(f"pose add {q['nome']}|{','.join(str(v) for v in q['valores'])}")
            ids[q["nome"]] = int(r.split()[-1])
        for q in p.get("sequencias", []):
            st = ",".join(f"{ids[s['pose']]}:{s['espera_ms']}" for s in q["passos"] if s["pose"] in ids)
            if st: self.cmd(f"seq save 0|{1 if q.get('repetir') else 0}|{q['nome']}|{st}")
        self.ui = self._ui_from(p)
        self.foto = p.get("foto", "")

    @staticmethod
    def _ui_from(p):
        ui = {"nome": p.get("nome", ""), "placa": p.get("placa", ""),
              "posFoto": {str(a["id"]): a["posFoto"] for a in p["atuadores"] if a.get("posFoto")}}
        for k in ("comando", "cadeias", "controladores"):
            if k in p: ui[k] = p[k]
        pts = {str(a["id"]): [{"n": q["nome"], "a": q["angulo"], **({"c": 1 if q["comando"] else 0} if "comando" in q else {})} for q in a["pontos"]] for a in p["atuadores"] if a.get("pontos")}
        if pts: ui["pontos"] = pts
        rot = {str(a["id"]): a["rotulos"] for a in p["atuadores"] if a.get("rotulos")}
        if rot: ui["rotulos"] = rot
        if "pontosConfig" in p:
            if "velocidade_ms" in p["pontosConfig"]: ui["pontosVel"] = p["pontosConfig"]["velocidade_ms"]
            if "maximo" in p["pontosConfig"]: ui["pontosMax"] = p["pontosConfig"]["maximo"]
        return json.dumps(ui, ensure_ascii=False)

    def demo(self):
        """Pre-populate poses, a sequence, the profile extras and a photo (for screenshots)."""
        for n, mn, mx, a in ((1, 20, 150, 72), (2, 40, 120, 95), (3, 0, 180, 130), (4, 30, 160, 58)):
            self.cmd(f"lim {n} {mn} {mx}"); self.cmd(f"{n} {a}")
        self.cmd("vel 0")
        self.cmd("pose save Casa"); self.cmd("defcasa 1 72")
        for n, a in ((1, 110), (4, 100), (2, 45)): self.cmd(f"{n} {a}")
        self.cmd("pose save Pegar")
        for n, a in ((3, 60), (1, 80), (2, 110)): self.cmd(f"{n} {a}")
        self.cmd("pose save Largar")
        self.cmd("seq save 0|0|Arrumar|1:800,2:1500,3:1000,1:500")
        for n, a in ((1, 72), (2, 95), (3, 130), (4, 58)): self.cmd(f"{n} {a}")
        self.cmd("vel 15")
        root = pathlib.Path(__file__).resolve().parent.parent
        prof = root / "profiles" / "botnroll-4dof.json"
        self._demo_prof = prof
        img = root / "docs" / "sample" / "arm-illustration.jpg"
        if prof.exists():
            p = json.loads(prof.read_text(encoding="utf-8"))
            self.ui = self._ui_from(p)
        if img.exists():
            import base64
            self.foto = "data:image/jpeg;base64," + base64.b64encode(img.read_bytes()).decode()


ROBOT = Robot()
HTML = build_html()
VERBOSE = False
RELOAD = False
HTTPS_PORT = 0


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        if VERBOSE: sys.stderr.write("mock: " + (a[0] % a[1:]) + "\n")

    def _send(self, code, body, ctype):
        b = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/":
            return self._send(200, build_html() if RELOAD else HTML, "text/html; charset=utf-8")
        if u.path == "/api/state":
            return self._send(200, json.dumps(ROBOT.state(), separators=(",", ":")), "application/json")
        if u.path == "/info":
            return self._send(200, json.dumps(ROBOT.info()), "application/json")
        if u.path == "/ws" and self.headers.get("Upgrade", "").lower() == "websocket":
            return self._ws()
        if u.path == "/c":
            q = parse_qs(u.query).get("q", [""])[0]
            return self._send(200, ROBOT.cmd(q), "text/plain; charset=utf-8")
        if u.path == "/ui":
            return self._send(200, ROBOT.ui, "application/json")
        if u.path == "/foto":
            return self._send(200, ROBOT.foto, "text/plain")
        self._send(404, "not found", "text/plain")

    def _ws(self):
        """Minimal RFC 6455 server (text frames only), like the firmware's /ws: "<id>|<command>" -> "<id>|<reply>"."""
        import base64, hashlib, struct
        key = self.headers.get("Sec-WebSocket-Key", "")
        acc = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket"); self.send_header("Connection", "Upgrade"); self.send_header("Sec-WebSocket-Accept", acc)
        self.end_headers(); self.wfile.flush()
        self.close_connection = True
        rd = self.rfile.read
        def out(op, payload):
            n = len(payload); h = bytes([0x80 | op]) + (bytes([n]) if n < 126 else b"\x7e" + struct.pack(">H", n) if n < 65536 else b"\x7f" + struct.pack(">Q", n))
            self.wfile.write(h + payload); self.wfile.flush()
        while True:
            try:
                b = rd(2)
                if len(b) < 2: return
                op, ln = b[0] & 15, b[1] & 127
                if ln == 126: ln = struct.unpack(">H", rd(2))[0]
                elif ln == 127: ln = struct.unpack(">Q", rd(8))[0]
                mask = rd(4) if b[1] & 128 else b"\0\0\0\0"
                data = bytes(c ^ mask[i % 4] for i, c in enumerate(rd(ln)))
                if op == 8: out(8, b""); return
                if op == 9: out(10, data); continue
                if op != 1: continue
                if ln > 700: return
                m = data.decode("utf-8"); i, _, c = m.partition("|")
                rep = json.dumps(ROBOT.state(), separators=(",", ":")) if c == "@state" else ROBOT.cmd(c)
                out(1, (i + "|" + rep).encode("utf-8"))
            except (OSError, ValueError):
                return

    def do_POST(self):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n).decode("utf-8")
        if u.path == "/ui":
            if len(body) > 6000: return self._send(413, "too big", "text/plain")
            ROBOT.ui = body or "{}"; return self._send(200, "ok", "text/plain")
        if u.path == "/foto":
            if len(body) > 70000: return self._send(413, "too big", "text/plain")
            ROBOT.foto = body; return self._send(200, "ok", "text/plain")
        self._send(404, "not found", "text/plain")


def sim_loop():
    while True:
        ROBOT.tick(); time.sleep(0.005)


def main():
    global VERBOSE, RELOAD
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--demo", action="store_true", help="start with sample poses, a sequence, a photo and a control mapping")
    ap.add_argument("--profile", help="load a robot profile JSON (e.g. profiles/exemplo-8-servos.json)")
    ap.add_argument("--reload", action="store_true", help="rebuild the UI on every page load")
    ap.add_argument("--https", type=int, metavar="PORT", help="also serve https on PORT with the demo self-signed certificate (tools/cert), like the firmware does on 443; needed for the phone-tilt controller on a real phone")
    ap.add_argument("--calib", help="simulate the calibration page's stops, physical degrees by pin, e.g. 13:20-150,25:30-120")
    ap.add_argument("--acop", help="coupled limits table: 'default' (the author's 2026-12-16 table, like a 2.5 board) or e.g. 10:0-75,55:15-45; off when omitted")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    VERBOSE, RELOAD = a.verbose, a.reload
    global HTTPS_PORT
    HTTPS_PORT = a.https or 0
    if a.profile: ROBOT.load_profile(a.profile)
    if a.demo: ROBOT.demo()
    for it in (a.calib or "").split(","):
        if it.strip(): pin, _, r = it.partition(":"); lo, _, hi = r.partition("-"); ROBOT.cmd(f"_calib {int(pin)} {int(lo)} {int(hi)}")
    if a.acop: print(ROBOT.cmd("acop padrao" if a.acop == "default" else "acop set " + a.acop).strip())
    threading.Thread(target=sim_loop, daemon=True).start()
    srv = ThreadingHTTPServer((a.host, a.port), H)
    print(f"mock robot on http://{a.host}:{a.port}  (Ctrl-C to stop)")
    if a.https:
        cert = pathlib.Path(__file__).resolve().parent.parent / "tools" / "cert"
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(cert / "marioneta.crt", cert / "marioneta.key")
        hs = ThreadingHTTPServer((a.host, a.https), H); hs.socket = ctx.wrap_socket(hs.socket, server_side=True)
        threading.Thread(target=hs.serve_forever, daemon=True).start()
        print(f"            and on https://{a.host}:{a.https}  (self-signed: accept the warning once)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
