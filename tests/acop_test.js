// Unit test for ui/acop.js (same maths as src/acop.h) and for the «Ponta» (IK) controller under the coupled limits.
// Run: node tests/acop_test.js
const fs = require('fs'), path = require('path');
const UI = f => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
let bad = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) bad++; };
const ACOP = eval(UI('acop.js') + '; ACOP');
const T0 = [[10, 0, 75], [30, 0, 70], [50, 10, 50], [55, 15, 45]];        // 2026-12-16 (55 -> 15-45 measured)

// ---- interpolation: identical numbers to tests/acop_test.cpp
const want = [[0, 0, 75], [10, 0, 75], [20, 0, 72], [30, 0, 70], [40, 5, 60], [45, 8, 55], [50, 10, 50], [52, 12, 48], [53, 13, 47], [55, 15, 45], [90, 15, 45]];
const got = want.map(([o]) => [o, ...ACOP.intervalo(T0, o)]);
check(`interpolation table (${got.map(r => r[0] + ':' + r[1] + '-' + r[2]).join(' ')})`, JSON.stringify(got) === JSON.stringify(want));
check('no table = 0-180', JSON.stringify(ACOP.intervalo([], 30)) === '[0,180]');
check('inverted elbow: physical 10-50 = logical 130-170', JSON.stringify(ACOP.logico([10, 50], true)) === '[130,170]');
check('own limits narrower win; no overlap = nearest coupled edge', JSON.stringify(ACOP.efetivo([10, 50], 20, 40)) === '[20,40]' && JSON.stringify(ACOP.efetivo([15, 45], 60, 75)) === '[45,45]');
check('drag: at most 2 degrees towards the range', ACOP.arrasta(70, 15, 45) === 68 && ACOP.arrasta(46, 15, 45) === 45 && ACOP.arrasta(30, 15, 45) === 30);
check('fmt = the firmware text form', ACOP.fmt(T0) === '10:0-75,30:0-70,50:10-50,55:15-45');
// drag simulation (mirror of avanca): shoulder 10 -> 55, elbow at 70, never outside, one degree at a time
{ let sh = 10, el = 70, outside = 0, maxJ = 0;
  while (sh < 55) { const r = ACOP.intervalo(T0, sh + 1), c = ACOP.arrasta(el, r[0], r[1]); maxJ = Math.max(maxJ, Math.abs(c - el)); el = c; if (el >= r[0] && el <= r[1]) sh++; const q = ACOP.intervalo(T0, sh); if (el < q[0] || el > q[1]) outside++; }
  check(`drag: shoulder 10->55 drags the elbow 70->${el} (max ${maxJ}°/step, ${outside} steps outside)`, el === 45 && outside === 0 && maxJ <= 1); }
// «Medir aqui»
{ const m = ACOP.medir(T0, 40, 58);     // range at 40 is 5-60: 58 is nearer the max
  check(`measure at shoulder 40 with the elbow at 58 -> row 40:5-58 (max) (${JSON.stringify(m.row)} ${m.edge})`, JSON.stringify(m.row) === '[40,5,58]' && m.edge === 'max' && m.t.length === 5 && m.t[2][0] === 40);
  const m2 = ACOP.medir(T0, 50, 12);    // replaces the existing row 50
  check(`measure at an existing shoulder angle replaces that row (${ACOP.fmt(m2.t)})`, m2.t.length === 4 && JSON.stringify(m2.t[2]) === '[50,12,50]'); }

// ---- «Ponta» (IK) under the coupled limits, with the factory arm's automatic chain
const IK = eval(UI('ik.js') + '; IK');
global.IK = IK; global.ACOP = ACOP;
global.UIX = {};
global.ST = { s: [{ n: 'Ombro', pin: 13, mn: 10, mx: 55, inv: false, on: true, t: 52, a: 52 }, { n: 'Garra', pin: 25, mn: 90, mx: 180, inv: false, on: true, t: 120, a: 120 },
  { n: 'Base', pin: 27, mn: 5, mx: 175, inv: false, on: true, t: 90, a: 90 }, { n: 'Cotovelo', pin: 26, mn: 0, mx: 75, inv: false, on: true, t: 14, a: 14 }],
  acop: { o: 1, c: 4, on: true, t: T0, lo: 12, hi: 48 } };
global.N = () => ST.s.length; global.nameOf = i => ST.s[i].n; global.norm = s => String(s).toLowerCase(); global.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
global.T = k => k; global.esc = s => s; global.lang = 'pt';
global.acopOn = () => (ST.acop && ST.acop.on ? ST.acop : null);
const C = eval(UI('controllers.js') + '; ({ CONTROLLERS, ik, ikChain, availableControllers })');
check('the factory 4-servo arm gets the «Ponta» controller (automatic chain from the coupled pair)', C.availableControllers().includes('ik') && C.ikChain().sh === 0 && C.ikChain().el === 3);
const ctl = C.CONTROLLERS.ik;
function drive(stick, steps) {               // stick = { 'joyE.y': 1 } … ; the board then clamps the elbow too (rangeOf), like the firmware
  const log = [];
  for (let k = 0; k < steps; k++) {
    const out = ctl.step({ ST, dt: 0.05, input: c => stick[c] || 0, held: c => !!stick[c] });
    const sh = ST.s[0], el = ST.s[3];
    if (out.pos[0] !== undefined) { sh.t = sh.a = out.pos[0]; }
    if (out.pos[3] !== undefined) { el.t = el.a = out.pos[3]; }
    const r = ACOP.cotRange(T0, sh, el, sh.a), j = { th: sh.a, ph: el.a }, w = IK.forward(j.th, j.ph, 80, 80);
    log.push({ sh: sh.a, el: el.a, lo: r[0], hi: r[1], x: w.x + 55, y: w.y, moved: out.pos[0] !== undefined });
  }
  return log;
}
C.ik.tgt = null;
const fwd = drive({ 'joyE.y': 1 }, 60);
const inside = fwd.every(p => p.el >= p.lo && p.el <= p.hi && p.sh >= 10 && p.sh <= 55);
const mono = fwd.every((p, k) => k === 0 || p.x >= fwd[k - 1].x - 1e-9);
const atEdge = fwd.filter(p => p.moved && (p.el === p.lo || p.el === p.hi));
check(`Ponta forward: elbow always inside the range the shoulder allows (${fwd.filter(p => !(p.el >= p.lo && p.el <= p.hi)).length} outside)`, inside);
check(`Ponta forward: the tip only goes forward (x ${fwd[0].x.toFixed(1)} -> ${fwd[fwd.length - 1].x.toFixed(1)} mm)`, mono && fwd[fwd.length - 1].x > fwd[0].x + 5);
const jumps = fwd.map((p, k) => k ? Math.max(Math.abs(p.sh - fwd[k - 1].sh), Math.abs(p.el - fwd[k - 1].el)) : Math.max(Math.abs(p.sh - 52), Math.abs(p.el - 14)));
check(`Ponta forward: no joint jumps more than 4° per tick (max ${Math.max(...jumps)}°)`, Math.max(...jumps) <= 4);
check(`Ponta forward: the elbow follows the coupled edge (${atEdge.length} steps on the edge, elbow ${fwd[0].el}->${fwd[fwd.length - 1].el}°, shoulder ${fwd[0].sh}->${fwd[fwd.length - 1].sh}°)`, atEdge.length > 0);
// without the table the same push is free to bend the elbow below the coupled minimum: proves the restriction is what holds it
ST.s[0].t = ST.s[0].a = 52; ST.s[3].t = ST.s[3].a = 14; ST.acop.on = false; C.ik.tgt = null;
const free = drive({ 'joyE.y': 1 }, 60);
check(`without the table the IK would take the elbow outside the coupled range (${free.filter(p => p.el < p.lo || p.el > p.hi).length} steps) — so the check above is real`, free.some(p => p.el < p.lo || p.el > p.hi));
ST.acop.on = true;
process.exit(bad ? 1 : 0);
