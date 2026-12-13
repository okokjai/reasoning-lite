// 前向條件選擇（深度：把「同一結構的副本／相關替身」收斂成獨立驅動）。
// 做法：確認者依效應排序；第一個入選；之後每一輪，對每個剩餘規則在「已選規則的分層」內檢驗剩餘關聯
// （分層置換檢定：分層內置換規則標籤，保留分層內結構），取最顯著者，若通過 Bonferroni（剩餘數）才入選。
// 其餘規則標為「被已選規則解釋」。只用確認半資料；iid 列。
import { diffStat } from "./stats.ts";

export interface CondResult {
  selected: string[];
  explained: Record<string, { by: string[]; p: number }>;
}

/** 在分層內的加權平均差（MH 式：權重 n1*n0/n）。 */
function stratDiff(mask: boolean[], y: number[], strata: number[][]): number {
  let num = 0,
    den = 0;
  for (const ix of strata) {
    let n1 = 0,
      s1 = 0,
      n0 = 0,
      s0 = 0;
    for (const i of ix) {
      if (mask[i]) {
        n1++;
        s1 += y[i];
      } else {
        n0++;
        s0 += y[i];
      }
    }
    if (n1 < 5 || n0 < 5) continue;
    const w = (n1 * n0) / (n1 + n0);
    num += w * (s1 / n1 - s0 / n0);
    den += w;
  }
  return den > 0 ? num / den : 0;
}
/** 分層加權差的標準化統計量（MH 式權重；各層以合併變異估計）。 */
function stratZ(mask: boolean[], y: number[], strata: number[][]): number {
  let num = 0,
    den = 0,
    v = 0;
  for (const ix of strata) {
    let n1 = 0,
      s1 = 0,
      q1 = 0,
      n0 = 0,
      s0 = 0,
      q0 = 0;
    for (const i of ix) {
      if (mask[i]) (n1++, (s1 += y[i]), (q1 += y[i] * y[i]));
      else (n0++, (s0 += y[i]), (q0 += y[i] * y[i]));
    }
    if (n1 < 5 || n0 < 5) continue;
    const m1 = s1 / n1,
      m0 = s0 / n0;
    const sp = (q1 - n1 * m1 * m1 + (q0 - n0 * m0 * m0)) / Math.max(1, n1 + n0 - 2);
    const w = (n1 * n0) / (n1 + n0);
    num += w * (m1 - m0);
    den += w;
    v += w * w * sp * (1 / n1 + 1 / n0);
  }
  return den > 0 && v > 0 ? num / den / (Math.sqrt(v) / den) : 0;
}
function makeStrata(selMasks: boolean[][], n: number): number[][] {
  const map = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = selMasks.map((m) => (m[i] ? "1" : "0")).join("");
    const a = map.get(k);
    if (a) a.push(i);
    else map.set(k, [i]);
  }
  return [...map.values()];
}
function condP(mask: boolean[], y: number[], strata: number[][], perms: number, rnd: () => number): number {
  const obs = Math.abs(stratDiff(mask, y, strata));
  let ge = 0;
  const pm = mask.slice();
  for (let b = 0; b < perms; b++) {
    for (const ix of strata) {
      for (let t = ix.length - 1; t > 0; t--) {
        const j = Math.floor(rnd() * (t + 1));
        const a = ix[t],
          c = ix[j];
        const tmp = mask[a];
        pm[a] = mask[c];
        pm[c] = tmp;
      }
    }
    if (Math.abs(stratDiff(pm, y, strata)) >= obs - 1e-15) ge++;
    // 重新以原 mask 為起點（置換在分層內獨立，不需還原；但為與 obs 對照，每輪從原 mask 複製）
    for (const ix of strata) for (const i of ix) pm[i] = mask[i];
  }
  return (1 + ge) / (1 + perms);
}

export function conditionalSelect(
  ids: string[],
  masks: Record<string, boolean[]>,
  y: number[],
  rnd: () => number,
  opts: { perms?: number; maxSel?: number; alpha?: number; rankOnly?: boolean } = {},
): CondResult {
  const perms = opts.perms ?? 300,
    maxSel = opts.maxSel ?? 4,
    alpha = opts.alpha ?? 0.05;
  const n = y.length;
  const ord = ids
    .map((id) => ({ id, a: Math.abs(diffStat(masks[id], y).phi) }))
    .sort((p, q) => q.a - p.a)
    .map((x) => x.id);
  const selected: string[] = [];
  const explained: CondResult["explained"] = {};
  let remaining = ord.slice();
  if (!remaining.length) return { selected, explained };
  selected.push(remaining.shift()!);
  while (remaining.length && selected.length < maxSel) {
    const strata = makeStrata(
      selected.map((s) => masks[s]),
      n,
    );
    // 根因修補（A36）：舊版對每個候選都用 300 次置換，最小 p=1/301≈0.0033，
    // 當剩餘候選 >16 時 Bonferroni 門檻 alpha/剩餘 < 0.0033，永遠無法選入第二個規則（真結構被錯標為「被解釋」）。
    // 現在：先以分層 z 統計量（解析式）排序，只對第一名做足夠次數的置換檢定（次數隨剩餘數調整）。
    let bestId = "",
      bestZ = -1;
    const zmap: Record<string, number> = {};
    for (const id of remaining) {
      const z = Math.abs(stratZ(masks[id], y, strata));
      zmap[id] = z;
      if (z > bestZ) {
        bestZ = z;
        bestId = id;
      }
    }
    if (opts.rankOnly) {
      // 只排序不檢定（用於篩選階段決定誰先進確認名額）：每輪取「給定已選者後」分層 z 最大者
      selected.push(bestId);
      remaining = remaining.filter((x) => x !== bestId);
      continue;
    }
    const need = Math.min(40000, Math.max(perms, Math.ceil(3 / (alpha / remaining.length))));
    const bestP = condP(masks[bestId], y, strata, need, rnd);
    const pmap: Record<string, number> = {};
    for (const id of remaining) pmap[id] = id === bestId ? bestP : NaN;
    if (bestP <= alpha / remaining.length) {
      selected.push(bestId);
      remaining = remaining.filter((x) => x !== bestId);
    } else {
      for (const id of remaining) explained[id] = { by: selected.slice(), p: +pmap[id].toFixed(4) };
      remaining = [];
    }
  }
  for (const id of remaining) explained[id] = { by: selected.slice(), p: NaN }; // 已達 maxSel，未再檢驗
  return { selected, explained };
}
