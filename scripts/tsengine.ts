// 時間序列廣度：只用「當下以前」的資訊，從數值欄位自動衍生 滯後/變化/trailing z/波動 特徵。
export function enrichTS(
  rows: Record<string, any>[],
  cols: string[],
  target: string,
  o: { windows?: number[]; maxCols?: number; skip?: string[] } = {},
) {
  const W = o.windows ?? [3, 7, 14, 30];
  const maxW = Math.max(...W);
  const skip = new Set([target, ...(o.skip ?? [])]);
  const base = cols
    .filter((c) => !skip.has(c) && rows.every((r) => typeof r[c] === "number" && Number.isFinite(r[c])))
    .filter((c) => new Set(rows.map((r) => r[c])).size > 8)
    .slice(0, o.maxCols ?? 6);
  const derived: string[] = [];
  const out = rows.map((r) => ({ ...r }));
  const n = rows.length;
  for (const c of base) {
    const v = rows.map((r) => r[c] as number);
    const pos = v.every((x) => x > 0);
    for (const w of W) {
      const chg = `${c}_chg${w}`,
        z = `${c}_z${w}`,
        vol = `${c}_vol${w}`;
      derived.push(chg, z, vol);
      for (let t = 0; t < n; t++) {
        if (t < maxW) {
          out[t][chg] = out[t][z] = out[t][vol] = NaN;
          continue;
        }
        out[t][chg] = pos ? v[t] / v[t - w] - 1 : v[t] - v[t - w];
        let m = 0;
        for (let j = t - w + 1; j <= t; j++) m += v[j];
        m /= w;
        let sd = 0;
        for (let j = t - w + 1; j <= t; j++) sd += (v[j] - m) ** 2;
        sd = Math.sqrt(sd / w) || 1e-9;
        out[t][z] = (v[t] - m) / sd;
        let dm = 0;
        for (let j = t - w + 1; j <= t; j++) dm += pos ? Math.log(v[j] / v[j - 1]) : v[j] - v[j - 1];
        dm /= w;
        let ds = 0;
        for (let j = t - w + 1; j <= t; j++) ds += ((pos ? Math.log(v[j] / v[j - 1]) : v[j] - v[j - 1]) - dm) ** 2;
        out[t][vol] = Math.sqrt(ds / w);
      }
    }
  }
  const keep = out.slice(maxW);
  const cols2 = [...base, ...derived, target];
  return { rows: keep, cols: cols2, derived, base, dropped: maxW };
}
