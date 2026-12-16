/* ---------------- coupled limits (MeArm parallelogram): the elbow's range depends on the shoulder (pure functions, no DOM) ----------------
 * Same maths as src/acop.h (the firmware enforces it; the app only draws it and plans with it, e.g. the «Ponta» controller).
 * Table rows [shoulder, elbowMin, elbowMax] in PHYSICAL degrees (the calibration page's frame), sorted by shoulder.
 * Interpolated linearly, nearest row outside the table, rounded inwards (min up, max down).  Unit test: node tests/acop_test.js
 */
const ACOP = (() => {
  const intervalo = (t, o) => {
    if (!t || !t.length) return [0, 180];
    if (o <= t[0][0]) return [t[0][1], t[0][2]];
    const z = t[t.length - 1]; if (o >= z[0]) return [z[1], z[2]];
    for (let k = 1; k < t.length; k++) if (o <= t[k][0]) {
      const a = t[k - 1], b = t[k], f = (o - a[0]) / (b[0] - a[0]);
      const mn = Math.ceil(a[1] + f * (b[1] - a[1]) - 1e-4), mx = Math.floor(a[2] + f * (b[2] - a[2]) + 1e-4);
      return [mn, Math.max(mn, mx)];
    }
    return [z[1], z[2]];
  };
  const logico = (r, inv) => inv ? [180 - r[1], 180 - r[0]] : [r[0], r[1]];
  const efetivo = (r, lmn, lmx) => { let a = Math.max(r[0], lmn), b = Math.min(r[1], lmx); if (a > b) a = b = lmn > r[1] ? r[1] : r[0]; return [a, b]; };
  const arrasta = (cur, lo, hi, m = 2) => cur < lo ? (lo - cur > m ? cur + m : lo) : cur > hi ? (cur - hi > m ? cur - m : hi) : cur;
  // the elbow's effective range (logical) for a shoulder angle (logical), from the state's servos
  const cotRange = (t, sh, el, ombroLog) => efetivo(logico(intervalo(t, sh.inv ? 180 - ombroLog : ombroLog), el.inv), el.mn, el.mx);
  const fmt = t => t.map(r => `${r[0]}:${r[1]}-${r[2]}`).join(',');
  const sorted = t => t.slice().sort((a, b) => a[0] - b[0]);
  // «Medir aqui»: a row at the shoulder's current angle; the elbow's current angle replaces the nearer edge of the current range
  function medir(t, oFis, cFis) {
    const r = intervalo(t, oFis), row = [oFis, r[0], r[1]], lowEdge = Math.abs(cFis - r[0]) <= Math.abs(cFis - r[1]);
    if (lowEdge) row[1] = cFis; else row[2] = cFis;
    if (row[1] > row[2]) { if (lowEdge) row[2] = row[1]; else row[1] = row[2]; }
    return { t: sorted(t.filter(x => x[0] !== oFis).concat([row])).slice(0, 8), edge: lowEdge ? 'min' : 'max', row };
  }
  return { intervalo, logico, efetivo, arrasta, cotRange, fmt, sorted, medir };
})();
