// 擴展迴圈：由篩選半資料為存活想法生成子想法（更簡單的成分、條件化、門檻細化）。子想法只依賴篩選半，不偷看確認半。
import type { Ctx, IdeaSpec } from "./types.ts";
export function refineRule(rule: string, S: any[], cols: string[]): string[] {
  const out: string[] = [];
  const re = /([A-Za-z_]\w*)\s*(>=|>|<=|<)\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/g;
  let m: RegExpExecArray | null;
  let cnt = 0;
  while ((m = re.exec(rule)) && cnt < 2) {
    const c = m[1];
    if (!cols.includes(c)) continue;
    const vals = S.map((r) => r[c]);
    if (!vals.every((v: any) => typeof v === "number")) continue;
    const s = [...(vals as number[])].sort((a, b) => a - b);
    const x = Number(m[3]);
    const q = s.filter((v) => v <= x).length / s.length;
    cnt++;
    for (const dq of [-0.1, 0.1]) {
      const nq = Math.min(0.95, Math.max(0.05, q + dq));
      const nx = s[Math.floor(nq * (s.length - 1))];
      const rep = String(+nx.toPrecision(5));
      if (rep === m[3]) continue;
      out.push(rule.slice(0, m.index + m[0].length - m[3].length) + rep + rule.slice(m.index + m[0].length));
    }
  }
  return out;
}
/** 產生子想法（尚未篩選）。呼叫端負責篩選並併入候選池。 */
export function makeChildren(ctx: Ctx, ideas: IdeaSpec[]): IdeaSpec[] {
  const { o, S, per, sgn, passed } = ctx;
  const kids: IdeaSpec[] = [];
  const have = new Set(ideas.map((x) => x.rule));
  const cap = o.expand?.maxKids ?? 200;
  const addKid = (par: string, rule: string, why: string) => {
    if (have.has(rule) || kids.length >= cap) return;
    have.add(rule);
    kids.push({ id: `${par}~${kids.length}`, rule, sign: sgn[par], parent: par, why });
  };
  for (const id of passed.slice()) {
    const par = ideas.find((x) => x.id === id)!;
    for (const c of per[id].ladder?.children ?? []) addKid(id, c.rule, c.why);
    if (o.expand?.refine) for (const r of refineRule(par.rule, S, o.cols)) addKid(id, r, "門檻細化");
  }
  return kids;
}
