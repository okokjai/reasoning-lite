// 廣度引擎：從資料自動產生「多種形式」的候選規則（單欄、兩尾、交互 AND/XOR、差、乘積），sign=0 表示由篩選半資料決定方向。
export interface Cand {
  id: string;
  rule: string;
  sign: number;
  form: string;
}
function qs(v: number[], ps: number[]) {
  const s = [...v].sort((a, b) => a - b);
  return ps.map((p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]);
}
function sdOf(v: number[]) {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1;
}
const r4 = (x: number) => String(+x.toPrecision(5));
export function generate(
  rows: Record<string, any>[],
  cols: string[],
  target: string,
  rnd: () => number,
  o: { maxFeat?: number; maxNum?: number; forms?: string[] } = {},
): Cand[] {
  const forms = new Set(o.forms ?? ["single", "tail", "and", "xor", "diff", "product"]);
  const maxFeat = o.maxFeat ?? 24,
    maxNum = o.maxNum ?? 8;
  const out: Cand[] = [];
  let k = 0;
  const push = (rule: string, form: string) => out.push({ id: `G${k++}`, rule, sign: 0, form });
  const numCols: string[] = [],
    feats: { col: string; expr: string }[] = [];
  for (const c of cols) {
    if (c === target) continue;
    const vals = rows.map((r) => r[c]);
    const num = vals.every((v) => typeof v === "number" && Number.isFinite(v));
    const nu = new Set(vals).size;
    if (nu < 2) continue;
    if (num && nu > 6) {
      numCols.push(c);
      const [q25, q50, q75] = qs(vals as number[], [0.25, 0.5, 0.75]);
      feats.push(
        { col: c, expr: `${c} > ${r4(q50)}` },
        { col: c, expr: `${c} > ${r4(q75)}` },
        { col: c, expr: `${c} <= ${r4(q25)}` },
      );
    } else if (nu <= 8) {
      const cnt: Record<string, number> = {};
      for (const v of vals) cnt[String(v)] = (cnt[String(v)] ?? 0) + 1;
      for (const [lv, n] of Object.entries(cnt))
        if (n / rows.length >= 0.05 && n / rows.length <= 0.95)
          feats.push({ col: c, expr: num ? `${c} == ${lv}` : `${c} == ${JSON.stringify(lv)}` });
    }
  }
  if (forms.has("single")) for (const f of feats) push(f.expr, "single");
  const nc = numCols.slice(0, maxNum);
  if (forms.has("tail"))
    for (const c of nc) {
      const v = rows.map((r) => r[c] as number);
      const [q10, q90] = qs(v, [0.1, 0.9]);
      push(`${c} < ${r4(q10)} || ${c} > ${r4(q90)}`, "tail");
      const m = v.reduce((a, b) => a + b, 0) / v.length,
        s = sdOf(v);
      push(`Math.abs(${c} - ${r4(m)}) > ${r4(s)}`, "tail");
    }
  // 特徵抽樣（每欄至少保留一個），用於兩兩組合
  let pool = feats.slice();
  if (pool.length > maxFeat) {
    const byCol: Record<string, typeof feats> = {};
    for (const f of feats) (byCol[f.col] ??= []).push(f);
    const first = Object.values(byCol).map((a) => a[Math.floor(rnd() * a.length)]);
    const rest = feats.filter((f) => !first.includes(f));
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    pool = first.concat(rest).slice(0, maxFeat);
  }
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++) {
      if (pool[i].col === pool[j].col) continue;
      const a = pool[i].expr,
        b = pool[j].expr;
      if (forms.has("and")) {
        push(`(${a}) && (${b})`, "and");
        push(`(${a}) && !(${b})`, "and");
        push(`!(${a}) && (${b})`, "and");
      }
      if (forms.has("xor")) push(`(${a}) !== (${b})`, "xor");
    }
  const st: Record<string, { m: number; s: number }> = {};
  for (const c of nc) {
    const v = rows.map((r) => r[c] as number);
    st[c] = { m: v.reduce((a, b) => a + b, 0) / v.length, s: sdOf(v) };
  }
  for (let i = 0; i < nc.length; i++)
    for (let j = i + 1; j < nc.length; j++) {
      const a = nc[i],
        b = nc[j];
      const za = `((${a} - ${r4(st[a].m)}) / ${r4(st[a].s)})`,
        zb = `((${b} - ${r4(st[b].m)}) / ${r4(st[b].s)})`;
      if (forms.has("diff")) {
        push(`${za} - ${zb} > 0.5`, "diff");
        push(`${zb} - ${za} > 0.5`, "diff");
      }
      if (forms.has("product")) push(`${za} * ${zb} > 1`, "product");
    }
  return out;
}
