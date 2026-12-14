// cli_map.ts — 沒有資料的開放題（解釋、比較、方案、決策）的「廣 → 深 → 分析 → 驗證 → 回饋」可檢查流程。
// 機器只擋沒寫完整的地圖、並把「未查證」的想法強制標在答案裡；不產生內容、不替你查證。
//  廣：≥8 想法、≥5 家族、≥4 種創意算子、想法之間不能只是換名字（機制文字相似度檢查）
//  深：每個想法有機制鏈、反例、可查觀察點、競爭解釋
//  分析：至少一組互相衝突/交互的想法、最弱環節、排序
//  驗證：每個想法 checked(附證據)/unchecked/refuted；unchecked 必須在答案中揭露
//  回饋：被淘汰想法與理由、什麼證據會改變結論
import { readFileSync, existsSync } from "fs";
import { arg, die, need, noFile, unwrapTpl } from "./cli_core.ts";
import { DECISION_TEMPLATE, autoLimits, card, decisionLines, decisionProblems, nextSteps } from "./cli_style.ts";
import { CREATIVE } from "./cli_ideas.ts";

const arrows = (m: string) => (m.match(/→|->/g) ?? []).length;
const nodes = (m: string) => new Set(m.split(/→|->/).map((x) => x.trim()).filter(Boolean)).size;
const bigrams = (s: string) => {
  const t = s.replace(/[\s，。、；：,.→\-<>]/g, "");
  const g = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
  return g;
};
const jac = (a: Set<string>, b: Set<string>) => {
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return a.size + b.size - i === 0 ? 0 : i / (a.size + b.size - i);
};
export const MAP_TEMPLATE = {
  question: "要回答的問題（一句話）",
  scope: "這個答案是要支持什麼決定／誰會用它／什麼算答對",
  ideas: [
    {
      id: "I1",
      family: "不同家族：結構／動機／資源／時程／外部衝擊／資訊品質／制度規則／人的行為…",
      operator: "invert|analogy|constraint_flip|scale_shift|stakeholder|premortem|reframe_target|combine|absence|second_order|data_gap",
      claim: "這個想法主張什麼（可判真假）",
      mechanism: "原因→中介→中介→結果（≥3 個箭頭、≥4 個不同節點）",
      counter: "什麼觀察會反駁它",
      observable: "可以去查的具體事（來源＋指標）",
      rival: "另一個能解釋同樣現象的說法",
      status: "unchecked",
      evidence: "已查證時：來源、日期、查到什麼",
      evidence_scope: "direct|indirect（checked 時必填；indirect＝只是相關背景）",
      source_type: "選填：research|official|encyclopedia|news|vendor|opinion|memory（vendor/opinion/memory 不能標 direct）",
      evidence_year: "選填：證據所述事實發生的年份；與 explains_period_end 並填時會檢查年代",
      explains_period_end: "選填：這個想法要解釋的時期結束年份",
      causal_level: "association|mechanism|intervention",
      confidence: 0.5,
    },
  ],
  tensions: [{ a: "I1", b: "I2", why: "兩者為何衝突或互相放大" }],
  eliminated: [{ idea: "I3", reason: "為何淘汰（證據或邏輯）" }],
  challenges: [{ idea: "I1", objection: "最強反對論點（新角度：樣本偏差/因果倒置/第三變數/時間順序）", response: "你怎麼回應", outcome: "holds|weakened|refuted", confidence_before: 0.6 }],
  weakest_link: "整張地圖最弱的一環與怎麼補",
  would_change_mind: "什麼具體證據出現我會改結論",
  decision: DECISION_TEMPLATE,
  verification_blocked: "（選填）無法查證時說明原因，否則留空",
  answer: { conclusion: "一句話結論", confidence: 0.6 },
};
export function checkMap(m: any) {
  const gaps: string[] = [];
  const warn: string[] = [];
  const str = (v: any, n: number) => typeof v === "string" && v.trim().length >= n;
  if (!str(m.question, 6)) gaps.push("question 缺");
  if (!str(m.scope, 8)) gaps.push("scope 缺：這個答案要支持什麼決定");
  const ids: any[] = Array.isArray(m.ideas) ? m.ideas : [];
  if (!Array.isArray(m.ideas)) gaps.push("ideas 必須是陣列");
  const fam = new Set(ids.map((x) => (x.family ?? "").trim()).filter(Boolean));
  const ops = new Set(ids.map((x) => x.operator).filter((o) => o in CREATIVE));
  if (ids.length < 8) gaps.push(`ideas ${ids.length} < 8：廣度不足`);
  if (fam.size < 5) gaps.push(`家族 ${fam.size} < 5：換不同角度，不是同一類換名字`);
  if (ops.size < 4) gaps.push(`創意算子 ${ops.size} < 4（${Object.keys(CREATIVE).join("/")}）：至少用 4 種不同的想法產生方式`);
  const seen = new Set<string>();
  ids.forEach((x, i) => {
    const t = `ideas[${i}]${x.id ? "(" + x.id + ")" : ""}`;
    if (!str(x.id, 1) || seen.has(x.id)) gaps.push(`${t}: id 缺或重複`);
    seen.add(x.id);
    if (!str(x.claim, 8)) gaps.push(`${t}: claim 缺`);
    if (!str(x.mechanism, 12) || arrows(x.mechanism) < 3 || nodes(x.mechanism) < 4) gaps.push(`${t}: mechanism 需 ≥3 個箭頭、≥4 個不同節點`);
    if (!str(x.counter, 8)) gaps.push(`${t}: counter 缺（什麼觀察會反駁）`);
    if (!str(x.observable, 8)) gaps.push(`${t}: observable 缺（可查的具體事）`);
    if (!str(x.rival, 8)) gaps.push(`${t}: rival 缺（同樣現象的另一種解釋）`);
    if (!["checked", "unchecked", "refuted"].includes(x.status)) gaps.push(`${t}: status checked|unchecked|refuted`);
    if (Number.isInteger(x.evidence_year) && Number.isInteger(x.explains_period_end) && x.evidence_year > x.explains_period_end)
      gaps.push(`${t}: 年代對不上——證據所述事實在 ${x.evidence_year}，晚於它要解釋的時期（至 ${x.explains_period_end}），不能當作原因的證據`);
    if (x.status === "checked" && x.evidence_scope === "direct" && ["vendor", "opinion", "memory"].includes(x.source_type))
      gaps.push(`${t}: 來源類型是 ${x.source_type}（廠商／意見／記憶）不能標 evidence_scope=direct；改標 indirect，或找研究／官方來源`);
    if (x.status === "checked" && !["direct", "indirect"].includes(x.evidence_scope)) gaps.push(`${t}: checked 必須標 evidence_scope：direct（證據直接檢驗這個主張）或 indirect（只是相關背景，沒有檢驗機制）`);
    if ((x.status === "checked" || x.status === "refuted") && !str(x.evidence, 12)) gaps.push(`${t}: ${x.status} 必須附 evidence（來源、日期、查到什麼）`);
    if (str(x.rival, 8) && str(x.mechanism, 12) && jac(bigrams(x.rival), bigrams(x.claim + x.mechanism)) > 0.35)
      gaps.push(`${t}: rival 與自己的主張/機制太像（${jac(bigrams(x.rival), bigrams(x.claim + x.mechanism)).toFixed(2)}）：競爭解釋要是「同一現象的另一個原因」，不是同一句話換說法`);
    if (str(x.rival, 8) && str(x.counter, 8) && jac(bigrams(x.rival), bigrams(x.counter)) > 0.6) gaps.push(`${t}: rival 與 counter 幾乎相同，請分開寫（反例＝什麼觀察推翻我；競爭解釋＝另一個原因也能造成同樣觀察）`);
    if (!["association", "mechanism", "intervention"].includes(x.causal_level)) gaps.push(`${t}: causal_level 需 association（只有相關）| mechanism（有機制與推論支持）| intervention（有介入或準實驗證據）`);
    else if (x.causal_level === "intervention" && !(x.status === "checked" && x.evidence_scope === "direct")) gaps.push(`${t}: causal_level=intervention 必須 status=checked 且 evidence_scope=direct（附介入／準實驗證據）`);
    else if (x.causal_level === "mechanism" && x.status !== "checked") gaps.push(`${t}: causal_level=mechanism 至少要有一項查證（checked）支持其推論；否則請標 association`);
    if (!(typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1)) gaps.push(`${t}: confidence 需 0–1`);
  });
  // 換名字檢查：不同家族但機制/主張幾乎相同
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      if (!a.mechanism || !b.mechanism) continue;
      const s = jac(bigrams(a.mechanism + a.claim), bigrams(b.mechanism + b.claim));
      if (s > 0.5) gaps.push(`${a.id} 與 ${b.id} 的機制/主張相似度 ${s.toFixed(2)} > 0.5：疑似同一想法換名字，合併或改寫`);
    }
  const idset = new Set(ids.map((x) => x.id));
  const tn: any[] = Array.isArray(m.tensions) ? m.tensions : [];
  if (!tn.some((t) => idset.has(t.a) && idset.has(t.b) && t.a !== t.b && str(t.why, 8))) gaps.push("tensions：至少一組互相衝突或互相放大的想法（引用存在的 id 並說明原因）");
  const el: any[] = Array.isArray(m.eliminated) ? m.eliminated : [];
  const refuted = ids.filter((x) => x.status === "refuted").length;
  if (el.length + refuted < 1 || el.some((e) => !str(e.reason, 8))) gaps.push("eliminated：至少淘汰一個想法並寫理由（只增不刪的地圖沒有分析）");
  if (!str(m.weakest_link, 12)) gaps.push("weakest_link 缺");
  decisionProblems(m.decision, (x: string) => gaps.push(x));
  if (!str(m.would_change_mind, 12)) gaps.push("would_change_mind 缺：什麼具體證據會改變結論");
  const live = ids.filter((x) => x.status !== "refuted");
  const unchecked = live.filter((x) => x.status === "unchecked");
  // 回饋迴圈：對信心最高的 2 個想法做一輪「最強反駁」，結果必須反映在信心／狀態上（不是只寫一句話）
  const chs: any[] = Array.isArray(m.challenges) ? m.challenges : [];
  for (const x of [...live].sort((p, q) => q.confidence - p.confidence).slice(0, 2)) {
    const c = chs.find((y) => y.idea === x.id);
    if (!c) { gaps.push(`challenges：信心最高的想法 ${x.id} 還沒有被挑戰（寫最強反對論點、你的回應與結果）`); continue; }
    if (!str(c.objection, 15) || !str(c.response, 12)) gaps.push(`challenges(${x.id}): objection ≥15 字、response ≥12 字`);
    else if (jac(bigrams(c.objection), bigrams(x.rival)) > 0.6 || jac(bigrams(c.objection), bigrams(x.counter)) > 0.6) gaps.push(`challenges(${x.id}): 反駁不得重複 rival/counter，要提出新的角度（例：樣本偏差、因果倒置、被遺漏的第三變數、時間順序）`);
    if (!["holds", "weakened", "refuted"].includes(c.outcome)) gaps.push(`challenges(${x.id}): outcome holds|weakened|refuted`);
    if (c.outcome === "weakened" && !(typeof c.confidence_before === "number" && x.confidence <= c.confidence_before - 0.05)) gaps.push(`challenges(${x.id}): 標 weakened 則需 confidence_before，且現在信心至少下調 0.05`);
    if (c.outcome === "refuted" && x.status !== "refuted") gaps.push(`challenges(${x.id}): 反駁成立就要把該想法 status 改為 refuted 並寫 evidence`);
  }
  const a = m.answer ?? {};
  if (!str(a.conclusion, 8) || !(typeof a.confidence === "number" && a.confidence >= 0 && a.confidence <= 1)) gaps.push("answer.conclusion / answer.confidence 缺");
  const top3 = [...live].sort((x, y) => y.confidence - x.confidence).slice(0, 3);
  if (top3.length && !top3.some((x) => x.status === "checked" && x.evidence_scope === "direct") && !str(m.verification_blocked, 12))
    gaps.push("驗證：信心最高的 3 個想法至少要有 1 個 checked 且 evidence_scope=direct（附證據）；若真的無法查證，寫 verification_blocked 說明為何（工具不可用、需內部資料…）");
  const CAUSAL = /導致|造成|使得|讓.{0,6}(留下|提升|下降|增加|減少)|引起|促成|驅動|因此而|是因為|cause[sd]?\b|leads? to/i;
  const topIdea = [...live].sort((x, y) => y.confidence - x.confidence)[0];
  if (topIdea && typeof a.conclusion === "string" && CAUSAL.test(a.conclusion) && topIdea.causal_level === "association")
    gaps.push(`結論用了因果用語，但信心最高的想法 ${topIdea.id} 只有相關證據（causal_level=association）：改寫成「與……有關」，或補到 mechanism／intervention 證據`);
  const top = [...live].sort((x, y) => y.confidence - x.confidence)[0];
  if (top && top.status === "unchecked" && typeof a.confidence === "number" && a.confidence > 0.75) gaps.push("信心最高的想法未查證，但整體信心 >0.75：未查證的想法不能撐起高信心");
  if (ids.length && ids.every((x) => x.status === "unchecked")) warn.push("全部想法皆未查證：答案只能稱為「假說清單」，建議至少查證信心最高的兩個");
  const share = live.length ? live.reduce((n, x) => n + (x.status === "checked" ? (x.evidence_scope === "direct" ? 1 : 0.5) : 0), 0) / live.length : 0;
  return {
    ok: gaps.length === 0,
    gaps,
    warn,
    stats: { ideas: ids.length, families: fam.size, operators: ops.size, checked_share: +share.toFixed(2), refuted, eliminated: el.length },
    must_disclose: unchecked.map((x) => `${x.id}：${x.claim}`),
  };
}
export function renderMap(m: any): string {
  const ids: any[] = m.ideas ?? [];
  const live = ids.filter((x) => x.status !== "refuted").sort((a, b) => b.confidence - a.confidence);
  const LV: Record<string, string> = { association: "僅相關", mechanism: "有機制支持", intervention: "介入證據" };
  const weakened = new Set((m.challenges ?? []).filter((c: any) => c.outcome === "weakened").map((c: any) => c.idea));
  const L = (x: any) => `- **${x.claim}**【${LV[x.causal_level] ?? "未標"}${weakened.has(x.id) ? "，挑戰後已削弱" : ""}】（${x.status === "checked" ? "已查證：" + x.evidence : "假說，未查證"}；信心 ${x.confidence}）\n  機制：${x.mechanism}\n  反例：${x.counter}｜可查：${x.observable}`;
  const nChecked = live.filter((x) => x.status === "checked").length, nUn = live.filter((x) => x.status === "unchecked").length;
  const nRef = ids.filter((x) => x.status === "refuted").length;
  const top1 = live[0];
  const cardTxt = card([
    ...(m.decision ? decisionLines(m.decision) : []),
    `結論：${m.answer?.conclusion}（信心 ${m.answer?.confidence}）`,
    `想法 ${ids.length} 個：已查證 ${nChecked}、假說 ${nUn}、已反駁 ${nRef}；挑戰回合 ${(m.challenges ?? []).length} 次，其中削弱 ${weakened.size} 個`,
    top1 && `最可信的想法：${top1.claim}（信心 ${top1.confidence}，${LV[top1.causal_level] ?? "未標"}）`,
    `最弱環節：${m.weakest_link}`,
  ]);
  const lim = autoLimits({ ev: [], unchecked: nUn, extra: ["想法地圖沒有統一的證據表；已查證的想法附證據文字，其餘都是假說。"] }).replace("沒有任何查證過的證據，結論等於憑知識的推理。\n- ", "");
  return [
    cardTxt,
    `## 結論\n${m.answer?.conclusion}（信心 ${m.answer?.confidence}）`,
    `## 依信心排序的解釋\n${live.map(L).join("\n")}`,
    `## 互相衝突／放大\n${(m.tensions ?? []).map((t: any) => `- ${t.a} × ${t.b}：${t.why}`).join("\n")}`,
    `## 被淘汰\n${[...(m.eliminated ?? []).map((e: any) => `- ${e.idea}：${e.reason}`), ...ids.filter((x) => x.status === "refuted").map((x) => `- ${x.id}（已反駁）：${x.evidence}`)].join("\n")}`,
    `## 已做過的挑戰\n${(m.challenges ?? []).map((c: any) => `- ${c.idea}：${c.objection} → ${c.outcome}：${c.response}`).join("\n")}\n\n## 最強反對意見（答案中必須正面回應）\n${live.slice(0, 2).map((x) => `- 對「${x.claim}」：${x.rival}；若${x.counter.replace(/^若/, "")}`).join("\n")}`,
    `## 最弱環節\n${m.weakest_link}`,
    `## 什麼證據會改變結論\n${m.would_change_mind}`,
    `## 需要揭露\n${live.filter((x) => x.status === "unchecked").map((x) => `- ${x.id} 尚未查證，僅為假說`).join("\n") || "無"}`,
    lim,
    nextSteps(["把信心最高、尚未查證的想法先查證", "答案裡要正面回應「最強反對意見」", "有新證據就更新想法狀態，重新 --map-check 再輸出"]),
  ].join("\n\n");
}
const readM = () => {
  const p = need("file");
  if (!existsSync(p)) noFile(p);
  try {
    const m = unwrapTpl(JSON.parse(readFileSync(p, "utf8")));
    if (m === null || typeof m !== "object" || Array.isArray(m)) die("E105", `${p} 必須是 JSON 物件`);
    return m;
  } catch (e: any) {
    if (e?.code === "E105") throw e;
    die("E105", `${p} 不是合法 JSON：${e.message}`);
  }
};
export function cmdMapTemplate() {
  console.log(JSON.stringify({ template: MAP_TEMPLATE, operators: CREATIVE, flow: [
    "1. 先寫 question/scope（這個答案支持什麼決定）",
    "2. 廣：用 ≥4 種算子產生 ≥8 個想法、≥5 個家族（別只換名字，機器會比對機制文字）",
    "3. 深：每個想法機制鏈、反例、可查觀察點、競爭解釋",
    "4. 分析：找出互相衝突/放大的想法、淘汰至少一個、寫最弱環節",
    "5. 驗證：能查的去查（WebSearch/工具），標 checked 附證據或 refuted；沒查的維持 unchecked",
    "6. --map-check --file m.json 補到 ok:true；--map-render --file m.json 取得答案骨架（unchecked 會被強制揭露）",
  ] }, null, 1));
}
export function cmdMapCheck() {
  console.log(JSON.stringify(checkMap(readM()), null, 1));
}
export function cmdMapRender() {
  const m = readM();
  const c = checkMap(m);
  if (!c.ok) die("E120", "地圖未通過檢查，不能產生答案骨架：" + c.gaps.slice(0, 3).join("；"));
  console.log(renderMap(m));
}
