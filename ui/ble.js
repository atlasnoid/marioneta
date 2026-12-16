/* ---------------- 2.6 Bluetooth transport (Web Bluetooth) ----------------
   The same command lines, state and extras, carried over BLE instead of fetch/WebSocket. Protocol: src/ble_link.h.
   Used when the page is served by a public https host (Cloudflare Pages: it cannot reach http://192.168.4.1) or with ?via=ble.
   Pieces: BT (link + framing) · btCall/btPut · xfetch (drop-in for fetch on /info /ui /foto) · the connect screen (#bt) · PWA bits. */
const BLE_UUID = { svc: 'b1a3c0de-0001-4a7e-9a1f-5a7e4d41524f', rx: 'b1a3c0de-0002-4a7e-9a1f-5a7e4d41524f', tx: 'b1a3c0de-0003-4a7e-9a1f-5a7e4d41524f' };
Object.assign(I18N.pt, {
  btTitle: 'Liga ao braço', btIntro: 'O telemóvel fala com o braço por Bluetooth. Não precisas de mudar de rede Wi-Fi.',
  btBtn: 'Ligar ao braço (Bluetooth)', btConnecting: 'A ligar ao braço…', btReconnecting: 'A religar ao braço…',
  btNone: 'Não encontrei o braço. Está ligado à corrente e perto do telemóvel?', btFail: 'Não consegui ligar: {e}',
  btNoSupport: 'Este navegador não tem Bluetooth na web. No Android usa o Chrome (no iPhone não é possível).',
  btHint: 'Android: liga o Bluetooth e a Localização; se o Chrome pedir «Dispositivos próximos», aceita.',
  btWifi: 'Prefiro Wi-Fi: junta-me à rede «Braco» e abro http://192.168.4.1', btUse: 'Ligação por Bluetooth',
  offlineNoteBle: '<b>Sem ligação ao braço.</b> A religar por Bluetooth…'
});
Object.assign(I18N.en, {
  btTitle: 'Connect to the arm', btIntro: 'The phone talks to the arm over Bluetooth. You do not need to change Wi-Fi network.',
  btBtn: 'Connect to the arm (Bluetooth)', btConnecting: 'Connecting to the arm…', btReconnecting: 'Reconnecting to the arm…',
  btNone: 'Could not find the arm. Is it powered and close to the phone?', btFail: 'Could not connect: {e}',
  btNoSupport: 'This browser has no Web Bluetooth. On Android use Chrome (not possible on iPhone).',
  btHint: 'Android: turn Bluetooth and Location on; if Chrome asks for “Nearby devices”, allow it.',
  btWifi: 'I prefer Wi-Fi: join the “Braco” network and open http://192.168.4.1', btUse: 'Bluetooth link',
  offlineNoteBle: '<b>No connection to the arm.</b> Reconnecting over Bluetooth…'
});
const hostedPage = location.protocol === 'https:' && /[a-z]/i.test(location.hostname) && location.hostname !== 'localhost';
const btSupported = typeof navigator !== 'undefined' && !!navigator.bluetooth;
const via = (() => {
  try { const q = new URLSearchParams(location.search).get('via'); if (q === 'ble' || q === 'wifi') return q; } catch (e) {}
  return hostedPage ? 'ble' : 'wifi';
})();
const onTxt = () => via === 'ble' ? 'Bluetooth' : T('online');
const offText = () => T(via === 'ble' ? 'offlineNoteBle' : 'offlineNote');
const BT = { dev: null, rx: null, tx: null, up: false, want: false, everUp: false, id: 0, pend: new Map(), chunks: [], full: null, lastFrame: 0,
             mtu: 23, tries: 0, rt: 0, chain: Promise.resolve(), msg: '', busy: false, writes: 0, noResp: 0, frames: 0 };
window.__bt = BT;                                   // peek for tests/ble_test.py (BT.xfetch is the drop-in below)
const enc = new TextEncoder(), dec = new TextDecoder();

function btDispatch(text) {
  const i = text.indexOf('|'); if (i < 0) return;
  const head = text.slice(0, i), body = text.slice(i + 1); BT.frames++;
  if (head === '~m') { BT.mtu = Math.max(23, parseInt(body, 10) || 23); return; }
  if (head === '~s') { try { BT.full = JSON.parse(body); BT.lastFrame = Date.now(); btPushed(); } catch (e) {} return; }
  if (head === '~l') {
    let l; try { l = JSON.parse(body); } catch (e) { return; }
    const f = BT.full; if (!f || !f.s || f.s.length !== l.s.length) return;
    l.s.forEach((v, k) => { f.s[k].a = v[0]; f.s[k].t = v[1]; f.s[k].on = !!v[2]; });
    if (l.q && f.seq) { f.seq.run = l.q[0]; f.seq.step = l.q[1]; }
    if (l.r && f.acop) { f.acop.lo = l.r[0]; f.acop.hi = l.r[1]; }
    BT.lastFrame = Date.now(); btPushed(); return;
  }
  const cb = BT.pend.get(head); if (cb) { BT.pend.delete(head); cb.res(body); }
}
let pushT = 0;
function btPushed() { if (pushT) return; pushT = setTimeout(() => { pushT = 0; if (BT.up && typeof poll === 'function') poll(true); }, 40); }
function btNotify(ev) {
  const v = ev.target.value; if (!v || v.byteLength < 1) return;
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  BT.chunks.push(b.slice(1));
  if (b[0] === 69 /* 'E' */) {
    let n = 0; for (const c of BT.chunks) n += c.length;
    const all = new Uint8Array(n); let o = 0; for (const c of BT.chunks) { all.set(c, o); o += c.length; }
    BT.chunks = []; btDispatch(dec.decode(all));
  }
}
function btWrite(bytes) {                           // one GATT write at a time; short lines without response, longer ones with
  const job = async () => {
    if (!BT.rx) throw new Error('ble down'); BT.writes++;
    if (bytes.length <= BT.mtu - 3) { BT.noResp++; await BT.rx.writeValueWithoutResponse(bytes); } else await BT.rx.writeValueWithResponse(bytes);
  };
  const p = BT.chain.then(job); BT.chain = p.catch(() => {}); return p;
}
function btCall(cmd, ms) {
  return new Promise((res, rej) => {
    if (!BT.up && !BT.opening) return rej(new Error('ble down'));
    const id = String(++BT.id % 100000), t = setTimeout(() => { BT.pend.delete(id); rej(new Error('ble timeout')); }, ms || 6000);
    BT.pend.set(id, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
    btWrite(enc.encode(id + '|' + cmd + '\n')).catch(e => { BT.pend.delete(id); clearTimeout(t); rej(e); });
  });
}
async function btPut(name, body) {                  // upload /ui or /foto in pieces; returns {ok, status}
  body = String(body || '').replace(/[\r\n]/g, '').replace(/[\u0080-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  if (!body) { const r = await btCall('@put ' + name + ' 0 0 ', 8000); return { ok: r.startsWith('ok'), status: 200 }; }
  for (let off = 0; off < body.length; off += 300) {
    const r = await btCall('@put ' + name + ' ' + off + ' ' + body.length + ' ' + body.slice(off, off + 300), 8000);
    if (!r.startsWith('ok')) return { ok: false, status: /413/.test(r) ? 413 : 500 };
  }
  return { ok: true, status: 200 };
}
/* Drop-in for fetch() on the robot's /info, /ui and /foto (and POST /ui, /foto) */
async function xfetch(path, o) {
  if (via !== 'ble') return fetch(path, o);
  const name = path.replace(/^\//, '');
  if (o && o.method === 'POST') { const r = await btPut(name, o.body); return { ok: r.ok, status: r.status, text: async () => (r.ok ? 'ok' : 'error') }; }
  const text = await btCall('@' + name, name === 'foto' ? 40000 : 8000);
  return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
}
BT.xfetch = xfetch;
/* state for poll(): the freshest pushed state; asks the arm if nothing came for a while (also proves the link is alive) */
async function btState() {
  if (!BT.up) throw new Error('ble down');
  if (BT.full && Date.now() - BT.lastFrame < 3500) return JSON.stringify(BT.full);
  const t = await btCall('@state', 5000); BT.full = JSON.parse(t); BT.lastFrame = Date.now(); return t;
}
async function btOpen() {
  BT.opening = true; paintBt();
  try {
    const srv = await BT.dev.gatt.connect();
    const svc = await srv.getPrimaryService(BLE_UUID.svc);
    BT.rx = await svc.getCharacteristic(BLE_UUID.rx); BT.tx = await svc.getCharacteristic(BLE_UUID.tx);
    BT.chunks = []; BT.mtu = 23; BT.full = null; BT.chain = Promise.resolve();
    BT.tx.addEventListener('characteristicvaluechanged', btNotify);
    await BT.tx.startNotifications();
    const t = await btCall('@state', 8000); BT.full = JSON.parse(t); BT.lastFrame = Date.now();
    BT.up = true; BT.everUp = true; BT.tries = 0; BT.msg = '';
  } catch (e) { try { BT.dev.gatt.disconnect(); } catch (_) {} BT.rx = null; throw e; }
  finally { BT.opening = false; }
  paintBt();
  if (typeof loadExtras === 'function') loadExtras();
  poll(true);
}
function btDropped() {
  const was = BT.up; BT.up = false; BT.rx = null; BT.chunks = [];
  BT.pend.forEach(cb => cb.rej(new Error('ble closed'))); BT.pend.clear();
  if (was) setOnline(false);
  paintBt(); if (BT.want) btRetry();
}
function btRetry() {
  clearTimeout(BT.rt);
  BT.rt = setTimeout(async () => {
    if (!BT.want || BT.up || !BT.dev) return;
    BT.tries++;
    try { await btOpen(); } catch (e) { paintBt(); btRetry(); }
  }, Math.min(6000, 500 * (BT.tries + 1)));
}
async function btConnect() {                        // must come from a tap: it opens the browser's device chooser
  if (!btSupported || BT.busy) return;
  BT.busy = true; BT.msg = ''; paintBt();
  try {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [BLE_UUID.svc] }, { namePrefix: 'Braco' }], optionalServices: [BLE_UUID.svc] });
    if (BT.dev !== dev) { BT.dev = dev; dev.addEventListener('gattserverdisconnected', btDropped); }
    BT.want = true; BT.tries = 0; await btOpen();
  } catch (e) {
    if (e && e.name === 'NotFoundError' && !BT.dev) BT.msg = ''; else BT.msg = e && e.name === 'NotFoundError' ? T('btNone') : T('btFail', { e: (e && e.message) || e });
    if (BT.dev && BT.want) btRetry();
  } finally { BT.busy = false; paintBt(); }
}
/* ---- the connect screen ---- */
function btEl() {
  let el = document.getElementById('bt'); if (el) return el;
  el = document.createElement('div'); el.id = 'bt'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = '<div class="btbox"><svg class="btlogo" viewBox="46 46 140 140" aria-hidden="true"><rect x="46" y="46" width="140" height="140" rx="30"/><g><circle cx="116" cy="116" r="44"/><circle cx="126" cy="124" r="24"/></g><circle class="dotm" cx="132" cy="128" r="9"/></svg>' +
    '<h1 id="btH"></h1><p id="btP"></p><button type="button" class="btgo" id="btGo"></button><p class="btmsg" id="btMsg" role="status" aria-live="polite"></p><p class="bthint" id="btHint"></p>' +
    (hostedPage ? '<p class="bthint btwifi" id="btWifi"></p>' : '') + '</div>';
  document.body.appendChild(el); document.getElementById('btGo').addEventListener('click', btConnect); return el;
}
function paintBt() {
  if (via !== 'ble') return;
  const el = btEl(), show = !BT.up && (!BT.everUp || BT.tries >= 3 || !BT.want);
  el.hidden = !show; document.body.classList.toggle('btshow', show);
  $('#btH').textContent = T('btTitle'); $('#btP').textContent = T('btIntro'); $('#btHint').textContent = T('btHint');
  const w = $('#btWifi'); if (w) w.textContent = T('btWifi');
  const go = $('#btGo'); go.textContent = BT.busy ? T('btConnecting') : T('btBtn'); go.disabled = !btSupported || BT.busy;
  $('#btMsg').textContent = !btSupported ? T('btNoSupport') : (BT.opening && !BT.busy ? T('btReconnecting') : BT.msg);
}
/* ---- PWA: only on the public https host (the ESP32 does not serve these files) ---- */
if (hostedPage) {
  const l = document.createElement('link'); l.rel = 'manifest'; l.href = 'manifest.webmanifest'; document.head.appendChild(l);
  const a = document.createElement('link'); a.rel = 'apple-touch-icon'; a.href = 'icon-192.png'; document.head.appendChild(a);
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
document.addEventListener('visibilitychange', () => { if (via === 'ble' && !document.hidden && BT.want && !BT.up && BT.dev && !BT.opening) { BT.tries = 0; btRetry(); } });
if (via === 'ble') {
  document.body.classList.add('viaBle'); paintBt();
  // a device the user already allowed (Chrome ≥ 122 keeps the permission): reconnect without asking again
  if (btSupported && navigator.bluetooth.getDevices) navigator.bluetooth.getDevices().then(ds => {
    const d = (ds || []).find(x => /^Braco/.test(x.name || '')); if (!d || BT.dev) return;
    BT.dev = d; d.addEventListener('gattserverdisconnected', btDropped); BT.want = true; BT.tries = 0; btRetry();
  }).catch(() => {});
}
