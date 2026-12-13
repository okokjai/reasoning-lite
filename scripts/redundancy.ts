// 想法間冗餘檢驗：兩兩互相分層，找出被別的想法解釋掉的想法。
import { diffStat } from "./stats.ts";
export function redundancy(ids: string[], masks: Record<string, boolean[]>, y: number[]) {
  const res: Record<string, { by: string; ret: number } | null> = {};
  const eff: Record<string, { d: number; a: number }> = {};
  for (const id of ids) {
    const st = diffStat(masks[id], y);
    eff[id] = { d: st.diff, a: Math.abs(st.phi) };
  }
  const within = (A: boolean[], B: boolean[]) => {
    let num = 0,
      den = 0;
    for (const flag of [true, false]) {
      const ix: number[] = [];
      for (let i = 0; i < y.length; i++) if (B[i] === flag) ix.push(i);
      const st = diffStat(
        ix.map((i) => A[i]),
        ix.map((i) => y[i]),
      );
      if (st.n1 < 20 || st.n0 < 20) return null;
      const w = (st.n1 * st.n0) / (st.n1 + st.n0);
      num += w * st.diff;
      den += w;
    }
    return den > 0 ? num / den : null;
  };
  for (const A of ids) {
    res[A] = null;
    for (const B of ids) {
      if (A === B) continue;
      const ov = diffStat(
        masks[A],
        masks[B].map((v) => (v ? 1 : 0)),
      ).phi;
      if (Math.abs(ov) < 0.15) continue;
      const wa = within(masks[A], masks[B]),
        wb = within(masks[B], masks[A]);
      if (wa === null || wb === null || !eff[A].d || !eff[B].d) continue;
      const retA = (wa * Math.sign(eff[A].d)) / Math.abs(eff[A].d),
        retB = (wb * Math.sign(eff[B].d)) / Math.abs(eff[B].d);
      if (retA < 0.5 && (retB >= 0.5 || eff[B].a > eff[A].a)) {
        if (!res[A] || retA < res[A]!.ret) res[A] = { by: B, ret: +retA.toFixed(2) };
      }
    }
  }
  return res;
}
