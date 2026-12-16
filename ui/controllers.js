/* ---------------- controllers: inputs -> actuator targets ----------------
 * A controller is a plain object with a common interface, chosen in the profile (comando.controlador):
 *   { id, step(env) -> { vel: {i: -1..1}, pos: {i: degrees} }, captions(env) -> { L, R } }
 *   env = { ST, dt, map, cfg, chain, input(control) -> -1..1, held(control) -> bool }
 *   vel  : continuous speed of joint i (sent as `joy`, integrated and stopped by the firmware)
 *   pos  : absolute target angle for joint i (sent as a normal move command)
 * Implemented: "inclinacao" (phone tilt + left stick + grip buttons, the default for the 4-DOF arm), "juntas" (joint by joint,
 * with LAYERS) and "ik" (4-DOF arm, tip control).
 * Planned (see README): differential/mecanum wheels, leg gait, leader-follower, timeline/teach mode.
 */
const JOY_CONTROLS = ['joyE.x', 'joyE.y', 'joyD.x', 'joyD.y', 'btnMais', 'btnMenos'];   // E = left, D = right; btn = hold buttons (+ / −)
const TILT_CONTROLS = ['tilt.y', 'tilt.x', 'joyE.y', 'joyE.x', 'btnMais', 'btnMenos'];  // tilt.y = phone forward/back, tilt.x = phone sideways
const TOQUE_CONTROLS = ['joyE.x', 'joyE.y', 'joyD.y', 'btnMais', 'btnMenos'];             // 2.5.2 «Toque»: left stick 2D, right stick vertical, two hold buttons
const CONTROLS = [...new Set([...JOY_CONTROLS, ...TILT_CONTROLS])];                        // every input the pad can produce
/* first available = default: tilt only where the browser gives it sensors (https/localhost), the touch sticks everywhere else (plain http) */
const controllerOrder = () => (typeof tiltSecure === 'function' && tiltSecure() ? ['inclinacao', 'toque', 'juntas', 'ik'] : ['toque', 'inclinacao', 'juntas', 'ik']);

function curve(d) {  // dead zone + gentle response: fine control near the centre, full speed at the edge
  const a = Math.abs(d); if (a < 0.08) return 0;
  const b = (a - 0.08) / 0.92; return Math.sign(d) * (0.65 * b * b + 0.35 * b);
}

/* ---- command configuration (UIX.comando): { controlador, camadas: [{ nome, mapeamento[], botoes[] }] } ----
 * (older/simple profiles with top-level mapeamento/botoes are read as one layer) */
function cmdCfg() {
  const c = (UIX && UIX.comando) || {};
  let camadas = Array.isArray(c.camadas) && c.camadas.length ? c.camadas : null;
  if (!camadas) camadas = (c.mapeamento || c.botoes) ? [{ nome: '', mapeamento: c.mapeamento || [], botoes: c.botoes || [] }] : autoLayers();
  return { controlador: c.controlador || availableControllers()[0] || 'juntas', camadas };
}
function autoLayers() {         // default for a robot with no saved mapping: first joints on the sticks, then more layers of 4
  const order = ['joyE.x', 'joyE.y', 'joyD.y', 'joyD.x'], out = [];
  for (let L = 0; L * 4 < N(); L++) {
    const m = [];
    for (let k = 0; k < 4 && L * 4 + k < N(); k++) m.push({ controlo: order[k], atuador: L * 4 + k + 1, modo: 'velocidade', ganho: 1 });
    out.push({ nome: '', mapeamento: m, botoes: [] });
  }
  return out;
}
function entriesMap(list) {     // [{controlo, atuador, modo, ganho, rotulo}] -> control -> { a (0-based), m, g, r }
  const out = {};
  for (const e of list) if (CONTROLS.includes(e.controlo) && e.atuador >= 1 && e.atuador <= N()) out[e.controlo] = { a: e.atuador - 1, m: e.modo === 'posicao' ? 'posicao' : 'velocidade', g: +e.ganho || 1, r: e.rotulo };
  return out;
}
function layerMap(cfg, li) { const L = cfg.camadas[clamp(li, 0, cfg.camadas.length - 1)]; return entriesMap([...(L.mapeamento || []), ...(L.botoes || [])]); }
function saveCmd(cfg) { UIX.comando = { ...(UIX.comando || {}), layout: '2joysticks', controlador: cfg.controlador, camadas: cfg.camadas }; saveUIX(); }
const layerName = (cfg, i) => cfg.camadas[i].nome || (cfg.camadas.length > 1 ? T('layerN', { n: i + 1 }) : '');
const chains = () => (UIX && Array.isArray(UIX.cadeias)) ? UIX.cadeias : [];
const availableControllers = () => {      // a profile lists its controllers; with none listed, the factory 4-DOF arm gets tilt + joints
  const l = (UIX && Array.isArray(UIX.controladores) && UIX.controladores.length) ? UIX.controladores.map(c => c.tipo) : (N() === 4 ? ['toque', 'inclinacao', 'juntas', 'ik'] : ['toque', 'juntas']);
  return controllerOrder().filter(id => (id === 'toque' || l.includes(id)) && (id !== 'ik' || !!ikChain()));
};

/* ---- "juntas": every stick axis / button moves one joint (velocity or position), per layer ---- */
function stepControls(list, env) {        // shared by "juntas" and "inclinacao": every control moves one joint
  const out = { vel: {}, pos: {} };
  for (const c of list) {
    const m = env.map[c]; if (!m) continue; const s = env.ST.s[m.a]; if (!s || !s.on) continue;     // released actuators are never engaged from the pad
    const isBtn = c.startsWith('btn'), isTilt = c.startsWith('tilt'), sign = c === 'btnMenos' ? -1 : 1, d = env.input(c), eng = env.held(c);
    if (m.m === 'velocidade' || isTilt) {                                                           // tilt is always a speed (already shaped: dead zone + curve)
      const v = (isTilt ? d : isBtn ? sign * d : curve(d)) * m.g;
      if (v) out.vel[m.a] = clamp((out.vel[m.a] || 0) + v, -1, 1);
    } else if (eng) {                                                                               // position mode: deflection = place in the range
      out.pos[m.a] = Math.round(isBtn ? (sign > 0 ? s.mx : s.mn) : s.mn + (clamp(d * m.g, -1, 1) + 1) / 2 * (s.mx - s.mn));
    }
  }
  return out;
}
const stickCaptions = env => {
  const ang = i => (env.ST.s[i].on ? env.ST.s[i].a + '°' : T('loose').toLowerCase());
  const cap = (cx, cy) => [cx && `${esc(nameOf(cx.a))} <b>${ang(cx.a)}</b> ↔`, cy && `${esc(nameOf(cy.a))} <b>${ang(cy.a)}</b> ↕`].filter(Boolean).join('<br>') || '–';
  return { L: cap(env.map['joyE.x'], env.map['joyE.y']), R: cap(env.map['joyD.x'], env.map['joyD.y']) };
};
const ctrlJuntas = {
  id: 'juntas', controls: JOY_CONTROLS,
  step(env) { return stepControls(JOY_CONTROLS, env); },
  captions: stickCaptions
};

/* ---- "ik": left stick X = base (joint speed), left stick Y = reach, right stick Y = height; buttons = gripper ----
 * Profile: cadeias[{ id, tipo:'braco-4dof', base, ombro, cotovelo, garra (actuator numbers),
 *   segmentos:{ umero, antebraco, ponta } (mm), calibracao:{ ombro:{zero,sinal}, cotovelo:{zero,sinal} } }]  — see docs/PROFILE.md */
const ik = { tgt: null, last: null };
const IK_MAX_JUMP = 4;                    // degrees per joint per control tick (~50 ms)
// v2.5: the factory 4-DOF arm (no «cadeias» in the profile) gets an automatic chain, found by the board's coupled-limits pair
// (shoulder pin 13, elbow pin 26) or by the names; segments 80/80/55 mm and zero/sinal placeholders (measure them: docs/PROFILE.md).
function ikAuto() {
  if (!ST || N() !== 4) return null;
  const find = re => ST.s.findIndex((_, i) => re.test(norm(nameOf(i)))), A = ST.acop;
  const sh = A ? A.o : find(/ombro|shoulder/) + 1, el = A ? A.c : find(/cotovelo|elbow/) + 1, base = find(/base|rotacao|rotation|cintura|waist/) + 1, gr = find(/garra|pinca|gripper|claw/) + 1;
  if (sh < 1 || el < 1 || base < 1) return null;
  return { id: 'auto', tipo: 'braco-4dof', base, ombro: sh, cotovelo: el, garra: gr, segmentos: { umero: 80, antebraco: 80, ponta: 55 }, calibracao: { ombro: { zero: 0, sinal: 1 }, cotovelo: { zero: 0, sinal: 1 } } };
}
function ikChain() { const c = chains().find(x => x.tipo === 'braco-4dof') || ikAuto(); if (!c) return null; const g = k => (c[k] || 0) - 1; return { c, base: g('base'), sh: g('ombro'), el: g('cotovelo'), gr: g('garra'), L1: +c.segmentos.umero || 80, L2: +c.segmentos.antebraco || 80, L3: +c.segmentos.ponta || 0, cal: c.calibracao || {}, par: !!c.paralelogramo }; }
// servo angles <-> joint angles. «paralelogramo»: the elbow servo sets the forearm's angle from horizontal (psi), not the bend (phi = theta1 - psi)
const ikJoints = (ch, a1, a2) => { const cs = ikCal(ch, 'ombro'), ce = ikCal(ch, 'cotovelo'), th = (a1 - cs.zero) / cs.sinal, q = (a2 - ce.zero) / ce.sinal; return { th, ph: ch.par ? th - q : q }; };
const ikServos = (ch, th, ph) => { const cs = ikCal(ch, 'ombro'), ce = ikCal(ch, 'cotovelo'); return [Math.round(cs.zero + cs.sinal * th), Math.round(ce.zero + ce.sinal * (ch.par ? th - ph : ph))]; };
const ikCal = (ch, k) => { const q = ch.cal[k] || {}; return { zero: isFinite(q.zero) ? +q.zero : (k === 'ombro' ? 0 : 0), sinal: q.sinal === -1 ? -1 : 1 }; };
const ctrlIK = {
  id: 'ik',
  step(env) {
    const ch = ikChain(), out = { vel: {}, pos: {} }; if (!ch) return out;
    const S = env.ST.s, sh = S[ch.sh], el = S[ch.el]; if (!sh || !el || !sh.on || !el.on) return out;
    const { th, ph } = ikJoints(ch, sh.t, el.t);
    // v2.5 coupled limits: the elbow's range depends on the shoulder angle being commanded (same table the board enforces)
    const A = typeof acopOn === 'function' ? acopOn() : null, coupled = !!A && A.o - 1 === ch.sh && A.c - 1 === ch.el;
    const elRange = a1 => coupled ? ACOP.cotRange(A.t, sh, el, a1) : [el.mn, el.mx];
    const dr = curve(env.input('joyE.y')), dz = curve(env.input('joyD.y')), db = curve(env.input('joyE.x'));
    if (db && S[ch.base] && S[ch.base].on) out.vel[ch.base] = db;
    const gv = (env.input('btnMais') ? 1 : 0) - (env.input('btnMenos') ? 1 : 0);
    if (gv && S[ch.gr] && S[ch.gr].on) out.vel[ch.gr] = gv * 0.55;
    if (!dr && !dz) { ik.tgt = null; return out; }
    if (!ik.tgt) { const w = IK.forward(th, ph, ch.L1, ch.L2); ik.tgt = { x: w.x + ch.L3, y: w.y }; }
    const speed = 70;                                                                     // mm/s at full deflection
    // near full stretch a few mm of tip are many degrees of joint: shorten the tip step until no joint jumps more than IK_MAX_JUMP
    let a1, a2, tip, sol;
    for (let f = 1; f >= 1 / 16; f /= 2) {
      const nx = ik.tgt.x + dr * speed * env.dt * f, ny = ik.tgt.y + dz * speed * env.dt * f;
      sol = IK.solve(nx - ch.L3, ny, ch.L1, ch.L2); [a1, a2] = ikServos(ch, sol.theta1, sol.phi);
      if (Math.abs(a1 - sh.t) <= IK_MAX_JUMP && Math.abs(a2 - el.t) <= IK_MAX_JUMP) break;
      a1 = null;
    }
    if (a1 === null) return out;
    tip = { x: sol.x + ch.L3, y: sol.y };
    if (a1 < sh.mn || a1 > sh.mx) return out;                                           // the shoulder would leave its limits: hold the tip
    const [lo, hi] = elRange(a1);
    if (a2 < lo || a2 > hi) {
      // the elbow follows the shoulder along the edge the shoulder allows; the tip moves as far as the arm can, the way the stick says
      a2 = clamp(a2, lo, hi); const j = ikJoints(ch, a1, a2), f = IK.forward(j.th, j.ph, ch.L1, ch.L2); tip = { x: f.x + ch.L3, y: f.y };
      const along = dr ? Math.sign(tip.x - ik.tgt.x) === Math.sign(dr) : Math.sign(tip.y - ik.tgt.y) === Math.sign(dz);
      if (!along) return out;                                                           // would not move the tip the way asked: hold
    }
    ik.tgt = tip;
    out.pos[ch.sh] = a1; out.pos[ch.el] = a2;
    return out;
  },
  captions(env) {
    const ch = ikChain(); if (!ch) return { L: '–', R: '–' };
    return { L: `${esc(nameOf(ch.base))} ↔<br>${esc(T('ikReach'))} ↕`, R: `${esc(T('ikHeight'))} ↕` };
  }
};
/* ---- "inclinacao": phone tilt (↕ = forward/back, ↔ = sideways) + left stick + two spring grip buttons ----
 * Mapping and settings live in comando.inclinacao (tilt.js): { zonaMorta°, anguloMax°, inverterX, inverterY, mapeamento[], botoes[] }.
 * The tilt inputs are produced by tilt.js (TILT.x / TILT.y) and are 0 whenever the phone is at rest / not zeroed / not live. */
const ctrlInclinacao = {
  id: 'inclinacao', controls: TILT_CONTROLS,
  step(env) { return stepControls(TILT_CONTROLS, env); },
  captions(env) { const c = stickCaptions(env); return { L: c.L, R: '' }; }
};
/* ---- "toque" (2.5.2): works on plain http, no sensors. Left stick 2D (← → = base, ↑ ↓ = shoulder, the speed grows with the distance from the centre),
 * right stick vertical = elbow, two hold buttons = gripper (Open / Close). Same convention as the tilt: up / right / open = "+" in the board's logical frame
 * (the firmware applies `inv`, so the saved directions are respected) and the coupled elbow table is the firmware's. Mapping in comando.toque. */
function toqueDefaultMap() {      // factory 4-DOF arm: 1 shoulder, 2 gripper, 3 base, 4 elbow
  const m = (controlo, atuador, extra) => ({ controlo, atuador, modo: 'velocidade', ganho: 1, ...extra });
  const n = N(), mapeamento = [], botoes = [];
  if (n >= 4) {
    mapeamento.push(m('joyE.x', 3), m('joyE.y', 1), m('joyD.y', 4));
    botoes.push(m('btnMais', 2, { ganho: 0.55, rotulo: { pt: 'Abrir garra', en: 'Open gripper' } }), m('btnMenos', 2, { ganho: 0.55, rotulo: { pt: 'Fechar garra', en: 'Close gripper' } }));
  } else {
    if (n >= 1) mapeamento.push(m('joyE.y', 1));
    if (n >= 2) mapeamento.push(m('joyE.x', 2));
    if (n >= 3) mapeamento.push(m('joyD.y', 3));
  }
  return { mapeamento, botoes };
}
function toqueBlock() {
  const c = (UIX && UIX.comando && UIX.comando.toque) || {};
  if (Array.isArray(c.mapeamento) || Array.isArray(c.botoes)) return { mapeamento: c.mapeamento || [], botoes: c.botoes || [] };
  return toqueDefaultMap();
}
function toqueMap() { const b = toqueBlock(); return entriesMap([...b.mapeamento, ...b.botoes]); }
function setToqueEntry(control, a, m, g) {    // a: 0-based actuator or -1 (none)
  const b = toqueBlock(), all = [...b.mapeamento, ...b.botoes];
  const old = all.find(e => e.controlo === control), rest = all.filter(e => e.controlo !== control);
  if (a >= 0) rest.push({ controlo: control, atuador: a + 1, modo: m, ganho: g, ...(old && old.rotulo ? { rotulo: old.rotulo } : {}) });
  UIX.comando = { ...(UIX.comando || {}), layout: '2joysticks', toque: { mapeamento: rest.filter(e => !e.controlo.startsWith('btn')), botoes: rest.filter(e => e.controlo.startsWith('btn')) } };
  saveUIX();
}
const ctrlToque = {
  id: 'toque', controls: TOQUE_CONTROLS,
  step(env) { return stepControls(TOQUE_CONTROLS, env); },
  captions: stickCaptions
};
const CONTROLLERS = { toque: ctrlToque, inclinacao: ctrlInclinacao, juntas: ctrlJuntas, ik: ctrlIK };
