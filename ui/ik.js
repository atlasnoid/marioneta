/* ---------------- analytic inverse kinematics for a planar 2-link arm (pure functions, no DOM) ----------------
 * Used by the "ik" controller of the 4-DOF arm: the stick moves the TIP (reach r, height z) and the angles are computed.
 * Geometry (vertical plane through the base axis, shoulder joint at the origin):
 *   theta1 = elevation of the upper arm from horizontal, phi = bend of the elbow (0 = straight), psi = theta1 - phi = forearm direction.
 *   wrist = L1*(cos theta1, sin theta1) + L2*(cos psi, sin psi);  the gripper points horizontally, so tip = wrist + (L3, 0).
 * Servo angle = zero + sign * (theta1 | phi), see "calibracao" in the profile.
 */
const IK = (() => {
  const D = Math.PI / 180, clampv = (v, a, b) => Math.max(a, Math.min(b, v));
  // wrist (x, y) -> { theta1, phi } in degrees, elbow up. Unreachable points are pulled onto the nearest reachable one.
  function solve(x, y, L1, L2) {
    let d = Math.hypot(x, y);
    const dmax = L1 + L2 - 1e-3, dmin = Math.abs(L1 - L2) + 1e-3;
    const reachable = d >= dmin && d <= dmax;
    if (d > dmax) { x *= dmax / d; y *= dmax / d; d = dmax; }
    if (d < dmin) { if (d < 1e-6) { x = dmin; y = 0; } else { x *= dmin / d; y *= dmin / d; } d = dmin; }
    const alpha = Math.acos(clampv((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const theta1 = Math.atan2(y, x) + alpha;
    const ex = L1 * Math.cos(theta1), ey = L1 * Math.sin(theta1);
    const psi = Math.atan2(y - ey, x - ex);
    return { theta1: theta1 / D, phi: (theta1 - psi) / D, x, y, reachable };
  }
  function forward(theta1, phi, L1, L2) {
    const t = theta1 * D, p = (theta1 - phi) * D;
    return { x: L1 * Math.cos(t) + L2 * Math.cos(p), y: L1 * Math.sin(t) + L2 * Math.sin(p) };
  }
  return { solve, forward };
})();
