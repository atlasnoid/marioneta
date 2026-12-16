/* ---------------- phone tilt (DeviceOrientation) ----------------
 * Feeds the "inclinacao" controller with two axes in -1..1 (tilt.y = forward(+)/back, tilt.x = right(+)/left) and drives the
 * spirit-level bubble. Safety rules (all in one place):
 *   - nothing moves until the user presses "Zero" (the neutral pose, e.g. the phone held at 30°), every time the screen opens;
 *   - phone lying flat (within 8° of horizontal) = REST: tilt-driven motion stops and cannot restart until the phone is brought
 *     back inside the dead zone around the zero (so lifting it never sweeps the arm);
 *   - no sensor data for 0.5 s, link down, screen locked/rotated -> stop and wait for the neutral again;
 *   - the firmware stops by itself 500 ms after the last `joy` anyway.
 * Gravity is derived from (beta, gamma) as a vector, so there is no gimbal lock when the phone is held upright, and it is
 * rotated by screen.orientation so landscape works. Needs a SECURE CONTEXT (https or localhost); iOS also asks permission once.
 */
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const TILT_REST_DEG = 8, TILT_MIN_ZERO_DEG = 15, TILT_STALE_MS = 500;
const TILT = { listening: false, since: 0, have: false, last: 0, u: null, perm: false, zero: null, armed: false,
  st: 'init', x: 0, y: 0, dx: 0, dy: 0, sim: { x: 0, y: 0 } };

/* ---- configuration: UIX.comando.inclinacao { zonaMorta, anguloMax, inverterX, inverterY, mapeamento[], botoes[] } ---- */
function tiltDefaultMap() {       // factory 4-DOF arm: 1 shoulder, 2 gripper, 3 base, 4 elbow
  const m = (controlo, atuador, extra) => ({ controlo, atuador, modo: 'velocidade', ganho: 1, ...extra });
  const n = N(), mapeamento = [], botoes = [];
  if (n >= 4) {
    mapeamento.push(m('tilt.y', 1), m('tilt.x', 3), m('joyE.y', 4));
    botoes.push(m('btnMais', 2, { ganho: 0.55, rotulo: { pt: 'Abrir', en: 'Open' } }), m('btnMenos', 2, { ganho: 0.55, rotulo: { pt: 'Fechar', en: 'Close' } }));
  } else {
    if (n >= 1) mapeamento.push(m('tilt.y', 1));
    if (n >= 2) mapeamento.push(m('tilt.x', 2));
    if (n >= 3) botoes.push(m('btnMais', 3), m('btnMenos', 3));
  }
  return { mapeamento, botoes };
}
function tiltBlock() {
  const c = (UIX && UIX.comando && UIX.comando.inclinacao) || {};
  const num = (v, d, a, b) => (v !== null && v !== '' && v !== undefined && isFinite(+v)) ? clamp(+v, a, b) : d;
  const out = { zonaMorta: num(c.zonaMorta, 4, 1, 15), anguloMax: num(c.anguloMax, 25, 10, 50), inverterX: !!c.inverterX, inverterY: !!c.inverterY };
  out.anguloMax = Math.max(out.anguloMax, out.zonaMorta + 5);
  if (Array.isArray(c.mapeamento) || Array.isArray(c.botoes)) { out.mapeamento = c.mapeamento || []; out.botoes = c.botoes || []; }
  else Object.assign(out, tiltDefaultMap());
  return out;
}
function tiltMap() { const b = tiltBlock(); return entriesMap([...b.mapeamento, ...b.botoes]); }
function saveTilt(b) {
  UIX.comando = { ...(UIX.comando || {}), layout: '2joysticks', inclinacao: { zonaMorta: b.zonaMorta, anguloMax: b.anguloMax, inverterX: b.inverterX, inverterY: b.inverterY, mapeamento: b.mapeamento, botoes: b.botoes } };
  saveUIX();
}
function setTiltEntry(control, a, m, g) {    // a: 0-based actuator or -1 (none)
  const b = tiltBlock(), all = [...b.mapeamento, ...b.botoes];
  const old = all.find(e => e.controlo === control), rest = all.filter(e => e.controlo !== control);
  if (a >= 0) rest.push({ controlo: control, atuador: a + 1, modo: m, ganho: g, ...(old && old.rotulo ? { rotulo: old.rotulo } : {}) });
  b.mapeamento = rest.filter(e => !e.controlo.startsWith('btn')); b.botoes = rest.filter(e => e.controlo.startsWith('btn'));
  saveTilt(b);
}

/* ---- sensor ---- */
const tiltSecure = () => window.isSecureContext !== false;
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const tiltNeedsPerm = () => IS_IOS && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';   // Chrome also defines it, but only iOS needs the tap
function tiltOnOrient(e) {
  if (e.beta === null || e.beta === undefined || e.gamma === null || e.gamma === undefined) return;
  const b = e.beta * D2R, g = e.gamma * D2R;
  TILT.u = { x: -Math.sin(g) * Math.cos(b), y: Math.sin(b), z: Math.cos(g) * Math.cos(b) };    // "up" in the device frame
  TILT.have = true; TILT.last = performance.now();
}
function tiltOnRotate() { if (TILT.listening) { TILT.zero = null; TILT.armed = false; } }      // the frame changed: zero again
function tiltStart() {
  if (TILT.listening) return;
  TILT.listening = true; TILT.since = performance.now(); TILT.have = false; TILT.zero = null; TILT.armed = false; TILT.x = TILT.y = 0; TILT.sim = { x: 0, y: 0 };
  if (tiltSecure()) window.addEventListener('deviceorientation', tiltOnOrient);      // iOS delivers nothing until the tap grants permission
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', tiltOnRotate);
  window.addEventListener('orientationchange', tiltOnRotate);
}
function tiltStop() {
  window.removeEventListener('deviceorientation', tiltOnOrient);
  if (screen.orientation && screen.orientation.removeEventListener) screen.orientation.removeEventListener('change', tiltOnRotate);
  window.removeEventListener('orientationchange', tiltOnRotate);
  TILT.listening = false; TILT.zero = null; TILT.armed = false; TILT.x = TILT.y = 0; TILT.have = false; TILT.u = null;
}
async function tiltAsk() {                                   // iOS 13+: must be called from a tap
  try { TILT.perm = (await DeviceOrientationEvent.requestPermission()) === 'granted'; } catch (e) { TILT.perm = false; }
  if (TILT.perm) { TILT.since = performance.now(); window.removeEventListener('deviceorientation', tiltOnOrient); window.addEventListener('deviceorientation', tiltOnOrient); } else toast(T('tiltDenied'));
}
function screenAngle() {
  const a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0);
  return ((a % 360) + 360) % 360;
}
function tiltAngles() {      // angles in the SCREEN frame: fwd = how far the screen is from flat about its x axis (0 flat … 90 upright); roll = right side down (+)
  const u = TILT.u, a = screenAngle(); let sx, sy;
  if (a === 90) { sx = -u.y; sy = u.x; } else if (a === 270) { sx = u.y; sy = -u.x; } else if (a === 180) { sx = -u.x; sy = -u.y; } else { sx = u.x; sy = u.y; }
  return { fwd: Math.atan2(sy, u.z) * R2D, roll: Math.asin(clamp(-sx, -1, 1)) * R2D };
}
const tiltFromFlat = () => Math.acos(clamp(Math.abs(TILT.u.z), 0, 1)) * R2D;    // 0 = lying flat (screen up or down)
function tiltShape(deg, dz, full) {     // dead zone, then 0 at the edge rising to 1 at `full` degrees, gentle near the middle
  const a = Math.abs(deg); if (a <= dz) return 0;
  const b = Math.min(1, (a - dz) / Math.max(1, full - dz));
  return Math.sign(deg) * (0.65 * b * b + 0.35 * b);
}
function tiltUpdate() {        // called every pad tick; sets TILT.st/x/y/dx/dy
  const b = tiltBlock(), now = performance.now();
  let st = 'on', dx = 0, dy = 0;
  if (!tiltSecure()) st = 'insecure';
  else if (!TILT.have) st = now - TILT.since <= 1500 ? 'init' : (tiltNeedsPerm() && !TILT.perm) ? 'perm' : 'sim';   // iOS (and Chrome) expose requestPermission; only iOS needs the tap
  else if (now - TILT.last >= TILT_STALE_MS) st = 'stale';
  else {
    const a = tiltAngles();
    if (tiltFromFlat() < TILT_REST_DEG) st = 'rest';
    else if (!TILT.zero) st = 'needzero';
    else { dx = a.roll - TILT.zero.roll; dy = TILT.zero.fwd - a.fwd; }
  }
  if (st === 'sim') { dx = TILT.sim.x * b.anguloMax; dy = TILT.sim.y * b.anguloMax; TILT.armed = true; }       // no sensor (desktop): drag the bubble
  else if (st === 'on') { if (!TILT.armed && Math.abs(dx) <= b.zonaMorta && Math.abs(dy) <= b.zonaMorta) TILT.armed = true; if (!TILT.armed) st = 'wait'; }
  else TILT.armed = false;
  if (online === false) { TILT.armed = false; if (st === 'on' || st === 'sim') st = 'wait'; }
  TILT.st = st; TILT.dx = dx; TILT.dy = dy;
  if ((st === 'on' || st === 'sim') && TILT.armed) {
    TILT.x = (b.inverterX ? -1 : 1) * tiltShape(dx, b.zonaMorta, b.anguloMax);
    TILT.y = (b.inverterY ? -1 : 1) * tiltShape(dy, b.zonaMorta, b.anguloMax);
  } else { TILT.x = 0; TILT.y = 0; }
}
async function tiltZeroBtn() {
  if (!tiltSecure()) return;
  if (TILT.st === 'perm') { await tiltAsk(); return; }
  if (TILT.st === 'sim') { TILT.sim = { x: 0, y: 0 }; return; }
  if (!TILT.have || !TILT.u) return toast(T('tiltNoData'));
  if (tiltFromFlat() < TILT_MIN_ZERO_DEG) return toast(T('tiltTooFlat', { n: TILT_MIN_ZERO_DEG }));
  const a = tiltAngles(); TILT.zero = { fwd: a.fwd, roll: a.roll }; TILT.armed = true; toast(T('tiltZeroed'));
}

/* ---- bubble / level ---- */
const BUB = { R: 86, TRAVEL: 76 };
function tiltPaint() {
  const panel = $('#tiltPanel'); if (!panel || panel.hidden) return;
  const b = tiltBlock(), st = TILT.st, svg = $('#bubbleSvg'), map = tiltMap();
  const live = st === 'on' || st === 'sim';
  const fx = clamp(TILT.dx / b.anguloMax, -1, 1), fy = clamp(TILT.dy / b.anguloMax, -1, 1);
  const bb = $('.bb', svg);
  bb.setAttribute('cx', (100 + fx * BUB.TRAVEL).toFixed(1)); bb.setAttribute('cy', (100 - fy * BUB.TRAVEL).toFixed(1));
  bb.setAttribute('class', 'bb ' + (live && TILT.armed ? 'live' : st === 'wait' ? 'wait' : 'idle'));
  $('.dz', svg).setAttribute('r', (b.zonaMorta / b.anguloMax * BUB.TRAVEL).toFixed(1));
  svg.classList.toggle('rest', st === 'rest');
  const nm = c => { const m = map[c]; return m ? nameOf(m.a) : T('mapNone'); };
  const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v));
  const showNum = st === 'on' || st === 'wait' || st === 'sim';
  $('#tiltRead').innerHTML = `<span><i>↕</i> ${esc(nm('tilt.y'))} <b>${showNum ? sgn(TILT.dy) + '°' : '–'}</b></span><span><i>↔</i> ${esc(nm('tilt.x'))} <b>${showNum ? sgn(TILT.dx) + '°' : '–'}</b></span>`;
  const msgKey = { insecure: 'tiltInsecure', perm: 'tiltPerm', init: 'tiltInit', sim: 'tiltSim', stale: 'tiltStale', rest: 'tiltRest', needzero: 'tiltNeedZero', wait: online === false ? 'tiltOffline' : 'tiltWait', on: 'tiltOn' }[st];
  const msg = $('#tiltMsg'); msg.textContent = T(msgKey); msg.dataset.st = st;
  const z = $('#tiltZero');
  z.textContent = st === 'perm' ? T('tiltEnable') : st === 'sim' ? T('tiltCenter') : T('tiltZero');
  z.disabled = st === 'insecure' || st === 'init';
  z.classList.toggle('pulse', st === 'needzero' || st === 'perm');
  const lk = $('#tiltSecureLink');
  const canHttps = !tiltSecure() && location.protocol === 'http:' && INFO && Array.isArray(INFO.caps) && INFO.caps.includes('https');
  lk.hidden = !canHttps;
  if (canHttps) { lk.href = 'https://' + location.hostname + (INFO.httpsPort && INFO.httpsPort !== 443 ? ':' + INFO.httpsPort : '') + '/'; lk.textContent = T('tiltOpenSecure'); }
  const hh = $('#tiltHelp'); hh.hidden = tiltSecure() || canHttps; hh.textContent = T('tiltInsecureHint');
  svg.setAttribute('aria-label', T('tiltLevel'));
}
function tiltWire() {
  $('#tiltZero').addEventListener('click', tiltZeroBtn);
  const svg = $('#bubbleSvg'); let pid = null;
  const upd = e => {                 // no sensor: the bubble is a mouse/finger "tilt simulator"
    if (TILT.st !== 'sim') return;
    const r = svg.getBoundingClientRect(), k = 200 / r.width, b = tiltBlock();
    const x = ((e.clientX - r.left) * k - 100) / BUB.TRAVEL, y = -((e.clientY - r.top) * k - 100) / BUB.TRAVEL;
    TILT.sim = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
  };
  svg.addEventListener('pointerdown', e => { if (TILT.st !== 'sim') return; pid = e.pointerId; try { svg.setPointerCapture(pid); } catch (_) {} upd(e); e.preventDefault(); });
  svg.addEventListener('pointermove', e => { if (e.pointerId === pid) upd(e); });
  const end = e => { if (e.pointerId !== pid) return; pid = null; TILT.sim = { x: 0, y: 0 }; };           // let go -> neutral (like a stick)
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => svg.addEventListener(ev, end));
}
