// cli_style.ts — 全部人讀輸出共用的「看板風格」：結論卡在最前面（讀者看完這一塊就能停）→ 表格 → 衝突／反對 → 缺口與資料限制（自動產生）→ 下一步
// 原則：只改呈現，不改任何檢查與欄位；每個 render 仍然要先通過各自的 check。
import { ETYPE } from "./cli_brief.ts";

export const md = (s: any) => String(s ?? "").replace(/\|/g, "／").replace(/\n+/g, " ");
export const table = (head: string[], rows: any[][]) =>
  `| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n${rows.map((r) => `| ${r.map(md).join(" | ")} |`).join("\n")}`;
export const card = (lines: Array<string | false | null | undefined>) => `## 結論卡\n${lines.filter((x): x is string => !!x).map((x) => `- ${x}`).join("\n")}`;
export const section = (title: string, body: string) => `## ${title}\n${body}`;

/** 證據組成：強／中／弱各幾筆（來源類型見 ETYPE） */
export function evidenceMix(ev: any[]) {
  const n = { 強: 0, 中: 0, 弱: 0 } as Record<string, number>;
  for (const e of ev) { const k = ETYPE[e?.type]; if (k && k in n) n[k]++; }
  return { total: ev.length, ...n, text: ev.length ? `${ev.length} 筆（強 ${n["強"]}、中 ${n["中"]}、弱 ${n["弱"]}）` : "沒有查證任何證據" };
}
/** 自動產生的資料限制：從欄位算出來，不靠人寫 */
export function autoLimits(o: { ev: any[]; memoryClaims?: number; blocking?: string[]; weakest?: string; unchecked?: number; extra?: string[] }) {
  const m = evidenceMix(o.ev); const L: string[] = [];
  if (!m.total) L.push("沒有任何查證過的證據，結論等於憑知識的推理。");
  else if (m["強"] === 0) L.push(`沒有強證據（官方／研究）；${m.total} 筆證據全是中或弱，信心不應高。`);
  else if (m["強"] < 2) L.push(`強證據只有 ${m["強"]} 筆。`);
  if (o.memoryClaims) L.push(`${o.memoryClaims} 項主張憑記憶、未查證（見上）。`);
  if (o.unchecked) L.push(`${o.unchecked} 個想法只是假說，尚未查證。`);
  if (o.blocking?.length) L.push(`缺少只有你手上才有的資料：${o.blocking.join("；")}，所以這是「先查再決定」。`);
  if (o.weakest) L.push(`最脆弱的一環：${o.weakest}`);
  L.push(...(o.extra ?? []));
  L.push("這不是個人化的專業建議；數字與門檻請依自己的資料調整。");
  return section("資料限制（自動產生）", L.map((x) => `- ${x}`).join("\n"));
}
export const nextSteps = (items: string[]) => section("下一步", items.map((x, i) => `${i + 1}. ${x}`).join("\n"));

// ===== 決策區塊（A49）：所有流程共用的五個欄位，結論卡第一塊就是它 =====
export const DECISION_TEMPLATE = {
  now: "現在做什麼（一句話，動詞開頭）",
  fallback: "若現在非選不可、又沒時間查，預設選哪個",
  switch_if: [{ when: "什麼可量測的條件出現（含指標與門檻）", then: "就改做什麼" }],
  stop_loss: "停損：什麼可量測的情況出現就停下並回到原狀",
  review: "複查日期或頻率（例如每月第一週）",
  owner: "誰負責（角色即可）",
};
const MEAS = /\d|[<>≥≤＞＜]|超過|低於|高於|至少|連續/;
/** 檢查決策區塊；g 是各流程自己的「加缺口」函式 */
export function decisionProblems(d: any, g: (s: string) => void, prefix = "decision") {
  const L = (x: any) => String(x ?? "").trim().length;
  if (!d || typeof d !== "object" || Array.isArray(d)) { g(`${prefix} 缺（現在做什麼、若非選不可選哪個、什麼條件改做什麼、停損與複查、誰負責）`); return; }
  if (L(d.now) < 6) g(`${prefix}.now 缺（現在做什麼，≥6 字）`);
  if (L(d.fallback) < 4) g(`${prefix}.fallback 缺（若現在非選不可，預設選哪個）`);
  const sw = Array.isArray(d.switch_if) ? d.switch_if : [];
  if (sw.length < 1) g(`${prefix}.switch_if 至少 1 條（什麼可量測的條件出現就改做什麼）`);
  sw.forEach((x: any, i: number) => {
    if (L(x?.when) < 8 || L(x?.then) < 4) g(`${prefix}.switch_if[${i}]: when／then 缺`);
    else if (!MEAS.test(String(x.when))) g(`${prefix}.switch_if[${i}].when 要可量測（要有數字或比較，例如「>250k」「連續兩個月」）`);
  });
  if (L(d.stop_loss) < 10) g(`${prefix}.stop_loss 缺（≥10 字）`);
  else if (!MEAS.test(String(d.stop_loss))) g(`${prefix}.stop_loss 要可量測（要有數字或比較）`);
  if (L(d.review) < 3) g(`${prefix}.review 缺（複查日期或頻率）`);
  if (L(d.owner) < 2) g(`${prefix}.owner 缺（誰負責）`);
  if (L(d.now) > 90) g(`${prefix}.now 超過 90 字（決策要一句話講完）`);
  if (L(d.fallback) > 60) g(`${prefix}.fallback 超過 60 字`);
  if (L(d.stop_loss) > 100) g(`${prefix}.stop_loss 超過 100 字`);
}
/** 結論卡開頭的決策行（所有流程一致） */
export function decisionLines(d: any): string[] {
  const sw = (Array.isArray(d?.switch_if) ? d.switch_if : []).slice(0, 3).map((x: any) => `${md(x.when)} → ${md(x.then)}`);
  return [
    `**現在做什麼：${md(d.now)}**（${md(d.owner)}）`,
    `若非選不可：${md(d.fallback)}`,
    sw.length ? `改做條件：${sw.join("；")}${(d.switch_if ?? []).length > 3 ? `；另 ${(d.switch_if ?? []).length - 3} 條` : ""}` : "",
    `停損：${md(d.stop_loss)}；複查：${md(d.review)}`,
  ].filter(Boolean);
}
