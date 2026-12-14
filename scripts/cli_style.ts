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
export const STANCE_CALLS = ["偏多", "偏空", "做", "不做", "先試", "觀望"];
export const DECISION_TEMPLATE = {
  stance: {
    call: "偏多|偏空|做|不做|先試|觀望（偏多＝target 會成立／偏空＝不會；要不要行動用 做／不做／先試。觀望不是方向，必須再填 lean）",
    horizon: "這個方向適用多久（例如 1–3 個月）",
    basis: "為什麼是這個方向：要有可比較的數字（機率、距離、損益比）",
    lean: "只有 call=觀望 時填：偏多｜偏空｜做｜不做（你偏哪一邊）",
    watch_for: "只有 call=觀望 時填：什麼可量測的條件出現就改成明確方向",
  },
  now: "現在做什麼（一句話，動詞開頭）",
  fallback: "若現在非選不可、又沒時間查，預設選哪個",
  switch_if: [{ when: "什麼可量測的條件出現（含指標與門檻）", then: "就改做什麼" }],
  stop_loss: "停損：什麼可量測的情況出現就停下並回到原狀",
  review: "複查日期或頻率（例如每月第一週）",
  owner: "誰負責（角色即可）",
};
const MEAS = /\d|[<>≥≤＞＜]|超過|低於|高於|至少|連續/;
/** 檢查決策區塊；g 是各流程自己的「加缺口」函式 */
export function decisionProblems(d: any, g: (s: string) => void, prefix = "decision", p?: number) {
  const L = (x: any) => String(x ?? "").trim().length;
  if (!d || typeof d !== "object" || Array.isArray(d)) { g(`${prefix} 缺（現在做什麼、若非選不可選哪個、什麼條件改做什麼、停損與複查、誰負責）`); return; }
  if (L(d.now) < 6) g(`${prefix}.now 缺（現在做什麼，≥6 字）`);
  if (L(d.fallback) < 4) g(`${prefix}.fallback 缺（若現在非選不可，預設選哪個）`);
  stanceProblems(d, g, prefix, p);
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
const PASSIVE = /^(維持|不動|等待|觀望|繼續觀察|先觀察|保持|持有不動)/;
/** 方向（stance）：每份輸出都要有明確方向；「維持／觀望」只有在說明偏哪邊與何時改方向時才算 */
export function stanceProblems(d: any, g: (s: string) => void, prefix = "decision", p?: number) {
  const L = (x: any) => String(x ?? "").trim().length;
  const s = d?.stance;
  if (!s || typeof s !== "object" || Array.isArray(s)) { g(`${prefix}.stance 缺（方向：call＝偏多／偏空／做／不做／先試／觀望，加 horizon 與 basis）`); return; }
  if (!STANCE_CALLS.includes(s.call)) { g(`${prefix}.stance.call 必須是 ${STANCE_CALLS.join("／")}`); return; }
  if (L(s.horizon) < 3) g(`${prefix}.stance.horizon 缺（方向適用多久，例如 1–3 個月）`);
  if (L(s.basis) < 15) g(`${prefix}.stance.basis 缺（為什麼是這個方向，≥15 字）`);
  else if (!MEAS.test(String(s.basis))) g(`${prefix}.stance.basis 要有可比較的數字（機率、距離、損益比）`);
  if (L(s.basis) > 120) g(`${prefix}.stance.basis 超過 120 字`);
  if (s.call === "觀望") {
    if (!["偏多", "偏空", "做", "不做"].includes(s.lean)) g(`${prefix}.stance.lean 必須是 偏多｜偏空｜做｜不做：觀望不是方向，要說你偏哪一邊`);
    if (L(s.watch_for) < 10 || !MEAS.test(String(s.watch_for))) g(`${prefix}.stance.watch_for 要可量測（什麼條件出現就改成明確方向，要有數字或比較）`);
  } else if (PASSIVE.test(String(d?.now ?? "").trim())) {
    g(`${prefix}.now 以「維持／不動／等待」開頭，但方向是「${s.call}」：不一致。若確實觀望，call 填觀望並寫 lean 與 watch_for；否則把 now 改成與方向一致的動作`);
  }
  const up = ["偏多", "做"], dn = ["偏空", "不做"], eff = s.call === "觀望" ? s.lean : s.call;
  if (typeof p === "number") {
    if (up.includes(eff) && p <= 0.4) g(`${prefix}.stance 方向「${eff}」與機率 p1=${p} 相反：先改機率或方向（並說明理由）`);
    if (dn.includes(eff) && p >= 0.6) g(`${prefix}.stance 方向「${eff}」與機率 p1=${p} 相反：先改機率或方向（並說明理由）`);
    if (s.call === "觀望" && (p >= 0.65 || p <= 0.35)) g(`${prefix}.stance 機率已明顯偏一邊（p1=${p}）卻選觀望：改成明確方向`);
  }
}
/** 結論卡開頭的決策行（所有流程一致） */
export function decisionLines(d: any): string[] {
  const sw = (Array.isArray(d?.switch_if) ? d.switch_if : []).slice(0, 3).map((x: any) => `${md(x.when)} → ${md(x.then)}`);
  const st = d?.stance;
  const stanceLine = st?.call ? `**方向：${st.call === "觀望" ? `觀望，偏${String(st.lean ?? "").replace(/^偏/, "")}` : st.call}${st.note ? `（${md(st.note)}）` : ""}${st.horizon ? `（${md(st.horizon)}）` : ""}**${st.basis ? `——${md(st.basis)}` : ""}${st.call === "觀望" && st.watch_for ? `；改方向條件：${md(st.watch_for)}` : ""}` : "";
  return [
    stanceLine,
    `**現在做什麼：${md(d.now)}**（${md(d.owner)}）`,
    `若非選不可：${md(d.fallback)}`,
    sw.length ? `改做條件：${sw.join("；")}${(d.switch_if ?? []).length > 3 ? `；另 ${(d.switch_if ?? []).length - 3} 條` : ""}` : "",
    `停損：${md(d.stop_loss)}；複查：${md(d.review)}`,
  ].filter(Boolean);
}
