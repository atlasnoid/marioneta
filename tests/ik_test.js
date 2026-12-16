// Unit test for ui/ik.js (pure functions). Run: node tests/ik_test.js
const fs = require('fs'), path = require('path');
const IK = eval(fs.readFileSync(path.join(__dirname, '..', 'ui', 'ik.js'), 'utf8') + '; IK');
let bad = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) bad++; };
const L1 = 80, L2 = 80;
let worst = 0;
for (let x = 40; x <= 150; x += 10) for (let y = -60; y <= 120; y += 10) {
  const s = IK.solve(x, y, L1, L2);
  if (!s.reachable) continue;
  const f = IK.forward(s.theta1, s.phi, L1, L2);
  worst = Math.max(worst, Math.hypot(f.x - x, f.y - y));
}
check(`forward(solve(p)) == p over the workspace (worst error ${worst.toExponential(1)} mm)`, worst < 1e-6);
const far = IK.solve(500, 0, L1, L2);
check('unreachable point is pulled to the workspace edge', !far.reachable && Math.abs(Math.hypot(far.x, far.y) - (L1 + L2)) < 0.01);
const near = IK.solve(0, 0, L1, L2);
check('point inside the dead zone is pushed out, no NaN', Number.isFinite(near.theta1) && Number.isFinite(near.phi));
const s = IK.solve(100, 60, L1, L2);
check('elbow-up solution: bend phi in [0, 180]', s.phi >= 0 && s.phi <= 180);
process.exit(bad ? 1 : 0);
