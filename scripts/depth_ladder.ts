// 深度階梯：對單一想法自動產生並檢驗「若為真，還應成立的後果」。不需使用者指定變數。
export interface Rung {
  id: string;
  applicable: boolean;
  pass: boolean;
  detail: string;
}
function mean(a: number[]) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
}
function rank(a: number[]) {
  const ix = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const r = new Array(a.length);
  ix.forEach((p, k) => (r[p[1]] = k));
  return r;
}
function spearman(a: number[], b: number[]) {
  const ra = rank(a),
    rb = rank(b);
  const ma = mean(ra),
    mb = mean(rb);
  let s = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < a.length; i++) {
    s += (ra[i] - ma) * (rb[i] - mb);
    x += (ra[i] - ma) ** 2;
    y += (rb[i] - mb) ** 2;
  }
  return x > 0 && y > 0 ? s / Math.sqrt(x * y) : 0;
}
function dstat(m: boolean[], y: number[]) {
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
  return { n1, n0, diff: n1 > 0 && n0 > 0 ? s1 / n1 - s0 / n0 : 0 };
}
const NUMRULE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(>=|>|<=|<)\s*(-?[0-9.]+)\s*$/;
function strataOf(rows: any[], c: string): Record<string, number[]> | null {
  const vals = rows.map((r) => r[c]);
  const num = vals.every((v) => typeof v === "number");
  const nu = new Set(vals).size;
  if (nu < 2) return null;
  const out: Record<string, number[]> = {};
  if (num && nu > 8) {
    const med = [...(vals as number[])].sort((a, b) => a - b)[Math.floor(vals.length / 2)];
    vals.forEach((v, i) => (out[v > med ? "hi" : "lo"] ??= []).push(i));
  } else if (nu <= 8) vals.forEach((v, i) => (out[String(v)] ??= []).push(i));
  else return null;
  return out;
}

function mk(expr: string) {
  try {
    const f = new Function("r", `with(r){ return !!(${expr}); }`) as any;
    return (r: any) => {
      try {
        return f(r);
      } catch {
        return false;
      }
    };
  } catch {
    return () => false;
  }
}
function phiOf(m: boolean[], y: number[]) {
  const d = dstat(m, y);
  if (d.n1 < 10 || d.n0 < 10) return 0;
  const n = y.length;
  const my = mean(y);
  let sxy = 0,
    sxx = 0,
    syy = 0;
  const px = d.n1 / n;
  for (let i = 0; i < n; i++) {
    const dx = (m[i] ? 1 : 0) - px,
      dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return syy > 0 && sxx > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}
export function parseParts(rule: string): { parts: string[]; kind: string } | null {
  let m: RegExpMatchArray | null;
  if ((m = rule.match(/^\((.+?)\) && \((.+)\)$/))) return { kind: "and", parts: [m[1], m[2]] };
  if ((m = rule.match(/^\((.+?)\) && !\((.+)\)$/))) return { kind: "and", parts: [m[1], `!(${m[2]})`] };
  if ((m = rule.match(/^!\((.+?)\) && \((.+)\)$/))) return { kind: "and", parts: [`!(${m[1]})`, m[2]] };
  if ((m = rule.match(/^\((.+?)\) !== \((.+)\)$/)))
    return { kind: "xor", parts: [m[1], m[2], `(${m[1]}) && !(${m[2]})`, `!(${m[1]}) && (${m[2]})`] };
  if ((m = rule.match(/^(\w+) < (-?[0-9.e+-]+) \|\| (\w+) > (-?[0-9.e+-]+)$/)) && m[1] === m[3])
    return { kind: "tail", parts: [`${m[1]} < ${m[2]}`, `${m[3]} > ${m[4]}`] };
  return null;
}
export function ladder(
  rule: string,
  sign: number,
  rows: any[],
  cols: string[],
  target: string,
  f: (r: any) => boolean,
): {
  rungs: Rung[];
  score: number;
  applicable: number;
  passed: number;
  children: { rule: string; sign: number; why: string }[];
  rival?: string;
} {
  const y = rows.map((r) => Number(r[target]));
  const m = rows.map(f);
  const crude = dstat(m, y).diff;
  const rungs: Rung[] = [];
  const children: { rule: string; sign: number; why: string }[] = [];
  let rival: string | undefined;
  const mt = rule.match(NUMRULE);
  // R1 劑量反應
  if (mt) {
    const c = mt[1];
    const x = rows.map((r) => r[c]);
    if (x.every((v) => typeof v === "number") && new Set(x).size > 8) {
      const ix = x.map((v, i) => i).sort((a, b) => x[a] - x[b]);
      const B = 5;
      const bm: number[] = [];
      for (let b = 0; b < B; b++) {
        const sl = ix.slice(Math.floor((ix.length * b) / B), Math.floor((ix.length * (b + 1)) / B));
        bm.push(mean(sl.map((i) => y[i])));
      }
      const dir = (mt[2].startsWith(">") ? 1 : -1) * sign;
      const rho = spearman([0, 1, 2, 3, 4], bm) * dir;
      rungs.push({
        id: "dose_response",
        applicable: true,
        pass: rho >= 0.7,
        detail: `分位平均單調度 ${rho.toFixed(2)}`,
      });
      // R2 門檻穩健
      const sx = [...(x as number[])].sort((a, b) => a - b);
      const cut = Number(mt[3]);
      const q = sx.filter((v) => v <= cut).length / sx.length;
      let okc = 0,
        totc = 0;
      for (const dq of [-0.1, 0.1]) {
        const nq = Math.min(0.95, Math.max(0.05, q + dq));
        const nc = sx[Math.floor(nq * (sx.length - 1))];
        const mm = (x as number[]).map((v) =>
          mt[2].startsWith(">") ? (mt[2] === ">=" ? v >= nc : v > nc) : mt[2] === "<=" ? v <= nc : v < nc,
        );
        const d = dstat(mm, y).diff;
        totc++;
        if (Math.sign(d) === Math.sign(crude) && Math.abs(d) >= 0.5 * Math.abs(crude)) okc++;
      }
      rungs.push({
        id: "cutoff_robust",
        applicable: true,
        pass: okc === totc,
        detail: `門檻 ±10 分位點保留 ${okc}/${totc}`,
      });
    }
  }
  // R3 情境一致 / R4 混淆調整（逐欄掃描）
  let ctxOk = 0,
    ctxTot = 0,
    worstRet = Infinity,
    worstCol = "";
  let bestStratum: { c: string; k: string; d: number } | null = null;
  const ruleCols = cols.filter((c) => c !== target && new RegExp(`\\b${c}\\b`).test(rule));
  for (const c of cols) {
    if (c === target || ruleCols.includes(c)) continue;
    const st = strataOf(rows, c);
    if (!st) continue;
    let num = 0,
      den = 0,
      vs = 0;
    for (const [k, ix] of Object.entries(st)) {
      const d = dstat(
        ix.map((i) => m[i]),
        ix.map((i) => y[i]),
      );
      if (d.n1 < 20 || d.n0 < 20) continue;
      const w = (d.n1 * d.n0) / (d.n1 + d.n0);
      num += w * d.diff;
      den += w;
      vs++;
      ctxTot++;
      if (Math.sign(d.diff) === Math.sign(crude) && Math.abs(d.diff) > 0) ctxOk++;
      if (Math.sign(d.diff) === Math.sign(crude) && (!bestStratum || Math.abs(d.diff) > Math.abs(bestStratum.d)))
        bestStratum = { c, k, d: d.diff };
    }
    if (vs >= 1 && den > 0 && Math.abs(crude) > 0) {
      const ret = num / den / crude;
      if (ret < worstRet) {
        worstRet = ret;
        worstCol = c;
      }
    }
  }
  if (ctxTot >= 3)
    rungs.push({
      id: "context_consistent",
      applicable: true,
      pass: ctxOk / ctxTot >= 0.8,
      detail: `${ctxOk}/${ctxTot} 個情境同向`,
    });
  if (worstRet !== Infinity) {
    rungs.push({
      id: "confounder_adjusted",
      applicable: true,
      pass: worstRet >= 0.5,
      detail: `最嚴苛調整（${worstCol}）後保留 ${(worstRet * 100).toFixed(0)}%`,
    });
    if (worstRet < 0.5) {
      rival = worstCol;
    }
  }
  if (bestStratum && Math.abs(bestStratum.d) > 1.3 * Math.abs(crude)) {
    const lv = bestStratum.k;
    const num = lv === "hi" || lv === "lo";
    const vals = rows.map((r) => r[bestStratum!.c]);
    const med = num ? [...(vals as number[])].sort((a, b) => a - b)[Math.floor(vals.length / 2)] : 0;
    const cond = num
      ? lv === "hi"
        ? `${bestStratum.c} > ${med}`
        : `${bestStratum.c} <= ${med}`
      : typeof vals[0] === "number"
        ? `${bestStratum.c} == ${lv}`
        : `${bestStratum.c} == ${JSON.stringify(lv)}`;
    children.push({
      rule: `(${rule}) && (${cond})`,
      sign,
      why: `在 ${cond} 內效應 ${bestStratum.d.toFixed(3)} 為整體 ${crude.toFixed(3)} 的 ${(bestStratum.d / crude).toFixed(1)} 倍：條件化的更深想法`,
    });
  }
  // R5 交互/兩尾是否真的超越其成分（Occam：成分單獨就解釋得一樣好 → 此想法是多餘複雜度）
  const pp = parseParts(rule);
  if (pp) {
    const ym = y;
    const pr = Math.abs(phiOf(m, ym));
    let best = 0,
      bestExpr = "";
    const cands = pp.kind === "xor" ? pp.parts.slice(2) : pp.parts;
    for (const ex of cands) {
      const mm = rows.map(mk(ex));
      const ph = phiOf(mm, ym);
      const al = sign * ph;
      const aligned = pp.kind === "xor" ? Math.abs(ph) : Math.sign(ph) === Math.sign(phiOf(m, ym)) ? Math.abs(ph) : 0;
      void al;
      if (aligned > best) {
        best = aligned;
        bestExpr = ex;
      }
    }
    const pass = pr >= 1.05 * best;
    rungs.push({
      id: "beyond_parts",
      applicable: true,
      pass,
      detail: `想法 |φ|=${pr.toFixed(3)} vs 最強成分 ${best.toFixed(3)}（${bestExpr}）`,
    });
    if (!pass && bestExpr) {
      rival = rival ?? bestExpr;
      children.unshift({
        rule: bestExpr,
        sign,
        why: `成分單獨即解釋至少同樣多（${best.toFixed(3)} ≥ ${pr.toFixed(3)}）：更簡單的想法`,
      });
    }
  }
  const app = rungs.filter((r) => r.applicable);
  const passed = app.filter((r) => r.pass).length;
  return { rungs, score: app.length ? passed / app.length : 0, applicable: app.length, passed, children, rival };
}
