// cli_answer.ts — 解釋題（「為什麼…」「原因是什麼」）：先講結論，再給 3–6 個有機制的解釋，最後落到「對你的含義」。
// 取代舊地圖流程當解釋題預設：廣度＝跨家族的競爭解釋＋至少一個被排除的替代解釋；深度＝每個解釋有機制鏈、反例、可查觀察點；
// 不設想法數量配額（上限 6 個，避免填充）；憑記憶的主張保留並標示；證據分級與年代檢查；輸出有長度上限。
import { arg, die, need } from "./cli_core.ts";
import { ETYPE, arr, len, cap, checkEvidence, checkSchema, readB as readJson } from "./cli_brief.ts";
import { DECISION_TEMPLATE, autoLimits, card, decisionLines, decisionProblems, evidenceMix, nextSteps, table } from "./cli_style.ts";

export const ANSWER_MAX_CHARS = 3600;
export const ANSWER_TEMPLATE = {
  schema_version: 3,
  question: "使用者原本的問題",
  reader: { who: "誰會用這個答案做決定或行動", assumed: false, assumption_note: "若 assumed=true：寫明你替讀者假設了什麼" },
  answer: "先講結論（20–300 字）：最可能的解釋是什麼、有多確定、讀者可以怎麼用",
  confidence: "高|中|低",
  explanations: [
    {
      id: "X1", family: "家族（例如：激勵／制度／技術／行為／環境／測量）", claim: "這個解釋的主張",
      mechanism: "原因→中介→中介→結果（≥3 個箭頭、≥4 個不同節點）",
      counter: "什麼觀察會推翻它", observable: "可以查什麼來檢驗", rival: "同一現象的另一個原因（不能只是換句話說）",
      basis: "E1 或 from_memory", confidence: "高|中|低", causal_level: "association|mechanism|intervention",
    },
  ],
  alternatives: [{ claim: "你考慮過但沒有選的解釋", why_less_likely: "為什麼較不可能" }],
  implications: [{ situation: "若讀者處於…", do: "就該…", caveat: "這個建議的證據強度／限制" }],
  evidence: [{ id: "E1", claim: "這條證據支持什麼", source: "來源", type: "research|official|encyclopedia|news|vendor|opinion|memory", year: 2024, scope: "適用範圍", year_of_fact: "選填", explains_period_end: "選填" }],
  key_claims: [{ claim: "答案依賴的關鍵事實", basis: "E1 或 from_memory" }],
  objections: [{ objection: "最強的反對意見", response: "回應", outcome: "holds|weakened|refuted" }],
  would_change_mind: "什麼證據會改變結論",
  decision: DECISION_TEMPLATE,
  weakest_link: "最脆弱的地方",
};
const CONF = new Set(["高", "中", "低"]);
const RANK: Record<string, number> = { 高: 3, 中: 2, 低: 1 };
const LEVELS = new Set(["association", "mechanism", "intervention"]);
const CAUSAL_RE = /導致|造成|使得|引起|引發|促使|讓[^，。]{1,6}變/;
const bg = (t: string) => { const c = t.replace(/[\s，。、；：「」（）()\-→]/g, ""); const o = new Set<string>(); for (let i = 0; i < c.length - 1; i++) o.add(c.slice(i, i + 2)); return o; };
const jac = (a: string, b: string) => { const x = bg(a), y = bg(b); if (!x.size || !y.size) return 0; let n = 0; x.forEach((v) => y.has(v) && n++); return n / (x.size + y.size - n); };

export function checkAnswer(b: any) {
  const gaps: string[] = [];
  const warnings: string[] = [];
  const g = (s: string) => gaps.push(s);
  checkSchema(b, "answer", g, (x) => warnings.push(x));
  if (len(b.question) < 4) g("question 缺");
  const rd = b.reader;
  if (!rd || len(rd.who) < 2) g("reader.who 缺（誰會用這個答案）");
  else if (typeof rd.assumed !== "boolean") g("reader.assumed 必須是 true/false");
  else if (rd.assumed && len(rd.assumption_note) < 8) g("reader.assumed=true 時要寫 assumption_note");
  const explainOnly = false; // A60：explain_only 已移除，每份輸出都要有方向決策
  if (b.explain_only !== undefined) g("explain_only 已移除：每份輸出都要有方向決策（decision.stance），純解釋題也要替讀者假設一個決策");
  if (len(b.answer) < 20) g("answer 太短（先講結論：最可能的解釋、有多確定、怎麼用，≥20 字）");
  if (!CONF.has(b.confidence)) g("confidence 必須是 高|中|低（不要用小數）");

  const ev = arr(b.evidence);
  const evById = checkEvidence(ev, g);
  const strong = ev.filter((e) => ETYPE[e?.type] === "強").length;

  const xs = arr(b.explanations);
  if (xs.length < 3) g(`explanations ${xs.length} < 3（廣度：至少 3 個互相競爭的解釋）`);
  if (xs.length > 6) g(`explanations ${xs.length} > 6（只留最重要的；太多會變成填充）`);
  const ids = new Set<string>();
  xs.forEach((x, i) => {
    const tag = `explanations[${i}]`;
    if (len(x?.id) < 2) g(`${tag}: id 缺`); else if (ids.has(x.id)) g(`${tag}: id 重複`); else ids.add(x.id);
    if (len(x?.family) < 2) g(`${tag}: family 缺`);
    if (len(x?.claim) < 10) g(`${tag}: claim 缺或太短`);
    const arrows = (String(x?.mechanism ?? "").match(/→|->/g) ?? []).length;
    const nodes = new Set(String(x?.mechanism ?? "").split(/→|->/).map((t: string) => t.trim()).filter(Boolean));
    if (arrows < 3 || nodes.size < 4) g(`${tag}: mechanism 太淺（要 ≥3 個箭頭、≥4 個不同節點：原因→中介→中介→結果；現在 ${arrows} 個箭頭、${nodes.size} 個節點）`);
    if (len(x?.counter) < 10) g(`${tag}: counter 缺（什麼觀察會推翻它）`);
    if (len(x?.observable) < 8) g(`${tag}: observable 缺（可以查什麼）`);
    if (len(x?.rival) < 8) g(`${tag}: rival 缺（同一現象的另一個原因）`);
    else if (jac(x.rival, `${x.claim}${x.mechanism}`) > 0.35 || jac(x.rival, x.claim) > 0.5) g(`${tag}: rival 只是複述自己的主張，不是另一個原因`);
    if (x?.basis !== "from_memory" && !evById.has(x?.basis)) g(`${tag}: basis 必須是 from_memory 或 evidence 的 id`);
    if (!CONF.has(x?.confidence)) g(`${tag}: confidence 必須是 高|中|低`);
    if (!LEVELS.has(x?.causal_level)) g(`${tag}: causal_level 必須是 association|mechanism|intervention`);
    else {
      const e = evById.get(x?.basis);
      if (x.causal_level === "mechanism" && !e) g(`${tag}: causal_level=mechanism 需要有證據支持（basis 要是證據 id）`);
      if (x.causal_level === "intervention" && !(e && ETYPE[e.type] === "強")) g(`${tag}: causal_level=intervention 需要強證據（research／official）`);
    }
    if (x?.confidence === "高" && !(evById.get(x?.basis) && ETYPE[evById.get(x.basis).type] === "強")) g(`${tag}: 信心『高』需要強證據（research／official）；憑記憶或弱證據只能到『中』`);
  });
  const fams = new Set(xs.map((x) => String(x?.family ?? "").trim()).filter(Boolean));
  if (xs.length >= 3 && fams.size < 2) g("explanations 全屬同一家族——廣度不足（至少 2 個不同家族）");
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++)
      if (jac(`${xs[i]?.claim}${xs[i]?.mechanism}`, `${xs[j]?.claim}${xs[j]?.mechanism}`) > 0.5) g(`explanations[${i}] 與 [${j}] 幾乎是同一個解釋換名字`);
  for (let i = 1; i < xs.length; i++) if ((RANK[xs[i]?.confidence] ?? 0) > (RANK[xs[i - 1]?.confidence] ?? 0)) g("explanations 要依信心由高到低排列（第一個是你最相信的）");
  const top = xs[0];
  if (top && CONF.has(b.confidence) && RANK[b.confidence] > (RANK[top.confidence] ?? 0)) g("整體 confidence 不能高於第一個解釋的 confidence");
  if (CAUSAL_RE.test(String(b.answer ?? "")) && top?.causal_level === "association") g("answer 用了因果字眼（導致／造成…），但第一個解釋只有相關層級（association）：改成『與…有關』，或補上機制與證據");

  const alts = arr(b.alternatives);
  if (alts.length < 1) g("alternatives 缺（至少 1 個你考慮過但沒選的解釋，並說為什麼較不可能）");
  alts.forEach((a, i) => { if (len(a?.claim) < 8 || len(a?.why_less_likely) < 8) g(`alternatives[${i}]: claim／why_less_likely 缺`); });

  const imps = arr(b.implications);
  if (!explainOnly) {
    if (imps.length < 2) g(`implications ${imps.length} < 2（對讀者的含義：若處於某情況就該怎麼做，並註明證據強度）`);
    imps.forEach((m, i) => { if (len(m?.situation) < 4 || len(m?.do) < 6 || len(m?.caveat) < 6) g(`implications[${i}]: situation／do／caveat 缺`); });
  }
  const kc = arr(b.key_claims);
  if (kc.length < 3) g(`key_claims ${kc.length} < 3`);
  kc.forEach((k, i) => { if (len(k?.claim) < 6) g(`key_claims[${i}]: claim 缺`); if (k?.basis !== "from_memory" && !evById.has(k?.basis)) g(`key_claims[${i}]: basis 必須是 from_memory 或 evidence 的 id`); });
  const ob = arr(b.objections);
  if (ob.length < 2) g(`objections ${ob.length} < 2`);
  ob.forEach((o, i) => {
    if (len(o?.objection) < 12 || len(o?.response) < 12) g(`objections[${i}]: objection／response 缺或太短`);
    if (!["holds", "weakened", "refuted"].includes(o?.outcome)) g(`objections[${i}]: outcome 必須是 holds|weakened|refuted`);
  });
  if (ob.length >= 2 && ob.every((o) => o?.outcome === "weakened")) warnings.push("所有反對意見都標為『部分成立』：自己反駁自己通常太客氣");
  if (len(b.would_change_mind) < 10) g("would_change_mind 缺");
  if (!explainOnly) decisionProblems(b.decision, g);
  if (len(b.weakest_link) < 10) g("weakest_link 缺");

  cap(gaps, b.answer, 300, "answer"); cap(gaps, rd?.assumption_note, 80, "reader.assumption_note");
  xs.forEach((x, i) => { cap(gaps, x?.claim, 90, `explanations[${i}].claim`); cap(gaps, x?.mechanism, 140, `explanations[${i}].mechanism`); cap(gaps, x?.counter, 80, `explanations[${i}].counter`); cap(gaps, x?.observable, 80, `explanations[${i}].observable`); cap(gaps, x?.rival, 80, `explanations[${i}].rival`); });
  alts.forEach((a, i) => { cap(gaps, a?.claim, 80, `alternatives[${i}].claim`); cap(gaps, a?.why_less_likely, 100, `alternatives[${i}].why_less_likely`); });
  imps.forEach((m, i) => { cap(gaps, m?.situation, 60, `implications[${i}].situation`); cap(gaps, m?.do, 100, `implications[${i}].do`); cap(gaps, m?.caveat, 80, `implications[${i}].caveat`); });
  ob.forEach((o, i) => { cap(gaps, o?.objection, 120, `objections[${i}].objection`); cap(gaps, o?.response, 120, `objections[${i}].response`); });
  ev.forEach((e, i) => { cap(gaps, e?.claim, 120, `evidence[${i}].claim`); cap(gaps, e?.scope, 70, `evidence[${i}].scope`); cap(gaps, e?.source, 80, `evidence[${i}].source`); });
  kc.forEach((k, i) => cap(gaps, k?.claim, 70, `key_claims[${i}].claim`));
  cap(gaps, b.would_change_mind, 120, "would_change_mind"); cap(gaps, b.weakest_link, 120, "weakest_link");

  if (ev.length && strong === 0) warnings.push("沒有任何強證據（research/official）");
  const mem = kc.filter((k) => k?.basis === "from_memory").length;
  if (kc.length && mem === kc.length) warnings.push("所有關鍵主張都憑記憶");
  let renderChars = 0;
  if (gaps.length === 0) {
    renderChars = renderAnswer(b).length;
    if (renderChars > ANSWER_MAX_CHARS) gaps.push(`答案輸出共 ${renderChars} 字，超過上限 ${ANSWER_MAX_CHARS}：精簡次要內容`);
  }
  return { ok: gaps.length === 0, gaps, warnings, stats: { render_chars: renderChars, explanations: xs.length, families: fams.size, evidence: ev.length, strong_evidence: strong, key_claims_from_memory: mem, key_claims: kc.length } };
}

export function renderAnswer(b: any): string {
  const evBy = new Map<string, any>(arr(b.evidence).map((e) => [e.id, e]));
  const LV: Record<string, string> = { association: "僅相關", mechanism: "有機制支持", intervention: "介入證據" };
  const OC: Record<string, string> = { holds: "站得住", weakened: "部分成立、已下調", refuted: "被反駁" };
  const out: string[] = [];
  const mix = evidenceMix(arr(b.evidence));
  const memN = arr(b.key_claims).filter((k: any) => k.basis === "from_memory").length;
  const top = arr(b.explanations)[0];
  out.push(
    card([
      ...(b.decision ? decisionLines(b.decision) : []),
      `答案：${b.answer}`,
      `信心：${b.confidence}；最可信的解釋：${top?.claim}（${LV[top?.causal_level]}）`,
      `證據：${mix.text}；憑記憶的主張 ${memN} 項；競爭解釋 ${arr(b.explanations).length} 個`,
      arr(b.implications).length ? `對讀者：${arr(b.implications).length} 種情境的做法（見「對你的含義」）` : false,
      `什麼會改變結論：${b.would_change_mind}`,
      `最脆弱：${b.weakest_link}`,
    ]),
  );
  out.push(`## 答案（信心：${b.confidence}）\n${b.answer}${b.reader.assumed ? `\n（讀者：${b.reader.who}；我替你假設：${b.reader.assumption_note}）` : ""}`);
  out.push(
    `## 為什麼（依信心排序）\n${arr(b.explanations)
      .map((x: any, i: number) => {
        const e = evBy.get(x.basis);
        const src = x.basis === "from_memory" ? "**憑知識、未查證**" : `${x.basis}（${ETYPE[e.type]}｜${e.type}｜${e.year}）`;
        return `${i + 1}. **${x.claim}**【${LV[x.causal_level]}｜信心 ${x.confidence}｜${x.family}】\n   機制：${x.mechanism}\n   若出現「${x.counter}」就不成立；可查：${x.observable}\n   依據：${src}`;
      })
      .join("\n")}`,
  );
  out.push(`## 其他可能但較不可能的解釋\n${arr(b.alternatives).map((a: any) => `- ${a.claim}：${a.why_less_likely}`).join("\n")}`);
  if (arr(b.implications).length) out.push(`## 對你的含義\n${arr(b.implications).map((m: any) => `- 若${m.situation}：${m.do}（${m.caveat}）`).join("\n")}`);
  out.push(`## 證據強度\n${arr(b.evidence).length ? table(["編號", "強度", "類型", "年份", "支持什麼", "適用範圍", "來源"], arr(b.evidence).map((e: any) => [e.id, ETYPE[e.type], e.type, e.year, e.claim, e.scope, e.source])) : "沒有查證任何證據。"}`);
  out.push(`## 憑知識、未查證的主張\n${arr(b.key_claims).filter((k: any) => k.basis === "from_memory").map((k: any) => `- ${k.claim}`).join("\n") || "（無）"}`);
  out.push(`## 最強反對意見\n${arr(b.objections).map((o: any) => `- ${o.objection} → ${OC[o.outcome]}：${o.response}`).join("\n")}`);
  out.push(`## 什麼會改變結論\n${b.would_change_mind}\n\n## 最脆弱的地方\n${b.weakest_link}`);
  out.push(autoLimits({ ev: arr(b.evidence), memoryClaims: memN, extra: top?.causal_level === "association" ? ["最可信的解釋目前只有相關證據，不能當成因果。"] : [] }));
  out.push(nextSteps(["依「對你的含義」找到自己的情境，照做並記錄結果", "檢查「什麼會改變結論」那項證據，有新資料就回來修改", "有新證據就更新 evidence，重新 --answer-check 再輸出"]));
  return out.join("\n\n");
}
export function cmdAnswerTemplate() {
  console.log(JSON.stringify({ template: ANSWER_TEMPLATE, flow: [
    "1. 先想讀者是誰、會怎麼用這個答案；沒說就替讀者假設並標明（reader.assumed=true）",
    "2. 寫 3–6 個互相競爭、跨家族的解釋（不是越多越好），每個有機制、反例、可查觀察點、另一個原因",
    "3. 能查就查：證據標來源類型、年份、適用範圍；查不到的主張標 from_memory，不丟掉也不假裝查過",
    "4. 解釋依信心由高到低排；最相信的那個要有強證據才能標『高』",
    "5. 寫答案（先講結論）與對讀者的含義；寫最強反對意見",
    "6. --answer-check --file a.json 補到 ok:true；--answer-render --file a.json 取得輸出",
  ] }, null, 1));
}
export function cmdAnswerCheck() { console.log(JSON.stringify(checkAnswer(readJson()), null, 1)); }
export function cmdAnswerRender() {
  const b = readJson(); const c = checkAnswer(b);
  if (!c.ok) die("E122", "答案未通過檢查，不能產生輸出：" + c.gaps.slice(0, 3).join("；"));
  console.log(renderAnswer(b));
  if (c.warnings.length) console.error("WARN: " + c.warnings.join("；"));
}
