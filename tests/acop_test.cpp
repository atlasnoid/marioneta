// Unit test of the coupled limits (src/acop.h): interpolation, parsing and the elbow drag, with the SAME functions the firmware uses.
//   c++ -std=c++17 -Wall -o /tmp/acop_test tests/acop_test.cpp && /tmp/acop_test
// The small simulator below mirrors loopBody()/avanca()/acopAlvo() in src/main.cpp: one shoulder degree per tick, the elbow
// dragged in the same tick, the elbow's target re-clamped to the shoulder's current angle.
#include "../src/acop.h"
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <string>

static int fails = 0, passes = 0;
#define CHECK(c, ...) do { if (c) passes++; else { fails++; printf("FAIL %s:%d  ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static void range(const Acop& t, float o, int& a, int& b) { acopIntervalo(t, o, a, b); }

// ---- firmware mirror (logical frame; fisico = inv ? 180 - a : a)
struct Sim {
  Acop t; bool invO = false, invC = false; int limMin = 0, limMax = 180;
  int sh, shT, el, elT, ped;            // shoulder angle/target, elbow angle/target, elbow target ASKED for (logical)
  int maxElbowJump = 0, waits = 0, outside = 0;
  int fis(bool inv, int a) const { return inv ? 180 - a : a; }
  void cot(int ombroLog, int& lo, int& hi) const {
    int pmn, pmx; acopIntervalo(t, (float)fis(invO, ombroLog), pmn, pmx); acopLogico(pmn, pmx, invC, lo, hi); acopEfetivo(lo, hi, limMin, limMax, lo, hi);
  }
  void alvoCot() { int lo, hi; cot(sh, lo, hi); elT = ped < lo ? lo : ped > hi ? hi : ped; }
  void mandaCot(int a) { ped = a; alvoCot(); }
  void check() { int lo, hi; cot(sh, lo, hi); if (el < lo || el > hi) outside++; }
  void tick() {                          // one VEL period: one degree for every servo that is not there yet (shoulder first, like the loop)
    alvoCot();
    if (sh != shT) {
      int d = shT > sh ? 1 : -1, c;
      bool pode = acopPassoOmbro(t, fis(invO, sh + d), invC, limMin, limMax, el, c);
      if (abs(c - el) > maxElbowJump) maxElbowJump = abs(c - el);
      el = c;
      if (pode) { sh += d; alvoCot(); } else waits++;
    }
    if (el != elT) {
      int d = elT > el ? 1 : -1, lo, hi; cot(sh, lo, hi); int n = el + d;
      if (!((n < lo && d < 0) || (n > hi && d > 0))) el = n;
    }
    check();
  }
  int run(int maxTicks = 2000) { int n = 0; while ((sh != shT || el != elT) && n < maxTicks) { tick(); n++; } return n; }
};

int main() {
  Acop t; acopPadrao(t);
  int a, b;
  // ---- table and text form
  CHECK(t.n == 4 && t.p[3].o == 55 && t.p[3].mn == 15 && t.p[3].mx == 45, "default = the author's table (55 -> 15-45)");
  char buf[128]; acopFormat(t, buf, sizeof buf);
  CHECK(!strcmp(buf, ACOP_PADRAO_TXT), "format round-trips the default: %s", buf);
  Acop p; CHECK(acopParse("50:10-50, 10:0-75,55:15-45,30:0-70", p) && p.n == 4 && p.p[0].o == 10 && p.p[3].o == 55, "parse sorts by shoulder angle");
  Acop keep = t;
  CHECK(!acopParse("10:0-75,10:5-60", keep) && keep.n == 4, "duplicate shoulder angle rejected, table unchanged");
  CHECK(!acopParse("10:80-20", keep), "min > max rejected");
  CHECK(!acopParse("10:0-200", keep), "max > 180 rejected");
  CHECK(!acopParse("abc", keep), "garbage rejected");
  CHECK(!acopParse("1:0-1,2:0-1,3:0-1,4:0-1,5:0-1,6:0-1,7:0-1,8:0-1,9:0-1", keep), "more than ACOP_MAX points rejected");
  Acop off; CHECK(acopParse("", off) && off.n == 0 && !acopIntervalo(off, 30, a, b) && a == 0 && b == 180, "empty text = no coupling (0-180)");

  // ---- interpolation (physical degrees)
  struct { float o; int mn, mx; } cases[] = {
    {0, 0, 75}, {10, 0, 75}, {20, 0, 72},          // 72.5 -> 72 (inwards)
    {30, 0, 70}, {40, 5, 60}, {45, 8, 55},          // 7.5 -> 8, 55
    {50, 10, 50}, {52, 12, 48}, {53, 13, 47}, {55, 15, 45}, {90, 15, 45}};
  for (auto& c : cases) { range(t, c.o, a, b); CHECK(a == c.mn && b == c.mx, "shoulder %.0f -> %d-%d (want %d-%d)", c.o, a, b, c.mn, c.mx); }
  bool inward = true;                                // never wider than the exact linear interpolation, never more than 1° narrower
  for (float o = 10; o <= 55; o += 0.5f) {
    range(t, o, a, b); int k = 1; while (k < t.n - 1 && o > t.p[k].o) k++;
    float f = (o - t.p[k - 1].o) / (t.p[k].o - t.p[k - 1].o), lo = t.p[k - 1].mn + f * (t.p[k].mn - t.p[k - 1].mn), hi = t.p[k - 1].mx + f * (t.p[k].mx - t.p[k - 1].mx);
    if (a < lo - 1e-3 || b > hi + 1e-3 || a - lo >= 1 || hi - b >= 1) inward = false;
  }
  CHECK(inward, "rounded inwards everywhere between 10 and 55");
  acopLogico(10, 50, true, a, b); CHECK(a == 130 && b == 170, "inverted elbow: physical 10-50 = logical 130-170");
  acopEfetivo(10, 50, 0, 75, a, b); CHECK(a == 10 && b == 50, "own limits wider: coupled range wins");
  acopEfetivo(10, 50, 20, 40, a, b); CHECK(a == 20 && b == 40, "own limits narrower: they win");
  acopEfetivo(15, 45, 60, 75, a, b); CHECK(a == 45 && b == 45, "no overlap: nearest coupled edge (45)");
  CHECK(acopArrasta(70, 15, 45, 2) == 68 && acopArrasta(46, 15, 45, 2) == 45 && acopArrasta(30, 15, 45, 2) == 30, "drag moves at most 2 towards the range");

  // ---- (b) the shoulder goes from 10 to 55 with the elbow at 70: the elbow is dragged, never left outside, the shoulder never waits
  { Sim s; s.t = t; s.sh = s.shT = 10; s.el = 70; s.mandaCot(70); s.shT = 55;
    int n = s.run();
    CHECK(s.sh == 55 && s.el == 45, "shoulder 10->55 arrives (%d), elbow dragged to 45 (%d)", s.sh, s.el);
    CHECK(s.outside == 0, "elbow never outside the allowed range (%d ticks outside)", s.outside);
    CHECK(s.maxElbowJump <= 1, "elbow drag <= 1 degree per shoulder degree with this table (max %d)", s.maxElbowJump);
    CHECK(s.waits == 0 && n == 45, "the shoulder is not blocked: 45 ticks for 45 degrees (%d ticks, %d waits)", n, s.waits);
    // back down: the elbow's ASKED target (70) comes back as the range opens
    s.shT = 10; s.run();
    CHECK(s.sh == 10 && s.el == 70 && s.outside == 0, "shoulder back to 10: the elbow returns to the asked 70 (%d)", s.el);
  }
  // elbow low (0) while the shoulder rises: dragged UP to the min edge (15 at 55)
  { Sim s; s.t = t; s.sh = s.shT = 10; s.el = 0; s.mandaCot(0); s.shT = 55; s.run();
    CHECK(s.el == 15 && s.outside == 0 && s.waits == 0, "elbow at 0, shoulder 10->55: dragged up to 15 (%d)", s.el); }
  // (a) asking the elbow for 70 with the shoulder at 50: limited to 50
  { Sim s; s.t = t; s.sh = s.shT = 50; s.el = 30; s.mandaCot(70); s.run();
    CHECK(s.el == 50 && s.ped == 70, "(a) elbow asked 70 at shoulder 50 -> stops at 50 (%d)", s.el); }
  // both move at once (a pose): shoulder 10->55 and elbow 20->70: elbow ends at the edge 45, never outside
  { Sim s; s.t = t; s.sh = s.shT = 10; s.el = 20; s.mandaCot(70); s.shT = 55; s.run();
    CHECK(s.sh == 55 && s.el == 45 && s.outside == 0, "pose: shoulder 55 + elbow 70 -> elbow 45, never outside (%d)", s.el); }
  // inverted elbow (logical = 180 - physical): same physical behaviour
  { Sim s; s.t = t; s.invC = true; s.sh = s.shT = 10; s.el = 180 - 70; s.mandaCot(180 - 70); s.shT = 55; s.run();
    CHECK(s.sh == 55 && s.el == 180 - 45 && s.outside == 0, "inverted elbow: physical 45 at the end (logical %d)", s.el); }
  // inverted shoulder: logical 170 = physical 10, logical 125 = physical 55
  { Sim s; s.t = t; s.invO = true; s.sh = s.shT = 170; s.el = 70; s.mandaCot(70); s.shT = 125; s.run();
    CHECK(s.sh == 125 && s.el == 45 && s.outside == 0, "inverted shoulder: elbow dragged to 45 (%d)", s.el); }
  // a steep table: the elbow needs more than 2 degrees per shoulder degree -> the shoulder waits, but arrives; drag stays small
  { Sim s; acopParse("10:0-180,12:80-90", s.t); s.sh = s.shT = 10; s.el = 0; s.mandaCot(0); s.shT = 12; int n = s.run();
    CHECK(s.sh == 12 && s.el == 80 && s.outside == 0, "steep table: shoulder arrives, elbow at 80 (%d, %d ticks)", s.el, n);
    CHECK(s.maxElbowJump <= ACOP_PASSO_MAX && s.waits > 0, "steep table: drag <= %d per tick (max %d), shoulder waited %d ticks", ACOP_PASSO_MAX, s.maxElbowJump, s.waits); }
  // no table: nothing coupled
  { Sim s; s.t.n = 0; s.sh = s.shT = 10; s.el = 70; s.mandaCot(70); s.shT = 55; s.run();
    CHECK(s.el == 70, "no table: elbow untouched (%d)", s.el); }

  printf("%d checks, %d failed\n", passes + fails, fails);
  return fails ? 1 : 0;
}
