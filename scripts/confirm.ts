// 確認階段：只用確認半資料。確認策略可替換——
//   iid 表格：置換 p + 安慰劑校準 + Holm step-down
//   時間序列：結果序列循環位移 Westfall-Young maxT（保留自相關/波動叢聚）
import { diffStat, permP, tsMaxT } from "./stats.ts";
import { compile } from "./data.ts";
import { ladder } from "./depth_ladder.ts";
import type { Ctx, IdeaSpec } from "./types.ts";

export interface Strategy {
  readonly name: string;
  /** 安慰劑 p 值（時序策略為空） */
  readonly placebos: number[];
  /** 單一想法的確認統計。 */
  evaluate(it: IdeaSpec, mC: boolean[], st: { diff: number; phi: number }): { p: number; pc: number; halvesOk: boolean };
  /** 依校準 p 由小到大逐一判定；rank 從 0 起，n 為候選數。 */
  accept(q: any, rank: number, n: number): boolean;
  /** 某想法未通過時是否停止後續（Holm step-down 為 true；maxT 單步為 false）。 */
  readonly stopOnFail: boolean;
}

/** iid 表格：Holm + 安慰劑校準 p。會消耗 ctx.rnd 以產生安慰劑。 */
export function iidStrategy(ctx: Ctx, k: number): Strategy {
  const { o, C, yC, rnd } = ctx;
  const alpha = 0.05 / k;
  const needPl = Math.ceil(1 / alpha);
  const nPl = o.placebos < needPl ? needPl : o.placebos;
  const pl: number[] = [];
  for (let t = 0; t < nPl; t++) {
    const th = 0.1 + 0.5 * rnd();
    const fm = C.map(() => rnd() < th);
    pl.push(permP(fm, yC, Math.min(o.perms, 1000), rnd));
  }
  return {
    name: "Holm (FWER 0.05) on calibrated p; smallest-p threshold = 0.05/k",
    placebos: pl,
    evaluate(it, mC) {
      const p = permP(mC, yC, o.perms, rnd);
      const pc = (1 + pl.filter((v) => v <= p).length) / (1 + pl.length);
      return { p, pc, halvesOk: true };
    },
    accept: (q, rank, n) => q.dirok && q.calibrated_p_raw <= 0.05 / (n - rank) + 1e-12 && Math.abs(q.confirm_phi) >= 0.03,
    stopOnFail: true,
  };
}

/** 時間序列：Westfall-Young maxT（結果序列循環位移）。會消耗 ctx.rnd 以抽取位移。 */
export function tsStrategy(ctx: Ctx, ideas: IdeaSpec[]): Strategy {
  const { o, C, yC, rnd, passed, sgn } = ctx;
  const h = o.ts!.h;
  const adj = tsMaxT(
    passed.map((id) => ({ id, mask: C.map(compile(ideas.find((x) => x.id === id)!.rule, o.cols)) })),
    yC,
    h,
    o.ts!.shifts ?? 1000,
    rnd,
  );
  const hC = Math.floor(C.length / 2);
  return {
    name: `Westfall-Young maxT (FWER 0.05), 結果序列循環位移 h=${h}`,
    placebos: [],
    evaluate(it, mC) {
      const halvesOk =
        Math.sign(diffStat(mC.slice(0, hC), yC.slice(0, hC)).diff) === Math.sign(sgn[it.id]) &&
        Math.sign(diffStat(mC.slice(hC), yC.slice(hC)).diff) === Math.sign(sgn[it.id]);
      return { p: 1, pc: adj[it.id], halvesOk };
    },
    accept: (q) => q.dirok && q.calibrated_p_raw <= 0.05 + 1e-12 && Math.abs(q.confirm_phi) >= 0.03,
    stopOnFail: false,
  };
}

/** 使用者指定的推論變數 / 混淆變數檢查（沿用既有 --implvar / --rivalvar）。 */
export function deepChecks(ctx: Ctx, it: IdeaSpec, mC: boolean[], st: { diff: number }) {
  const { o, C, yC, rnd } = ctx;
  const dt: any = {};
  if (it.implvar) {
    const iv = C.map((r) => Number(r[it.implvar!]));
    const sd = diffStat(mC, iv);
    const pp = permP(mC, iv, Math.min(o.perms, 5000), rnd);
    dt.impl_diff = +sd.diff.toFixed(3);
    dt.impl_p = +pp.toFixed(4);
    dt.impl_held = Math.sign(sd.diff) === Math.sign(it.implsign ?? 1) && pp < 0.05;
  }
  if (it.rivalvar) {
    const vals = C.map((r) => r[it.rivalvar!]);
    const num = vals.every((v) => typeof v === "number");
    const med = num ? [...(vals as number[])].sort((a, b) => a - b)[Math.floor(vals.length / 2)] : 0;
    const keyf = (v: any) => (num ? (v > med ? "hi" : "lo") : String(v));
    const strata: Record<string, number[]> = {};
    vals.forEach((v, i) => (strata[keyf(v)] ??= []).push(i));
    const sd: Record<string, number> = {};
    let ok = true;
    for (const [s, ix] of Object.entries(strata)) {
      const mm = ix.map((i) => mC[i]),
        yy = ix.map((i) => yC[i]);
      const d = diffStat(mm, yy);
      if (d.n1 < 20 || d.n0 < 20) continue;
      sd[s] = +d.diff.toFixed(3);
      if (!(Math.sign(d.diff) === Math.sign(st.diff) && Math.abs(d.diff) >= 0.5 * Math.abs(st.diff))) ok = false;
    }
    dt.rival_strata = sd;
    dt.rival_ok = ok && Object.keys(sd).length > 0;
  }
  return dt;
}

/** 對每個通過篩選的想法計算確認統計；回傳深度檢查暫存（只有確認者才會附上）。 */
export function evaluateAll(ctx: Ctx, ideas: IdeaSpec[], strat: Strategy) {
  const { o, C, yC, per, sgn, passed } = ctx;
  const deepTmp: Record<string, any> = {};
  for (const it of ideas.filter((x) => passed.includes(x.id))) {
    const f = compile(it.rule, o.cols);
    const mC = C.map(f);
    const st = diffStat(mC, yC);
    const { p, pc, halvesOk } = strat.evaluate(it, mC, st);
    const dirok = Math.sign(st.diff) === Math.sign(sgn[it.id]);
    per[it.id] = {
      ...per[it.id],
      confirm_diff: +st.diff.toFixed(3),
      confirm_phi: +st.phi.toFixed(3),
      confirm_p: +p.toFixed(5),
      calibrated_p: +pc.toFixed(5),
      calibrated_p_raw: pc,
      dirok: dirok && halvesOk,
      confirmed: false,
    };
    deepTmp[it.id] = deepChecks(ctx, it, mC, st);
  }
  return deepTmp;
}

/** 依校準 p 排序後逐一判定；確認者附上深度階梯與深度層級。回傳確認的 id（依判定順序）。 */
export function decide(ctx: Ctx, ideas: IdeaSpec[], strat: Strategy, deepTmp: Record<string, any>): string[] {
  const { o, C, per, sgn, passed } = ctx;
  const confirmed: string[] = [];
  const order = passed.slice().sort((a, b) => per[a].calibrated_p_raw - per[b].calibrated_p_raw);
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const q = per[id];
    if (strat.accept(q, i, order.length)) {
      q.confirmed = true;
      confirmed.push(id);
      const itx = ideas.find((x) => x.id === id)!;
      const L2 = ladder(itx.rule, sgn[id], C, o.cols, o.target, compile(itx.rule, o.cols));
      q.ladder_confirm = {
        score: +L2.score.toFixed(2),
        passed: L2.passed,
        applicable: L2.applicable,
        rungs: L2.rungs,
        rival: L2.rival,
      };
      q.depth_tier = L2.applicable === 0 ? "n/a" : L2.score >= 0.8 ? "deep" : L2.score >= 0.5 ? "mid" : "shallow";
      if (itx.implvar || itx.rivalvar) q.deep = deepTmp[id];
    } else if (strat.stopOnFail) break;
  }
  return confirmed;
}
