/* ---------------- control pad (remote control surface) ----------------
 * Two virtual sticks + two hold ("spring") buttons feed the active CONTROLLER (controllers.js), which turns them into
 * joint speeds (`joy …`, integrated and stopped by the firmware; stops exactly where it is on release and by itself after
 * 500 ms of silence) and/or joint positions (normal move commands). The mapping lives in the robot profile (UIX.comando).
 */
const dev = {}, gdev = {}, held = {};
let tiltPicked = false;                 // the user chose «Inclinação» in this session: on plain http show its explanation instead of standing in with Toque
const wasOn = {}, reeng = {};          // 2.5.2 «Toque»: servos seen engaged in this session (autosolta releases them after 2 s still); re-engagement already asked
let padTimer = 0, padOn = false, gpPrev = [], lastJoy = '', lastPos = {}, padLayer = 0, padLast = 0, editLayer = 0;
const inputOf = c => (Math.abs(gdev[c] || 0) > Math.abs(dev[c] || 0) ? gdev[c] || 0 : dev[c] || 0);
const heldOf = c => !!held[c] || Math.abs(gdev[c] || 0) > 0.08;
function curCtl() {
  const cfg = cmdCfg(); const av = availableControllers(); let id = av.includes(cfg.controlador) ? cfg.controlador : (av[0] || 'juntas');
  if (id === 'inclinacao' && !tiltSecure() && !tiltPicked && av.includes('toque')) id = 'toque';          // tilt needs https: on plain http the touch sticks stand in (nothing is saved)
 padLayer = clamp(padLayer, 0, cfg.camadas.length - 1); return { cfg, ctl: CONTROLLERS[id], id };
}
const ownMap = id => id === 'inclinacao' ? tiltMap() : id === 'toque' ? toqueMap() : null;           // controllers with a single mapping (no layers)
const ctlMap = (id, cfg) => ownMap(id) || layerMap(cfg, padLayer);
function tiltSync() { if (padOn && curCtl().id === 'inclinacao') tiltStart(); else tiltStop(); }

function setMapEntry(layer, control, a, m, g) {      // a: 0-based actuator or -1 (none)
  const cfg = cmdCfg(), L = cfg.camadas[layer], all = [...(L.mapeamento || []), ...(L.botoes || [])];
  const old = all.find(e => e.controlo === control), rest = all.filter(e => e.controlo !== control);
  if (a >= 0) rest.push({ controlo: control, atuador: a + 1, modo: m, ganho: g, ...(old && old.rotulo ? { rotulo: old.rotulo } : {}) });
  L.mapeamento = rest.filter(e => e.controlo.startsWith('joy')); L.botoes = rest.filter(e => e.controlo.startsWith('btn'));
  saveCmd(cfg);
}
const ctlLabel = c => T('ctl_' + c.replace('.', '_'));
const rotulo = (e, sign) => { if (!e) return ''; const r = e.r; if (r && typeof r === 'object') return r[lang] || r.pt || r.en || ''; if (r) return r; return (sign > 0 ? '+ ' : '− ') + nameOf(e.a); };

function makeStick(el, mode, onChange) {
  const base = $('.base', el), knob = $('.knob', el); let pid = null;
  const upd = e => {
    const r = base.getBoundingClientRect(), kr = knob.getBoundingClientRect().width / 2;
    const tx = r.width / 2 - kr, ty = r.height / 2 - kr;
    let x = mode === 'xy' ? (e.clientX - (r.left + r.width / 2)) / tx : 0;
    let y = -(e.clientY - (r.top + r.height / 2)) / ty;
    if (mode === 'xy') { const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } } else y = clamp(y, -1, 1);
    x = clamp(x, -1, 1);
    knob.style.transform = `translate(${(x * tx).toFixed(1)}px,${(-y * ty).toFixed(1)}px)`;
    onChange(x, y, true);
  };
  base.addEventListener('pointerdown', e => { if (pid !== null) return; pid = e.pointerId; try { base.setPointerCapture(pid); } catch (_) {} el.classList.add('active'); upd(e); e.preventDefault(); });
  base.addEventListener('pointermove', e => { if (e.pointerId === pid) upd(e); });
  const end = e => { if (e.pointerId !== pid) return; pid = null; el.classList.remove('active'); knob.style.transform = ''; onChange(0, 0, false); };
  base.addEventListener('pointerup', end); base.addEventListener('pointercancel', end); base.addEventListener('lostpointercapture', end);
}
function padInit() {
  tiltWire();
  makeStick($('#stickL'), 'xy', (x, y, h) => { dev['joyE.x'] = x; dev['joyE.y'] = y; held['joyE.x'] = held['joyE.y'] = h; });
  makeStick($('#stickR'), 'y', (x, y, h) => { dev['joyD.y'] = y; dev['joyD.x'] = 0; held['joyD.y'] = held['joyD.x'] = h; });
  document.querySelectorAll('.grip').forEach(b => {
    const c = b.dataset.g === '1' ? 'btnMais' : 'btnMenos';
    const set = on => { b.classList.toggle('down', on); held[c] = on; dev[c] = on ? 1 : 0; };
    b.addEventListener('pointerdown', e => { try { b.setPointerCapture(e.pointerId); } catch (_) {} set(true); e.preventDefault(); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, () => set(false)));
  });
  $('#padPts').addEventListener('click', e => {
    const b = e.target.closest('.ppt'); if (!b) return; const i = +b.dataset.i;
    if (!ST.s[i].on) return toast(T('padLoose'));                       // never engage a released servo from the pad
    goPoint(i, +b.dataset.k); paintPadPts();
  });
  $('#padPoses').addEventListener('click', e => { const b = e.target.closest('button'); if (b) send(b.dataset.cmd).then(() => poll(true)); });
  $('#padLayers').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { padLayer = +b.dataset.l; zeroInputs(); paintPad(); } });
  $('#padHomeBtn').addEventListener('click', () => send('casa').then(() => poll(true)));
  $('#padBack').addEventListener('click', () => { $('#v-pad').classList.remove('edit'); setView('move'); });
  $('#padStop').addEventListener('click', stopAll);
  $('#padMapBtn').addEventListener('click', () => { $('#v-pad').classList.toggle('edit'); editLayer = padLayer; paintMapEditor(); zeroInputs(); });
  $('#mapDone').addEventListener('click', () => { $('#v-pad').classList.remove('edit'); paintPad(); });
  $('#mapEditor').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset, cfg = cmdCfg();
    if (d.ctl) { tiltPicked = d.ctl === 'inclinacao'; cfg.controlador = d.ctl; saveCmd(cfg); tiltSync(); }
    else if (d.ts) { const tb = tiltBlock(), lim = { zonaMorta: [1, 15], anguloMax: [10, 50] }[d.ts]; tb[d.ts] = clamp(tb[d.ts] + (+d.d), lim[0], lim[1]); if (d.ts === 'anguloMax' || d.ts === 'zonaMorta') tb.anguloMax = Math.max(tb.anguloMax, tb.zonaMorta + 5); saveTilt(tb); }
    else if (d.layer !== undefined) editLayer = +d.layer;
    else if (d.addlayer) { if (cfg.camadas.length < 4) { cfg.camadas.push({ nome: '', mapeamento: [], botoes: [] }); editLayer = cfg.camadas.length - 1; saveCmd(cfg); } }
    else if (d.rmlayer) { if (cfg.camadas.length > 1) { cfg.camadas.splice(editLayer, 1); editLayer = Math.max(0, editLayer - 1); saveCmd(cfg); } }
    else {
      const row = b.closest('[data-c]'); if (!row) return; const c = row.dataset.c, cid = curCtl().id, om = ownMap(cid);
      const m = (om || layerMap(cfg, editLayer))[c] || { a: -1, m: 'velocidade', g: 1 }, set = (a, mo, g) => cid === 'inclinacao' ? setTiltEntry(c, a, mo, g) : cid === 'toque' ? setToqueEntry(c, a, mo, g) : setMapEntry(editLayer, c, a, mo, g);
      if (d.m) set(m.a, d.m, m.g);
      if (d.gd) set(m.a, m.m, clamp(Math.round((m.g + (+d.gd)) * 100) / 100, 0.25, 2));
    }
    paintMapEditor(); paintPad();
  });
  $('#mapEditor').addEventListener('change', e => {
    const cfg = cmdCfg();
    if (e.target.id === 'layerName') { cfg.camadas[editLayer].nome = e.target.value.trim().slice(0, 12); saveCmd(cfg); paintMapEditor(); paintPad(); return; }
    if (e.target.dataset.tinv) { const tb = tiltBlock(); tb['inverter' + e.target.dataset.tinv] = e.target.checked; saveTilt(tb); paintMapEditor(); paintPad(); return; }
    const sel = e.target.closest('select'); if (!sel) return; const c = sel.closest('[data-c]').dataset.c, cid = curCtl().id;
    const m = (ownMap(cid) || layerMap(cfg, editLayer))[c] || { m: 'velocidade', g: 1 };
    if (cid === 'inclinacao') setTiltEntry(c, +sel.value, m.m, m.g); else if (cid === 'toque') setToqueEntry(c, +sel.value, m.m, m.g); else setMapEntry(editLayer, c, +sel.value, m.m, m.g);
    paintMapEditor(); paintPad();
  });
  const fs = $('#padFs');
  if (!document.documentElement.requestFullscreen) fs.hidden = true;
  fs.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });
  $('#v-pad').addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('blur', zeroInputs);
  document.addEventListener('visibilitychange', () => { if (document.hidden) zeroInputs(); });
}
function zeroInputs() {
  for (const c of CONTROLS) { dev[c] = 0; held[c] = false; }
  TILT.armed = false; TILT.x = TILT.y = 0;                          // after any interruption the tilt waits for the neutral again
  document.querySelectorAll('.grip').forEach(b => b.classList.remove('down'));
  ik.tgt = null;
  if (lastJoy) { send('joy', 'pad'); lastJoy = ''; }
}

function paintMapEditor() {
  if (!ST) return; const cfg = cmdCfg(); editLayer = clamp(editLayer, 0, cfg.camadas.length - 1);
  const avail = availableControllers(), { id } = curCtl(), map = ownMap(id) || layerMap(cfg, editLayer);
  $('#mapEditor h3').textContent = T('mapTitle'); $('#mapEditor p').textContent = T('mapHint'); $('#mapDone').textContent = T('mapDone');
  $('#mapCtl').innerHTML = avail.length > 1 ? `<div class="ed-label">${esc(T('mapController'))}</div><div class="seg2">${avail.map(c => `<button type="button" data-ctl="${c}" aria-pressed="${c === id}">${esc(T('ctrl_' + c))}</button>`).join('')}</div>` : '';
  if (id === 'ik') {
    const ch = ikChain();
    $('#mapLayers').innerHTML = ''; $('#mapEditor .rows2').innerHTML = `<p class="hint">${esc(T('mapIkNote', { l1: ch ? ch.L1 : '?', l2: ch ? ch.L2 : '?' }))}</p>`; return;
  }
  if (id === 'inclinacao') {
    const tb = tiltBlock(), opts = sel => `<option value="-1">${esc(T('mapNone'))}</option>` + ST.s.map((s, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${i + 1} · ${esc(nameOf(i))}</option>`).join('');
    const step = (k, v, u, d) => `<div class="trow"><span>${esc(T('tilt_' + k))}</span><div class="gain"><button type="button" data-ts="${k}" data-d="${-d}" aria-label="−">−</button><span>${k === 'zonaMorta' ? '±' : ''}${v}${u}</span><button type="button" data-ts="${k}" data-d="${d}" aria-label="+">+</button></div></div>`;
    const sw = (k, on) => `<label class="switch"><input type="checkbox" data-tinv="${k}" ${on ? 'checked' : ''}><span class="sw"></span><span class="t">${esc(T('tiltInv' + k))}</span></label>`;
    $('#mapLayers').innerHTML = `<div class="ed-label">${esc(T('tiltSettings'))}</div><div class="tset">${step('zonaMorta', tb.zonaMorta, '°', 1)}${step('anguloMax', tb.anguloMax, '°', 5)}${sw('Y', tb.inverterY)}${sw('X', tb.inverterX)}</div><p class="hint small">${esc(T('tiltZeroHint'))}</p>`;
    $('#mapEditor .rows2').innerHTML = TILT_CONTROLS.map(c => { const m = map[c], isTilt = c.startsWith('tilt');
      return `<div class="maprow" data-c="${c}"><div class="lbl">${esc(ctlLabel(c))}</div>
      <select aria-label="${esc(ctlLabel(c))}">${opts(m ? m.a : -1)}</select>
      ${isTilt ? '<span></span>' : `<div class="seg2"><button type="button" data-m="velocidade" aria-pressed="${!m || m.m === 'velocidade'}">${esc(T('mapSpeed'))}</button><button type="button" data-m="posicao" aria-pressed="${!!m && m.m === 'posicao'}">${esc(T('mapPos'))}</button></div>`}
      <div class="gain"><button type="button" data-gd="-0.25" aria-label="−">−</button><span>${m ? m.g.toFixed(2).replace(/0$/, '') : '1'}×</span><button type="button" data-gd="0.25" aria-label="+">+</button></div></div>`; }).join('');
    return;
  }
  if (id === 'toque') {
    $('#mapLayers').innerHTML = '';
    const opts = sel => `<option value="-1">${esc(T('mapNone'))}</option>` + ST.s.map((s, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${i + 1} · ${esc(nameOf(i))}</option>`).join('');
    $('#mapEditor .rows2').innerHTML = TOQUE_CONTROLS.map(c => { const m = map[c];
      return `<div class="maprow" data-c="${c}"><div class="lbl">${esc(ctlLabel(c))}</div>
      <select aria-label="${esc(ctlLabel(c))}">${opts(m ? m.a : -1)}</select>
      <div class="seg2"><button type="button" data-m="velocidade" aria-pressed="${!m || m.m === 'velocidade'}">${esc(T('mapSpeed'))}</button><button type="button" data-m="posicao" aria-pressed="${!!m && m.m === 'posicao'}">${esc(T('mapPos'))}</button></div>
      <div class="gain"><button type="button" data-gd="-0.25" aria-label="−">−</button><span>${m ? m.g.toFixed(2).replace(/0$/, '') : '1'}×</span><button type="button" data-gd="0.25" aria-label="+">+</button></div></div>`; }).join('');
    return;
  }
  $('#mapLayers').innerHTML = `<div class="ed-label">${esc(T('mapLayers'))}</div><div class="seg2 wrap">${cfg.camadas.map((l, i) => `<button type="button" data-layer="${i}" aria-pressed="${i === editLayer}">${esc(layerName(cfg, i) || T('layerN', { n: i + 1 }))}</button>`).join('')}${cfg.camadas.length < 4 ? `<button type="button" data-addlayer="1">+</button>` : ''}</div>
    <div class="layer-tools"><input type="text" id="layerName" maxlength="12" value="${esc(cfg.camadas[editLayer].nome || '')}" placeholder="${esc(T('mapLayerName'))}" autocomplete="off">${cfg.camadas.length > 1 ? `<button type="button" class="ghost" data-rmlayer="1">${esc(T('mapRemoveLayer'))}</button>` : ''}</div>`;
  const opts = sel => `<option value="-1">${esc(T('mapNone'))}</option>` + ST.s.map((s, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${i + 1} · ${esc(nameOf(i))}</option>`).join('');
  $('#mapEditor .rows2').innerHTML = CONTROLS.map(c => { const m = map[c];
    return `<div class="maprow" data-c="${c}"><div class="lbl">${esc(ctlLabel(c))}</div>
      <select aria-label="${esc(ctlLabel(c))}">${opts(m ? m.a : -1)}</select>
      <div class="seg2"><button type="button" data-m="velocidade" aria-pressed="${!m || m.m === 'velocidade'}">${esc(T('mapSpeed'))}</button><button type="button" data-m="posicao" aria-pressed="${!!m && m.m === 'posicao'}">${esc(T('mapPos'))}</button></div>
      <div class="gain"><button type="button" data-gd="-0.25" aria-label="−">−</button><span>${m ? m.g.toFixed(2).replace(/0$/, '') : '1'}×</span><button type="button" data-gd="0.25" aria-label="+">+</button></div></div>`; }).join('');
}
function paintPad() {
  if (!ST) return;
  const { cfg, ctl, id } = curCtl(), tm = id === 'inclinacao', map = ctlMap(id, cfg);
  const env = { ST, map, cfg };
  $('#v-pad').classList.toggle('tilt', tm); $('#v-pad').classList.toggle('toque', id === 'toque'); $('#tiltPanel').hidden = !tm;
  { const g = $('.pad-grip'), pp = $('#padPts'), want = tm ? $('#tiltRight') : $('.pad-mid'); if (g.parentNode !== want) { want.appendChild(pp); want.appendChild(g); } }
  const used = id === 'ik' ? [] : [...new Set(Object.values(map).map(e => e.a))];
  const loose = id === 'ik' ? !!(ikChain() && ST.s.some((s, i) => !s.on && [ikChain().base, ikChain().sh, ikChain().el, ikChain().gr].includes(i))) : used.some(i => !ST.s[i].on);
  $('#padBanner').hidden = !loose; $('#padBannerTxt').textContent = T('padLoose'); $('#padHomeBtn').textContent = T('padHome');
  const cap = ctl.captions(env); $('#stickL .cap').innerHTML = cap.L; $('#stickR .cap').innerHTML = cap.R;
  const lk = id === 'ik' ? (k => k === 'joyE.x' || k === 'joyE.y' || k === 'joyD.y') : (k => !!map[k]);
  $('#stickL').classList.toggle('dim', !(lk('joyE.x') || lk('joyE.y'))); $('#stickR').classList.toggle('dim', !(lk('joyD.x') || lk('joyD.y')));
  let bm = map.btnMais, bl = map.btnMenos;
  if (id === 'ik') { const ch = ikChain(); bm = bl = ch && ch.gr >= 0 ? { a: ch.gr, r: undefined } : null; }
  $('.grip[data-g="1"] b').textContent = rotulo(bm, 1) || '+'; $('.grip[data-g="-1"] b').textContent = rotulo(bl, -1) || '−';
  const gs = e => e ? `${nameOf(e.a)} · ${ST.s[e.a].on ? ST.s[e.a].a + '°' : T('loose').toLowerCase()}` : T('mapNone');
  $('.grip[data-g="1"] small').textContent = gs(bm); $('.grip[data-g="-1"] small').textContent = gs(bl);
  $('.grip[data-g="1"]').classList.toggle('dim', !bm); $('.grip[data-g="-1"]').classList.toggle('dim', !bl);
  if (tm) tiltPaint();
  paintPadPts(bm, bl);
  const lay = $('#padLayers'); const showL = id === 'juntas' && cfg.camadas.length > 1; lay.hidden = !showL;
  if (showL) lay.innerHTML = cfg.camadas.map((l, i) => `<button type="button" data-l="${i}" aria-pressed="${i === padLayer}">${esc(layerName(cfg, i))}</button>`).join('');
  const f = favs(); let list = ST.p.filter(p => f.includes(p.id)); if (!list.length) list = ST.p.slice(0, 5);
  const hasHome = list.some(p => /^(casa|home)$/i.test(p.n.trim()));
  const html = (hasHome ? '' : `<button data-cmd="casa">⌂ ${esc(T('padHome'))}</button>`) + list.map(p => `<button data-cmd="pose go ${p.id}">${esc(p.n)}</button>`).join('');
  if ($('#padPoses').dataset.sig !== html) { $('#padPoses').dataset.sig = html; $('#padPoses').innerHTML = html; }
}
/* preset points on the pad: the gripper's points (and any point marked «show in Control») as quick buttons next to Open / Close */
function gripActs() {
  const { cfg, id } = curCtl(), map = ctlMap(id, cfg), set = new Set();
  if (id === 'ik') { const ch = ikChain(); if (ch && ch.gr >= 0) set.add(ch.gr); } else [map.btnMais, map.btnMenos].forEach(e => { if (e) set.add(e.a); });
  return set;
}
function paintPadPts() {
  const box = $('#padPts'); if (!box || !ST) return;
  const ga = gripActs(), list = [];
  ST.s.forEach((s, i) => pointsOf(i).forEach((p, k) => { if (p.c === undefined ? ga.has(i) : !!p.c) list.push({ i, k, p }); }));
  const multi = new Set(list.map(x => x.i)).size > 1;
  const sig = JSON.stringify([list.map(x => [x.i, x.k, x.p.n, x.p.a]), multi, lang, ST.s.map(s => s.on)]);
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.innerHTML = list.slice(0, 6).map(x => `<button type="button" class="ppt${ST.s[x.i].on ? '' : ' dim'}" data-i="${x.i}" data-k="${x.k}" title="${esc(nameOf(x.i) + ' · ' + x.p.n + ' · ' + x.p.a + '°')}"><b>${esc(x.p.n)}</b>${multi ? `<small>${esc(nameOf(x.i))}</small>` : `<small>${x.p.a}°</small>`}</button>`).join('');
  }
  box.hidden = !list.length;
  box.querySelectorAll('.ppt').forEach(b => { const s = ST.s[+b.dataset.i], p = pointsOf(+b.dataset.i)[+b.dataset.k]; b.classList.toggle('on', !!p && s.on && Math.abs(s.t - p.a) <= 1); });
}
function padTick() {
  const now = performance.now(), dt = Math.min(0.12, (now - padLast) / 1000); padLast = now;
  readGamepad();
  if (!ST || $('#v-pad').classList.contains('edit')) return;
  const { cfg, ctl, id } = curCtl();
  if (id === 'inclinacao') { tiltUpdate(); tiltPaint(); dev['tilt.x'] = TILT.x; dev['tilt.y'] = TILT.y; held['tilt.x'] = held['tilt.y'] = TILT.armed; }
  if (online === false || document.hidden) { if (lastJoy || Object.keys(lastPos).length) { zeroInputs(); for (const k in lastPos) delete lastPos[k]; } return; }     // link down: stop everything (the firmware also stops after 500 ms)
  if (id === 'toque') {                                                                       // a servo the board released after 2 s still (autosolta) is re-engaged where it was, on the first deflection
    const map = ctlMap(id, cfg);
    ST.s.forEach((s, i) => { if (s.on) { wasOn[i] = true; delete reeng[i]; } });
    for (const c of TOQUE_CONTROLS) {
      const m = map[c]; if (!m || !heldOf(c) || Math.abs(inputOf(c)) < 0.08 && !c.startsWith('btn')) continue;
      const s = ST.s[m.a]; if (s && !s.on && wasOn[m.a] && !(m.a in reeng)) { reeng[m.a] = now; send(`${m.a + 1} ${s.a}`, 'reeng' + m.a); }
    }
  }
  const out = ctl.step({ ST, dt, cfg, map: ctlMap(id, cfg), input: inputOf, held: heldOf });
  const ks = Object.keys(out.vel);
  if (ks.length) { const cmd = 'joy ' + ks.map(k => `${+k + 1}:${out.vel[k].toFixed(2)}`).join(','); send(cmd, 'pad'); lastJoy = cmd; }
  else if (lastJoy) { send('joy', 'pad'); lastJoy = ''; }                                 // stop once on release (the firmware also stops by itself)
  for (const k in out.pos) { const t = out.pos[k]; if (lastPos[k] !== t) { lastPos[k] = t; send(`${+k + 1} ${t}`, 'padpos' + k); } }
  for (const k in lastPos) if (!(k in out.pos)) delete lastPos[k];
}
function readGamepad() {
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  const g = [...gps].find(x => x && x.connected);
  for (const c of CONTROLS) gdev[c] = 0;
  if (!g) return;
  const ax = i => (g.axes[i] || 0), bt = i => (g.buttons[i] ? g.buttons[i].value : 0);
  gdev['joyE.x'] = ax(0); gdev['joyE.y'] = -ax(1); gdev['joyD.x'] = ax(2); gdev['joyD.y'] = -ax(3);
  gdev.btnMais = bt(6) > 0.15 ? bt(6) : 0; gdev.btnMenos = bt(7) > 0.15 ? bt(7) : 0;
  const edge = i => { const p = g.buttons[i] && g.buttons[i].pressed; const was = gpPrev[i]; gpPrev[i] = p; return p && !was; };
  const f = favs(); let list = ST ? ST.p.filter(p => f.includes(p.id)) : []; if (!list.length && ST) list = ST.p.slice(0, 5);
  [0, 1, 2, 3].forEach(n => { if (edge(n) && list[n]) send('pose go ' + list[n].id); });
  const nl = cmdCfg().camadas.length;
  if (edge(4) && nl > 1) { padLayer = (padLayer + nl - 1) % nl; zeroInputs(); paintPad(); }      // LB / RB switch layers
  if (edge(5) && nl > 1) { padLayer = (padLayer + 1) % nl; zeroInputs(); paintPad(); }
  if (edge(8)) stopAll();
  if (edge(9)) send('casa');
}
function padStart() { if (padOn) return; padOn = true; padLast = performance.now(); padTimer = setInterval(padTick, 50); paintMapEditor(); tiltSync(); }
function padStop() { padOn = false; clearInterval(padTimer); zeroInputs(); tiltStop(); }
function stopAll() {
  stopHolds(); queue.length = 0; zeroInputs(); lastJoy = '';
  send('solta todos').then(t => { toast(t ? T('released') : T('offline')); poll(true); });
}
