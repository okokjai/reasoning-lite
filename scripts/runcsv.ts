// runCsv 編排：篩選 → 擴展 → 去重 → 截斷 → 確認（策略）→ 冗餘。各階段實作在各自的檔案。
import { mulberry32, zTwoSided } from "./stats.ts";
import { compile } from "./data.ts";
import { redundancy } from "./redundancy.ts";
import { conditionalSelect } from "./conditional.ts";
import { screenIdea, dedupePassed, capPassed } from "./screen.ts";
import { makeChildren } from "./expand.ts";
import { iidStrategy, tsStrategy, evaluateAll, decide } from "./confirm.ts";
import type { Ctx, IdeaSpec, Opts } from "./types.ts";

export function runCsv(ideas: IdeaSpec[], o: Opts) {
  const n = o.rows.length;
  const cut = Math.floor(n * (o.screenFrac ?? 0.5));
  const S = o.rows.slice(0, cut),
    C = o.rows.slice(cut + (o.embargo ?? 0)); // embargo：丟掉篩選/確認交界的列（結果視窗重疊會洩漏）
  const ctx: Ctx = {
    o,
    rnd: mulberry32(o.seed),
    S,
    C,
    yS: S.map((r) => Number(r[o.target])),
    yC: C.map((r) => Number(r[o.target])),
    per: {},
    sgn: {},
    passed: [],
  };
  const { per, passed, yC } = ctx;
  const zThr = o.screenBudget ? zTwoSided(o.screenBudget / ideas.length) : 0;

  // 1. 篩選
  for (const it of ideas) screenIdea(ctx, it, zThr);
  // 2. 擴展（子想法只用篩選半資料）
  let kidRules: Record<string, string> = {};
  let expanded = 0;
  if (o.expand) {
    const kids = makeChildren(ctx, ideas);
    ideas = ideas.concat(kids);
    for (const k of kids) {
      screenIdea(ctx, k, zThr);
      per[k.id].parent = k.parent;
      per[k.id].why = k.why;
    }
    expanded = kids.length;
    kidRules = Object.fromEntries(kids.map((k) => [k.id, k.rule]));
  }
  // 3. 去重、截斷
  dedupePassed(ctx, ideas);
  capPassed(ctx);

  const out: any = {
    kid_rules: kidRules,
    expanded_children: expanded,
    n,
    screen_n: S.length,
    confirm_n: C.length,
    screen_pass: passed,
    per,
    confirmed: [] as string[],
    note: "",
  };
  if (!passed.length) {
    out.note = "沒有想法通過篩選；確認階段不消耗預算";
    return out;
  }
  if (passed.length > o.maxConfirm) {
    if (o.blockOverMax) {
      out.note = `通過篩選 ${passed.length} 個 > --max-confirm ${o.maxConfirm}；請提高 --max-confirm 並說明理由，或收斂想法`;
      out.blocked = true;
      return out;
    }
    // 預設不整批封鎖（真實資料常有多個真訊號，封鎖會讓使用者什麼都拿不到）：
    // 只用篩選半資料的效應強度排序，確認前 max-confirm 個；其餘排隊，不消耗確認預算、不當作被否定。
    // 先在篩選半資料上做「條件式排序」（給定已選者後仍最強者優先），避免名額被同一訊號的代理規則占滿
    // （例：Titanic 的 fare>=50、成年男性是 pclass==1、性別的代理，卻擠掉了兒童規則）；其餘依邊際強度排。
    const maskS: Record<string, boolean[]> = {};
    for (const id of passed) maskS[id] = S.map(compile(ideas.find((x) => x.id === id)!.rule, o.cols));
    const byStrength = passed.slice().sort((a, b) => Math.abs(per[b].screen_phi) - Math.abs(per[a].screen_phi));
    const cs = conditionalSelect(byStrength, maskS, ctx.yS, ctx.rnd, { maxSel: o.maxConfirm, rankOnly: true });
    const order = [...cs.selected, ...byStrength.filter((x) => !cs.selected.includes(x))];
    passed.length = 0;
    passed.push(...order);
    out.queued = passed.splice(o.maxConfirm);
    for (const d of out.queued) per[d].queued = "名額不足：依篩選半資料效應排序在 --max-confirm 之後，未確認（可提高名額或下一輪驗證）";
    out.note = `通過篩選 ${passed.length + out.queued.length} 個 > --max-confirm ${o.maxConfirm}：確認前 ${o.maxConfirm} 個，其餘 ${out.queued.length} 個排隊（--block-over-max 可改回整批封鎖）`;
  }

  // 4. 確認（策略可替換）
  const k = passed.length;
  out.alpha = 0.05 / k;
  const strat = o.ts ? tsStrategy(ctx, ideas) : iidStrategy(ctx, k);
  out.method = strat.name;
  out.placebo_n = strat.placebos.length;
  out.placebo_fp_at_0_05 = +(strat.placebos.filter((v) => v < 0.05).length / strat.placebos.length).toFixed(3);
  const deepTmp = evaluateAll(ctx, ideas, strat);
  out.confirmed = decide(ctx, ideas, strat, deepTmp);

  // 5. 冗餘（確認者之間）
  if (out.confirmed.length) {
    const masks: Record<string, boolean[]> = {};
    for (const id of out.confirmed) masks[id] = C.map(compile(ideas.find((x) => x.id === id)!.rule, o.cols));
    const red = redundancy(out.confirmed, masks, yC);
    out.independent = [];
    for (const id of out.confirmed) {
      per[id].redundant_with = red[id];
      if (!red[id]) out.independent.push(id);
    }
    out.independent_deep = out.independent.filter(
      (id: string) => !per[id].ladder_confirm?.rungs?.some((r: any) => r.id === "beyond_parts" && !r.pass),
    );
  }
  // 6. 前向條件選擇（選用）：把同一結構的副本與相關替身收斂成獨立驅動
  if (o.conditional && out.confirmed.length) {
    const masks: Record<string, boolean[]> = {};
    for (const id of out.confirmed) masks[id] = C.map(compile(ideas.find((x) => x.id === id)!.rule, o.cols));
    const cs = conditionalSelect(out.confirmed, masks, yC, ctx.rnd);
    out.independent_cond = cs.selected;
    for (const [id, ex] of Object.entries(cs.explained)) per[id].explained_by = ex.by;
  }
  return out;
}
