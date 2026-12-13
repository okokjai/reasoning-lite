// 統計原語：純函式，不碰檔案與狀態。
export function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
export function diffStat(m: boolean[], y: number[]) {
  let n1 = 0,
    s1 = 0,
    n0 = 0,
    s0 = 0;
  for (let i = 0; i < y.length; i++) {
    if (m[i]) {
      n1++;
      s1 += y[i];
    } else {
      n0++;
      s0 += y[i];
    }
  }
  if (n1 < 10 || n0 < 10) return { diff: 0, phi: 0, n1, n0 };
  const my = mean(y);
  let sxy = 0,
    sxx = 0,
    syy = 0;
  const px = n1 / y.length;
  for (let i = 0; i < y.length; i++) {
    const dx = (m[i] ? 1 : 0) - px,
      dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return { diff: s1 / n1 - s0 / n0, phi: syy > 0 && sxx > 0 ? sxy / Math.sqrt(sxx * syy) : 0, n1, n0 };
}
export function permP(m: boolean[], y: number[], perms: number, rnd: () => number): number {
  const obs = Math.abs(diffStat(m, y).diff);
  const idx = m.map((_, i) => i);
  const k = m.filter(Boolean).length;
  if (k < 10 || y.length - k < 10) return 1;
  const tot = y.reduce((a, b) => a + b, 0);
  let cnt = 0;
  const yy = y.slice();
  for (let p = 0; p < perms; p++) {
    for (let i = yy.length - 1; i > yy.length - 1 - k; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = yy[i];
      yy[i] = yy[j];
      yy[j] = t;
    }
    let s1 = 0;
    for (let i = yy.length - k; i < yy.length; i++) s1 += yy[i];
    const d = s1 / k - (tot - s1) / (yy.length - k);
    if (Math.abs(d) >= obs - 1e-12) cnt++;
  }
  return (1 + cnt) / (1 + perms);
}
export function tsMaxT(
  items: { id: string; mask: boolean[] }[],
  y: number[],
  h: number,
  shifts: number,
  rnd: () => number,
) {
  const n = y.length;
  const my = mean(y);
  let syy = 0;
  for (const v of y) syy += (v - my) ** 2;
  const sdy = Math.sqrt(syy / n) || 1;
  const info = items.map((it) => {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (it.mask[i]) idx.push(i);
    const p = idx.length / n;
    return { id: it.id, idx, sdx: Math.sqrt(p * (1 - p)) || 1, n1: idx.length };
  });
  const stat = (inf: (typeof info)[0], s: number) => {
    let S1 = 0;
    for (const i of inf.idx) S1 += y[(i + s) % n];
    return Math.abs((S1 - inf.n1 * my) / (n * inf.sdx * sdy));
  };
  const obs: Record<string, number> = {};
  for (const inf of info) obs[inf.id] = stat(inf, 0);
  const lo = Math.min(2 * h + 1, Math.floor(n / 4)),
    range = n - 2 * lo;
  const maxNull: number[] = [];
  for (let t = 0; t < shifts; t++) {
    const s = lo + Math.floor(rnd() * Math.max(1, range));
    let mx = 0;
    for (const inf of info) {
      const v = stat(inf, s);
      if (v > mx) mx = v;
    }
    maxNull.push(mx);
  }
  const adj: Record<string, number> = {};
  for (const inf of info) adj[inf.id] = (1 + maxNull.filter((v) => v >= obs[inf.id]).length) / (1 + shifts);
  return adj;
}
export function zTwoSided(p: number) {
  if (p >= 1) return 0;
  let lo = 0,
    hi = 12;
  const erfc = (x: number) => {
    const t = 1 / (1 + 0.3275911 * x);
    const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
    return y * Math.exp(-x * x);
  };
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (erfc(mid / Math.SQRT2) > p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
