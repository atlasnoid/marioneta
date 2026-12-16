// Marioneta — coupled limits for a MeArm-type (parallelogram) arm: the elbow's allowed range depends on the shoulder.
// Pure C++ (no Arduino), so the same code is unit-tested on the computer: tests/acop_test.cpp.
//
// The table maps a SHOULDER angle to the ELBOW's [min, max], both in PHYSICAL degrees (the calibration page's frame,
// before any «inv»). Between two points the range is interpolated linearly; outside the table the nearest point is used.
// The interpolated range is rounded inwards (min up, max down), so it is never wider than the measured one.
// Text form (Preferences «calib» key «acop», and the `acop set` command): "10:0-75,30:0-70,50:10-50,55:15-45".
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>

#define ACOP_MAX 8                 // points in the table
#define ACOP_PASSO_MAX 2           // the most the elbow is dragged for ONE shoulder degree; if it needs more, the shoulder waits a tick

struct AcopPt { int16_t o, mn, mx; };
struct Acop { AcopPt p[ACOP_MAX]; int n; };

// the author's measured table (2026-12-16): shoulder pin 13, elbow pin 26.
static const AcopPt ACOP_PADRAO[] = {{10, 0, 75}, {30, 0, 70}, {50, 10, 50}, {55, 15, 45}};
static const int ACOP_PADRAO_N = sizeof(ACOP_PADRAO) / sizeof(ACOP_PADRAO[0]);
#define ACOP_PADRAO_TXT "10:0-75,30:0-70,50:10-50,55:15-45"

static inline void acopPadrao(Acop& t) { t.n = ACOP_PADRAO_N; for (int k = 0; k < t.n; k++) t.p[k] = ACOP_PADRAO[k]; }

// Parse "O:MN-MX,O:MN-MX,…" (any order). Empty text = no table (coupling off). false = malformed (t is left unchanged).
static inline bool acopParse(const char* s, Acop& t) {
  Acop r; r.n = 0;
  const char* q = s;
  while (*q == ' ') q++;
  while (*q) {
    char* e; long o = strtol(q, &e, 10); if (e == q || *e != ':') return false; q = e + 1;
    long mn = strtol(q, &e, 10); if (e == q || *e != '-') return false; q = e + 1;
    long mx = strtol(q, &e, 10); if (e == q) return false; q = e;
    while (*q == ' ') q++;
    if (*q == ',') q++; else if (*q) return false;
    while (*q == ' ') q++;
    if (o < 0 || o > 180 || mn < 0 || mx > 180 || mn > mx || r.n >= ACOP_MAX) return false;
    for (int k = 0; k < r.n; k++) if (r.p[k].o == o) return false;              // two rows for the same shoulder angle
    AcopPt p = {(int16_t)o, (int16_t)mn, (int16_t)mx};
    int k = r.n++; while (k > 0 && r.p[k - 1].o > o) { r.p[k] = r.p[k - 1]; k--; }  // keep it sorted by shoulder angle
    r.p[k] = p;
  }
  t = r; return true;
}
static inline int acopFormat(const Acop& t, char* buf, int cap) {
  int w = 0; buf[0] = 0;
  for (int k = 0; k < t.n && w < cap; k++) w += snprintf(buf + w, cap - w, "%s%d:%d-%d", k ? "," : "", t.p[k].o, t.p[k].mn, t.p[k].mx);
  return w;
}

// Elbow range (physical) for a shoulder angle (physical). Returns false when there is no table.
static inline bool acopIntervalo(const Acop& t, float o, int& mn, int& mx) {
  if (t.n <= 0) { mn = 0; mx = 180; return false; }
  if (o <= t.p[0].o) { mn = t.p[0].mn; mx = t.p[0].mx; return true; }
  if (o >= t.p[t.n - 1].o) { mn = t.p[t.n - 1].mn; mx = t.p[t.n - 1].mx; return true; }
  for (int k = 1; k < t.n; k++) if (o <= t.p[k].o) {
    const AcopPt &a = t.p[k - 1], &b = t.p[k];
    float f = (o - a.o) / (float)(b.o - a.o);
    float lo = a.mn + f * (b.mn - a.mn), hi = a.mx + f * (b.mx - a.mx);
    mn = (int)ceilf(lo - 1e-4f); mx = (int)floorf(hi + 1e-4f);                  // inwards: never wider than measured
    if (mx < mn) mx = mn;
    return true;
  }
  mn = t.p[t.n - 1].mn; mx = t.p[t.n - 1].mx; return true;
}
// physical range -> logical frame of a servo with «inv»
static inline void acopLogico(int pmn, int pmx, bool inv, int& lo, int& hi) { if (inv) { lo = 180 - pmx; hi = 180 - pmn; } else { lo = pmn; hi = pmx; } }
// intersect with the servo's own limits; if they do not overlap, the coupling (mechanics) wins: the nearest allowed angle
static inline void acopEfetivo(int lo, int hi, int limMin, int limMax, int& a, int& b) {
  a = lo > limMin ? lo : limMin; b = hi < limMax ? hi : limMax;
  if (a > b) { if (limMin > hi) a = b = hi; else a = b = lo; }
}
// drag: move `cur` towards [lo, hi] by at most `maxPasso` degrees
static inline int acopArrasta(int cur, int lo, int hi, int maxPasso) {
  if (cur < lo) return (lo - cur > maxPasso) ? cur + maxPasso : lo;
  if (cur > hi) return (cur - hi > maxPasso) ? cur - maxPasso : hi;
  return cur;
}
// (b) the shoulder is about to take ONE degree, to `ombroNovoFis` (physical). Where must the elbow be (`cotNovo`, logical)
// and may the shoulder take the degree now? (false = the elbow is still more than ACOP_PASSO_MAX away: the shoulder waits a tick)
static inline bool acopPassoOmbro(const Acop& t, int ombroNovoFis, bool cotInv, int limMin, int limMax, int cotAtual, int& cotNovo) {
  int pmn, pmx, lo, hi; acopIntervalo(t, (float)ombroNovoFis, pmn, pmx);
  acopLogico(pmn, pmx, cotInv, lo, hi); acopEfetivo(lo, hi, limMin, limMax, lo, hi);
  cotNovo = acopArrasta(cotAtual, lo, hi, ACOP_PASSO_MAX);
  return cotNovo >= lo && cotNovo <= hi;
}
