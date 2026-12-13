// 篩選階段：只用篩選半資料。含逐想法篩選、近似重複合併、依效應截斷。
import { diffStat } from "./stats.ts";
import { compile } from "./data.ts";
import { ladder } from "./depth_ladder.ts";
import type { Ctx, IdeaSpec } from "./types.ts";

/** 篩選單一想法；通過者記入 ctx.passed 並附上深度階梯（含子想法建議）。 */
export function screenIdea(ctx: Ctx, it: IdeaSpec, zThr: number) {
  const { o, S, yS, per, sgn, passed } = ctx;
  const f = compile(it.rule, o.cols);
  const mS = S.map(f);
  const h = Math.floor(S.length / 2);
  const a = diffStat(mS, yS);
  const h1 = diffStat(mS.slice(0, h), yS.slice(0, h)).phi,
    h2 = diffStat(mS.slice(h), yS.slice(h)).phi;
  const sg = it.sign === 0 ? Math.sign(a.phi) : it.sign;
  sgn[it.id] = sg;
  const zS = Math.abs(a.phi) * Math.sqrt(S.length / (o.ts?.h ?? 1));
  const pass =
    Math.abs(a.phi) >= 0.03 &&
    sg !== 0 &&
    Math.sign(a.phi) === Math.sign(sg) &&
    (o.screenHalves === false || (Math.sign(h1) === Math.sign(sg) && Math.sign(h2) === Math.sign(sg))) &&
    zS >= zThr;
  per[it.id] = {
    screen_phi: +a.phi.toFixed(3),
    screen_diff: +a.diff.toFixed(3),
    screen_halves: [+h1.toFixed(3), +h2.toFixed(3)],
    screen_pass: pass,
    prevalence: +(mS.filter(Boolean).length / S.length).toFixed(3),
  };
  if (pass) {
    passed.push(it.id);
    const L = ladder(it.rule, sg, S, o.cols, o.target, f);
    per[it.id].sign_eff = sg;
    per[it.id].ladder = {
      score: +L.score.toFixed(2),
      passed: L.passed,
      applicable: L.applicable,
      rungs: L.rungs,
      rival: L.rival,
      children: L.children,
    };
  }
}

/** 近似重複（|φ|≥0.9）只留篩選半效應最強者；就地修改 ctx.passed。 */
export function dedupePassed(ctx: Ctx, ideas: IdeaSpec[]) {
  const { o, S, per, passed } = ctx;
  if (!(o.dedupe && passed.length > 1)) return;
  const mk: Record<string, boolean[]> = {};
  const byStrength = passed.slice().sort((a, b) => Math.abs(per[b].screen_phi) - Math.abs(per[a].screen_phi));
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of byStrength) {
    mk[id] = S.map(compile(ideas.find((x) => x.id === id)!.rule, o.cols));
    let dup = false;
    for (const kid of kept) {
      if (
        Math.abs(
          diffStat(
            mk[id],
            mk[kid].map((v) => (v ? 1 : 0)),
          ).phi,
        ) >= 0.9
      ) {
        dup = true;
        per[id].duplicate_of = kid;
        break;
      }
    }
    if (dup) dropped.push(id);
    else kept.push(id);
  }
  for (const d of dropped) {
    per[d].screen_pass = false;
    per[d].screen_dropped = "近似重複";
  }
  const keep = new Set(kept);
  for (let i = passed.length - 1; i >= 0; i--) if (!keep.has(passed[i])) passed.splice(i, 1);
}

/** 通過者超過 capTop 時，依篩選半效應大小截斷（只用篩選半資料）。 */
export function capPassed(ctx: Ctx) {
  const { o, per, passed } = ctx;
  if (!(o.capTop && passed.length > o.capTop)) return;
  passed.sort((a, b) => Math.abs(per[b].screen_phi) - Math.abs(per[a].screen_phi));
  const cut2 = passed.splice(o.capTop);
  for (const d of cut2) {
    per[d].screen_pass = false;
    per[d].screen_dropped = "超過 capTop，依篩選半資料效應排序截斷";
  }
}
