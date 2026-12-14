// cli_brief.ts — 決策簡報：把推理的結果交給「要做決定的人」。
// 目標：讀者看完能說出「我下一步做什麼、查到什麼就改變做法」。機器擋沒寫完整的簡報，不替你產生內容、不替你查證。
//  必備：≥3 個選項（含維持現狀）、建議＋信心、可量測的判斷規則（若 X 則選項 Y）、先查什麼（結果如何翻轉建議）、
//        執行步驟（第一步誰做什麼多久）、停損、風險與預警、證據（來源類型／年份／適用範圍）、憑知識未查證的關鍵主張、反對意見。
//  誠實：門檻要標依據（證據／起始門檻／假設），起始門檻在輸出自動標「非研究結論」；來源類型決定證據強度；
//        信心「高」需要強證據且沒有缺關鍵資料；證據年份晚於它要解釋的時期 → 擋；憑知識的主張在結論中保留並標示。
import { readFileSync, existsSync } from "fs";
import { arg, die, need, noFile , unwrapTpl } from "./cli_core.ts";
import { decisionLines, autoLimits, card, evidenceMix, nextSteps, table } from "./cli_style.ts";

export const BRIEF_TEMPLATE = {
  schema_version: 4,
  question: "使用者原本的問題",
  decision: "要做的決定（一句話；純解釋題也要替讀者假設一個決策）",
  decision_maker: { who: "誰會用這份簡報做決定", assumed: false, assumption_note: "若 assumed=true：寫明你替讀者假設了什麼" },
  options: [
    { id: "O1", name: "維持現狀", kind: "do_nothing", pros: "…", cons: "…", feasible: { status: "可行|條件可行|不可行", basis: "證據 id 或 from_memory", condition: "條件可行時必填：要滿足什麼" } },
    { id: "O2", name: "全面採用", kind: "act", pros: "…", cons: "…", feasible: { status: "可行|條件可行|不可行", basis: "證據 id 或 from_memory", condition: "條件可行時必填：要滿足什麼" } },
    { id: "O3", name: "小範圍試驗／混合", kind: "pilot", pros: "…", cons: "…", feasible: { status: "可行|條件可行|不可行", basis: "證據 id 或 from_memory", condition: "條件可行時必填：要滿足什麼" } },
  ],
  recommendation: {
    option: "（填 options 裡的 id）", confidence: "高|中|低（三選一，不用小數）", why: "為什麼是這個（≥20 字，要點出支持它的證據或讀者資料）",
    fallback_option: "（若現在非選不可，選哪個 id；可以和 option 相同）",
    blocking_data: [{ item: "缺哪項只有讀者手上才有的關鍵資料；沒有就留空陣列", flips_choice: true, cost: "低|中|高（查一次要花多少）", if_not_checked: "flips_choice=false 時必填：不查也照預設行動的理由（≥8 字）" }],
  },
  rules: [
    { if: "用白話寫條件", metric: "要量的指標（同一指標的規則要用同一個字串）", measure: "怎麼量", op: "<=（可用 < <= > >= ==）", value: 0.15, basis: "evidence|heuristic|assumption", source: "basis=evidence 時填證據 id，例如 E1", then_option: "O2" },
    { if: "另一個條件", metric: "同上或另一個指標", measure: "怎麼量", op: ">", value: 0.3, basis: "heuristic", then_option: "O1" },
  ],
  rules_default: { option: "O3", note: "以上規則都不成立（例如指標落在兩條規則之間）時怎麼辦" },
  first_checks: [{ what: "先查什麼", how: "怎麼查", time: "要多久", flips: "若結果是…則建議改成…" }],
  plan: {
    steps: [
      { do: "第一步（先查證時 type=check）", who: "誰", when: "何時完成", type: "check" },
      { do: "之後的行動", who: "誰", when: "何時", type: "act", no_regret: "（只有第一步是行動、但仍有會翻轉選擇的缺資料時才需要）不論查到什麼都不浪費的理由" },
    ],
    reversible: true,
    stop_loss: "什麼情況下停止並回到原狀（寫可量測的條件）",
  },
  risks: [{ risk: "最可能出錯的地方", early_warning: "怎麼提早察覺" }, { risk: "另一個風險", early_warning: "預警訊號" }],
  objections: [{ objection: "最強的反對意見", response: "你的回應", outcome: "holds|weakened|refuted" }, { objection: "另一個", response: "回應", outcome: "holds|weakened|refuted" }],
  evidence: [
    { id: "E1", supports: ["O3（這筆證據支持或針對哪些選項的 id；信心上限只算支持建議選項的證據）"], claim: "這條證據支持什麼", source: "來源名稱或網址", type: "research|official|encyclopedia|news|vendor|opinion|memory", year: 2024, scope: "適用範圍（樣本、地區、對象）", year_of_fact: "選填：證據所述事實發生的年份", explains_period_end: "選填：它被拿來解釋的時期結束年份" },
  ],
  key_claims: [{ claim: "答案依賴的關鍵事實或判斷", basis: "E1 或 from_memory" }],
  weakest_link: "這個建議最脆弱的地方",
};
const OPT_KINDS = new Set(["do_nothing", "act", "pilot", "hybrid"]);
// 資料價值規則（A49）：blocking_data 可為字串（舊格式，視為會翻轉、成本中）或 {item, flips_choice, cost, if_not_checked}
type Blk = { item: string; flips: boolean; cost: string; why: string };
const COST = new Set(["低", "中", "高"]);
function blockers(rec: any): Blk[] {
  return arr(rec?.blocking_data)
    .map((x: any) => typeof x === "string"
      ? { item: x, flips: true, cost: "中", why: "" }
      : { item: String(x?.item ?? ""), flips: x?.flips_choice !== false, cost: String(x?.cost ?? "中"), why: String(x?.if_not_checked ?? "") })
    .filter((x: Blk) => x.item.trim().length > 0);
}
/** 必須先查：會翻轉選擇、且查的成本不是「高」 */
const mustCheck = (bl: Blk[]) => bl.some((x) => x.flips && x.cost !== "高");
// ===== A51：選項差異、可行性、具體性 =====
const bigramsOf = (x: string) => { const t = String(x ?? "").replace(/[\s，。、；：「」（）()\[\]·\-—,.;:!?？！]/g, ""); const o = new Set<string>(); for (let i = 0; i + 1 < t.length; i++) o.add(t.slice(i, i + 2)); return o; };
const jacc = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
const GENERIC_BG = new Set(["整體", "體而", "而言", "綜合", "合各", "因素", "選擇", "值得", "得考", "考慮", "優先", "合適", "認為", "比較", "這是", "可以", "需要", "之後", "我們", "你的", "一個", "沒有", "可能", "如果", "所以", "但是", "因為", "以及", "或是", "還是", "是否"]);
const NUMRE = /[$＄]|S\$|US\$|[0-9]{2,}|[0-9]+\s*[%％]|萬|億/;
/** 憑記憶、含數字的主張：價格、利率、規則、日期之類的易變事實，最容易過期 */
export const volatileClaims = (b: any) => arr(b?.key_claims).filter((k: any) => k?.basis === "from_memory" && NUMRE.test(String(k?.claim ?? "")));
const FEAS = new Set(["可行", "條件可行", "不可行"]);
const MEASURABLE = /\d|[<>≥≤＞＜%％]|超過|低於|高於|連續|至少|每週|每月|每季/;
export const SCHEMAS = { brief: 4, answer: 3, board: 3, intake: 1 } as const;
/** 檔案版本：沒有 → 警告（舊檔，請 --migrate）；比程式新 → 擋；比目前舊 → 警告 */
export function checkSchema(b: any, kind: keyof typeof SCHEMAS, g: (s: string) => void, w: (s: string) => void) {
  const v = b?.schema_version, cur = SCHEMAS[kind];
  if (v === undefined) w(`檔案沒有 schema_version（舊版格式）：用 --migrate --file 升級到版本 ${cur}，並補它列出的欄位`);
  else if (!Number.isInteger(v)) g("schema_version 必須是整數");
  else if (v > cur) g(`檔案的 schema_version ${v} 比這個程式支援的 ${cur} 新：請更新程式（--version 可看目前版本）`);
  else if (v < cur) w(`檔案的 schema_version ${v} 低於目前的 ${cur}：用 --migrate 升級`);
}
const CONF = new Set(["高", "中", "低"]);
const BASIS = new Set(["evidence", "heuristic", "assumption"]);
const OPS = new Set(["<", "<=", ">", ">=", "=="]);
export const ETYPE: Record<string, string> = { research: "強", official: "強", encyclopedia: "中", news: "中", vendor: "弱", opinion: "弱", memory: "弱" };
export const len = (x: any) => (typeof x === "string" ? x.trim().length : 0);
export const arr = (x: any): any[] => (Array.isArray(x) ? x : []);

export function checkEvidence(ev: any[], g: (s: string) => void): Map<string, any> {
  const evById = new Map<string, any>();
  ev.forEach((e, i) => {
    const tag = `evidence[${i}]`;
    if (len(e?.id) < 2) g(`${tag}: id 缺（例如 E1）`);
    else if (evById.has(e.id)) g(`${tag}: id ${e.id} 重複`);
    else evById.set(e.id, e);
    if (len(e?.claim) < 6) g(`${tag}: claim 缺`);
    if (len(e?.source) < 3) g(`${tag}: source 缺`);
    if (!(e?.type in ETYPE)) g(`${tag}: type 必須是 ${Object.keys(ETYPE).join("|")}`);
    if (!Number.isInteger(e?.year) || e.year < 1900 || e.year > 2100) g(`${tag}: year 必須是 4 位數年份（證據的發表年）`);
    if (len(e?.scope) < 4) g(`${tag}: scope 缺（適用範圍：樣本、地區、對象）`);
    if (Number.isInteger(e?.year_of_fact) && Number.isInteger(e?.explains_period_end) && e.year_of_fact > e.explains_period_end)
      g(`${tag}: 年代對不上——證據所述事實發生在 ${e.year_of_fact}，晚於它要解釋的時期（至 ${e.explains_period_end}），不能當作原因的證據`);
  });
  return evById;
}
export const BRIEF_MAX_CHARS = Number(process.env.LITE_BRIEF_MAX ?? 4200);
export const cap = (gaps: string[], v: any, n: number, tag: string) => {
  if (typeof v === "string" && v.trim().length > n) gaps.push(`${tag} 太長（${v.trim().length} > ${n} 字）：簡報要讓人一眼看完，請精簡`);
};

// ---- A56：規則＋讀者資料 → 會選什麼（內部一致性與敏感度） ----
type Known = Map<string, { v: number; src: "answered" | "assumed" }>;
const OPFN: Record<string, (a: number, b: number) => boolean> = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b, "==": (a, b) => a === b };
export function knownInputs(b: any): Known {
  const m: Known = new Map();
  for (const x of arr(b?.intake?.assumed)) if (typeof x?.metric === "string" && typeof x?.value === "number") m.set(x.metric, { v: x.value, src: "assumed" });
  for (const x of arr(b?.intake?.answered)) if (typeof x?.metric === "string" && typeof x?.value === "number") m.set(x.metric, { v: x.value, src: "answered" });
  return m;
}
/** 由上而下代入規則：遇到成立的已知規則 → 確定選它；遇到未知指標 → 先記為可能。回傳 definite（前面沒有未知規則時才確定）與 possible */
export function evalRules(b: any, known: Known) {
  // 非「單一指標＋數字門檻」的規則（例如 == 否、複合條件）無法代入：視為未知，不能被跳過
  const rules = arr(b?.rules).filter((r: any) => r && r.then_option);
  const possible = new Set<string>(); const trace: string[] = []; let definite: string | null = null; let unknownBefore = false; let evaluated = 0;
  for (const r of rules) {
    const ok = typeof r.metric === "string" && OPFN[r.op] && typeof r.value === "number";
    const k = ok ? known.get(r.metric) : undefined;
    if (!k) { unknownBefore = true; possible.add(r.then_option); trace.push(`規則「${String(r.metric).slice(0, 20)}」${ok ? "沒有已知數值" : "不是數字門檻"}（未知）`); continue; }
    evaluated++;
    if (OPFN[r.op](k.v, r.value)) { possible.add(r.then_option); trace.push(`「${r.metric}」${k.v} ${r.op} ${r.value} 成立 → ${r.then_option}`); if (!unknownBefore) { definite = r.then_option; break; } }
  }
  if (definite === null && !unknownBefore) { const d = b?.rules_default?.option; if (d) { definite = d; possible.add(d); trace.push(`沒有規則成立 → 預設 ${d}`); } }
  if (unknownBefore && definite === null && b?.rules_default?.option) possible.add(b.rules_default.option);
  const evaluatedAll = rules.filter((r: any) => typeof r.metric === "string" && OPFN[r.op] && typeof r.value === "number" && known.has(r.metric)).length;
  return { definite, possible, trace, evaluated: evaluatedAll, total: rules.length };
}

/** 敏感度：每個已知指標，在它的每個門檻兩側取值，其餘指標維持目前數值，看規則會選什麼 */
export function sensitivity(b: any) {
  const kn = knownInputs(b); const opts = new Map<string, string>(arr(b.options).map((o: any) => [o.id, o.name]));
  const nm = (x: string | null) => (x ? opts.get(x) ?? x : "不確定");
  const base = evalRules(b, kn); const rows: any[] = [];
  for (const [metric, cur] of kn) {
    const th = [...new Set(arr(b.rules).filter((r: any) => r?.metric === metric && typeof r.value === "number").map((r: any) => r.value))].sort((a: any, c: any) => a - c) as number[];
    if (!th.length) continue;
    const eps = Math.max(1e-6, Math.abs(th[0]) * 1e-6);
    // 比例（0～1）與非負指標不能測到不可能的值：下側取一半、上側比例取到 1 的中點
    const nonNeg = th[0] >= 0 && cur.v >= 0; const unit = nonNeg && th[th.length - 1] <= 1 && cur.v <= 1;
    const lo = nonNeg ? th[0] / 2 : th[0] - Math.max(1, Math.abs(th[0]) * 0.2);
    const up = (t: number) => (unit ? (t + 1) / 2 : t + Math.max(1, Math.abs(t) * 0.2));
    const pts = [lo, ...th.flatMap((t, i) => [t, i + 1 < th.length ? (t + th[i + 1]) / 2 : up(t)])];
    const tests = pts.map((v) => { const k2 = new Map(kn); k2.set(metric, { v, src: cur.src }); const r = evalRules(b, k2); return { value: Number(v.toFixed(4)), picks: r.definite ? nm(r.definite) : `不確定（可能：${[...r.possible].map(nm).join("／")}）`, same: r.definite === base.definite }; });
    rows.push({ metric, current: cur.v, source: cur.src, flips: tests.some((t) => !t.same), tests });
  }
  // 決策表：每個指標在各門檻區間各取一個代表值，全部組合代入（≤200 組），看每個選項在什麼組合下會被選到
  const regs = [...kn.keys()].map((m) => {
    const th = [...new Set(arr(b.rules).filter((r: any) => r?.metric === m && typeof r.value === "number").map((r: any) => r.value))].sort((a: any, c: any) => a - c) as number[];
    if (!th.length) return null;
    const step = Math.max(1, Math.abs(th[0]) * 0.2);
    const reps: { v: number; label: string }[] = [{ v: th[0] - step, label: `<${th[0]}` }];
    th.forEach((t, i) => { reps.push(i + 1 < th.length ? { v: (t + th[i + 1]) / 2, label: `${t}～${th[i + 1]}` } : { v: t + Math.max(1, Math.abs(t) * 0.2), label: `>${t}` }); });
    return { m, reps };
  }).filter(Boolean) as { m: string; reps: { v: number; label: string }[] }[];
  const table: { when: string; picks: string; opt: string | null; poss: string[] }[] = [];
  let total = regs.reduce((n, r) => n * r.reps.length, 1);
  if (regs.length && total <= 200) {
    const walk = (i: number, k2: Known, lab: string[]) => {
      if (i === regs.length) { const r = evalRules(b, k2); table.push({ when: lab.join("，"), picks: r.definite ? nm(r.definite) : `不確定（可能：${[...r.possible].map(nm).join("／")}）`, opt: r.definite, poss: [...r.possible] }); return; }
      for (const rp of regs[i].reps) { const k3 = new Map(k2); k3.set(regs[i].m, { v: rp.v, src: "assumed" }); walk(i + 1, k3, [...lab, `${regs[i].m}${rp.label}`]); }
    };
    walk(0, new Map(kn), []);
  }
  const reach = new Map<string, number>(); for (const t of table) for (const o of t.poss) reach.set(o, (reach.get(o) ?? 0) + 1);
  const unreachable = table.length ? arr(b.options).map((o: any) => o.id).filter((id: string) => !reach.has(id) && id !== b.rules_default?.option).map(nm) : [];
  return { current_pick: base.definite ? nm(base.definite) : `不確定（可能：${[...base.possible].map(nm).join("／")}）`, evaluated_rules: `${base.evaluated}/${base.total}`, rows, sensitive: rows.filter((r) => r.flips).map((r) => r.metric), trace: base.trace, decision_table: table, combos: table.length, never_chosen_by_rules: unreachable };
}
export function cmdBriefSensitivity() {
  const b = readB();
  if (!knownInputs(b).size) die("E132", "簡報沒有可代入規則的讀者資料：先問再答的題目要填 metric 與 default_value，再用 --intake-apply 寫進簡報（見 --intake-template 的說明）");
  const s = sensitivity(b);
  const L = ["| 指標 | 目前值（來源） | 測試值 | 規則會選 | 會改變結果 |", "|---|---|---|---|---|"];
  for (const r of s.rows) for (const t of r.tests) L.push(`| ${r.metric} | ${r.current}（${r.source === "answered" ? "已回答" : "假設"}） | ${t.value} | ${t.picks} | ${t.same ? "否" : "**是**"} |`);
  const D = ["| 各指標落在 | 規則會選 |", "|---|---|", ...s.decision_table.map((t: any) => `| ${t.when} | ${t.picks} |`)];
  console.log(JSON.stringify({ ok: true, ...s, table_md: L.join("\n"), decision_table_md: D.join("\n"), note: "只評得出單一指標、數字門檻的規則；複合條件無法代入。這只是簡報內部的一致性與敏感度，不是決策正確性的驗證" }, null, 1));
}

export function checkBrief(b: any) {
  const gaps: string[] = [];
  const warnings: string[] = [];
  const g = (s: string) => gaps.push(s);
  checkSchema(b, "brief", g, (x) => warnings.push(x));
  if (len(b.question) < 4) g("question 缺");
  if (len(b.decision) < 6) g("decision 缺（要做的決定，一句話）");
  const dm = b.decision_maker;
  if (!dm || len(dm.who) < 2) g("decision_maker.who 缺（誰會用這份簡報）");
  else if (typeof dm.assumed !== "boolean") g("decision_maker.assumed 必須是 true/false（是否由你替讀者假設）");
  else if (dm.assumed && len(dm.assumption_note) < 8) g("decision_maker.assumed=true 時要寫 assumption_note（你替讀者假設了什麼）");
  const explainOnly = false; // A60：explain_only 已移除（不能略過規則與方向）
  if (b.explain_only !== undefined) g("explain_only 已移除：每份簡報都要有規則與方向，純解釋題也要替讀者假設一個決策");

  // 證據
  const ev = arr(b.evidence);
  const evById = checkEvidence(ev, g);
  const strong = ev.filter((e) => ETYPE[e?.type] === "強").length;

  // 選項
  const opts = arr(b.options);
  const ids = new Set<string>();
  if (opts.length < 3) g(`options ${opts.length} < 3（至少：維持現狀、一個明確行動、一個折衷或試驗）`);
  opts.forEach((o, i) => {
    if (len(o?.id) < 2) g(`options[${i}]: id 缺`);
    else if (ids.has(o.id)) g(`options[${i}]: id ${o.id} 重複`);
    else ids.add(o.id);
    if (len(o?.name) < 2) g(`options[${i}]: name 缺`);
    if (!OPT_KINDS.has(o?.kind)) g(`options[${i}]: kind 必須是 do_nothing|act|pilot|hybrid`);
    if (len(o?.pros) < 4 || len(o?.cons) < 4) g(`options[${i}]: pros/cons 缺（每個選項都要寫優缺點）`);
    const f = o?.feasible;
    if (!f || !FEAS.has(f.status)) g(`options[${i}].feasible.status 必須是 可行|條件可行|不可行（這個選項對讀者現在真的做得到嗎？）`);
    else {
      if (len(f.basis) < 2) g(`options[${i}].feasible.basis 缺（證據 id 或 from_memory）`);
      else if (f.basis !== "from_memory" && !evById.has(f.basis)) g(`options[${i}].feasible.basis 必須是 from_memory 或 evidence 的 id（找不到 ${f.basis}）`);
      if (f.status === "條件可行" && len(f.condition) < 6) g(`options[${i}].feasible.condition 缺（條件可行要寫要滿足什麼）`);
    }
  });
  // 選項要真的不同（A51：避免同一個選項換名字或複製貼上優缺點）
  for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
    const A = opts[i], B2 = opts[j];
    const sn = jacc(bigramsOf(A?.name), bigramsOf(B2?.name)), sa = jacc(bigramsOf(`${A?.name}${A?.pros}${A?.cons}`), bigramsOf(`${B2?.name}${B2?.pros}${B2?.cons}`));
    if (sn >= 0.6 || sa >= 0.5) g(`options ${A?.id} 與 ${B2?.id} 太像（相似度 ${Math.max(sn, sa).toFixed(2)}）：選項要在標的、時機、規模或方法上真的不同，不要把同一個選項換個說法`);
    else if (len(A?.pros) > 3 && A.pros.trim() === String(B2?.pros).trim()) g(`options ${A?.id} 與 ${B2?.id} 的優點文字完全相同：每個選項的優缺點要各自具體`);
    else if (len(A?.cons) > 3 && A.cons.trim() === String(B2?.cons).trim()) g(`options ${A?.id} 與 ${B2?.id} 的缺點文字完全相同：每個選項的優缺點要各自具體`);
  }
  if (opts.length && !opts.some((o) => o?.kind === "do_nothing")) g("options 缺『維持現狀／不做』（kind=do_nothing）：沒有對照組就看不出行動的增量");

  // 證據要說明它支持／針對哪些選項（A52）
  ev.forEach((e: any, i: number) => {
    const sp = arr(e?.supports);
    if (!Array.isArray(e?.supports) || sp.length < 1) g(`evidence[${i}].supports 缺（這筆證據支持或針對哪些選項？寫選項 id 的陣列；信心上限只算支持建議選項的證據）`);
    else for (const x of sp) if (!ids.has(x)) g(`evidence[${i}].supports 含不存在的選項 id：${x}`);
  });

  // 建議
  const rec = b.recommendation;
  if (!rec || !ids.has(rec.option)) g("recommendation.option 必須是 options 裡的 id");
  if (!rec || !CONF.has(rec.confidence)) g("recommendation.confidence 必須是 高|中|低（不要用小數：沒有依據的精確度是假的）");
  if (!rec || len(rec.why) < 20) g("recommendation.why 太短（≥20 字：為什麼是這個、不選其他的理由）");
  if (rec && ids.has(rec.option)) {
    const ro = opts.find((o) => o?.id === rec.option);
    if (ro?.feasible?.status === "不可行") g(`建議的選項 ${rec.option} 被標為『不可行』：不能建議讀者現在做不到的事（要嘛改選項，要嘛改可行性並寫條件）`);
    else if (ro?.feasible?.basis === "from_memory") warnings.push(`建議選項的可行性（${rec.option}）憑記憶、未查證：規則、資格或價格類事實請先查證`);
  }
  if (rec && ids.has(rec.fallback_option)) {
    const fo = opts.find((o) => o?.id === rec.fallback_option);
    if (fo?.feasible?.status === "不可行") g(`fallback_option ${rec.fallback_option} 被標為『不可行』`);
  }
  if (rec && len(rec.why) >= 20) {
    const ctx = [b.decision, ...ev.map((e: any) => e?.claim), ...arr(b.intake?.answered).map((x: any) => `${x?.ask}${x?.answer}`), ...arr(b.intake?.assumed).map((x: any) => x?.assumption)].join(" ");
    const cg = bigramsOf(ctx); let shared = 0; for (const x of bigramsOf(rec.why)) if (cg.has(x) && !GENERIC_BG.has(x)) shared++;
    if (shared < 3 && !/E\d/.test(String(rec.why))) g("recommendation.why 太空泛：要引用證據（E1…）、讀者的回答或決定中的具體事實，不要只寫『綜合各種因素』");
  }
  const bl = blockers(rec);
  const blocking = bl.map((x) => x.item);
  if (rec && !Array.isArray(rec.blocking_data)) g("recommendation.blocking_data 必須是陣列（沒有缺關鍵資料就留空陣列 []）");
  arr(rec?.blocking_data).forEach((x: any, i: number) => {
    if (typeof x === "string") return;
    if (typeof x?.flips_choice !== "boolean") g(`blocking_data[${i}].flips_choice 必須是 true/false（查到後會不會翻轉選擇）`);
    if (!COST.has(String(x?.cost))) g(`blocking_data[${i}].cost 必須是 低|中|高（查一次的成本）`);
    if (x?.flips_choice === false && len(x?.if_not_checked) < 8) g(`blocking_data[${i}]: flips_choice=false 必須寫 if_not_checked（不查也照預設行動的理由，≥8 字）`);
  });
  if (rec && !ids.has(rec.fallback_option)) g("recommendation.fallback_option 必須是 options 裡的 id（若現在非選不可，選哪個）");
  if (rec && rec.fallback_option && ids.has(rec.fallback_option) && mustCheck(bl) === false && rec.fallback_option !== rec.option)
    g("沒有『必須先查』的缺資料項，fallback_option 應與 option 相同（若有差異，代表其實有項目會翻轉選擇——請標 flips_choice=true）");
  const evFor = rec ? ev.filter((e: any) => arr(e?.supports).includes(rec.option)) : [];
  const strongFor = evFor.filter((e: any) => ETYPE[e?.type] === "強");
  const srcOf = (l: any[]) => new Set(l.map((e: any) => String(e?.source ?? "").trim()).filter((x: string) => x));
  if (rec?.confidence === "高") {
    if (srcOf(strongFor).size < 2) g(`信心『高』需要至少 2 筆來源不同、且支持建議選項 ${rec.option} 的強證據（research 或 official）；現在只有 ${srcOf(strongFor).size} 筆`);
    if (bl.some((x) => x.flips)) g("信心『高』但仍缺會翻轉選擇的關鍵資料：信心要降為中／低");
    if (volatileClaims(b).length) g(`信心『高』但有 ${volatileClaims(b).length} 項憑記憶、含數字的主張（價格、利率、規則等易變事實）：先查證，或把信心降為中／低`);
  }
  if (rec && ev.length === 0 && rec.confidence !== "低") g("沒有任何證據時信心只能是『低』");
  else if (rec && ev.length > 0 && evFor.length === 0 && rec.confidence !== "低")
    g(`信心『${rec.confidence}』需要至少一筆支持建議選項 ${rec.option} 的證據（evidence.supports 要包含它）；現在的證據都不是針對它——信心要降為『低』，或補查支持它的證據`);
  if (rec?.confidence === "中" && evFor.length > 0 && strongFor.length < 1 && srcOf(evFor).size < 2)
    g("信心『中』需要至少 1 筆支持建議選項的強證據，或 2 個不同來源；現在只有單一來源的弱證據——信心要降為『低』");

  // 先問再答（A50）：intake 可選；有就檢查格式
  if (b.intake !== undefined) {
    const it = b.intake;
    if (!it || typeof it !== "object" || Array.isArray(it)) g("intake 必須是物件 {answered:[{ask,answer}], assumed:[{ask,assumption}]}");
    else {
      arr(it.answered).forEach((x: any, i: number) => { if (len(x?.ask) < 4 || len(x?.answer) < 1) g(`intake.answered[${i}]: ask／answer 缺`); });
      arr(it.assumed).forEach((x: any, i: number) => { if (len(x?.ask) < 4 || len(x?.assumption) < 2) g(`intake.assumed[${i}]: ask／assumption 缺（假設要寫明）`); });
      if (arr(it.answered).length + arr(it.assumed).length < 1) g("intake 是空的（沒有已回答也沒有假設）：要嘛不放 intake，要嘛列出");
    }
  } else if (rec && bl.some((x) => x.flips && x.cost !== "高") && arr(b.first_checks).length) {
    warnings.push("缺的資料多半只有讀者知道、查起來又不貴：建議先用 --intake-template 問讀者 2–4 件事，再產出簡報（讀者不回答就用預設假設）");
  }
  // A56：規則＋讀者資料 → 確定會選到的選項，若既不是建議也不是備用選項，簡報自己的規則和建議互相矛盾
  {
    const kn = knownInputs(b);
    if (kn.size) {
      const ev = evalRules(b, kn);
      const mets = new Set(arr(b.rules).map((r: any) => r?.metric));
      for (const m of kn.keys()) if (!mets.has(m)) warnings.push(`intake 的 metric「${m}」對不上任何規則的 metric 字串（要完全一致才會被代入）`);
      const fb = rec?.fallback_option ?? rec?.option;
      if (ev.definite && ev.definite !== rec?.option && ev.definite !== fb)
        g(`規則與讀者資料矛盾：代入已知數值後，由上而下第一條成立的規則選 ${ev.definite}，但建議是 ${rec?.option}、備用是 ${fb}（${ev.trace.filter((x) => /→/.test(x))[0] ?? ""}）。改建議、改規則，或說明為什麼不照規則`);
    }
  }
  // 判斷規則
  const rules = arr(b.rules);
  // 孤兒選項（A51）：沒有任何規則會選到、也不是建議／預設／fallback 的選項，可能只是湊數
  {
    const reach = new Set<string>([rec?.option, rec?.fallback_option, b.rules_default?.option, ...rules.map((r: any) => r?.then_option)].filter(Boolean));
    for (const o of opts) if (o?.id && !reach.has(o.id) && !(len(o?.dominated_by) >= 10))
      warnings.push(`選項 ${o.id}「${o.name}」沒有任何規則會選到、也不是建議或預設：可能只是湊數；要嘛加一條會選它的規則，要嘛刪掉，或用 dominated_by 寫明為什麼它被別的選項支配（≥10 字）`);
  }
  const ivs: { metric: string; lo: number; loI: boolean; hi: number; hiI: boolean; opt: string; i: number }[] = [];
  const catv: { metric: string; v: string; opt: string; i: number }[] = [];
  if (!explainOnly) {
    if (rules.length < 2) g(`rules ${rules.length} < 2（至少 2 條：若 X 量到什麼，就選哪個選項）`);
    const thenSet = new Set<string>();
    rules.forEach((r, i) => {
      const tag = `rules[${i}]`;
      if (len(r?.if) < 4) g(`${tag}: if 缺（用白話寫條件）`);
      if (len(r?.metric) < 2) g(`${tag}: metric 缺（要量的指標；同一個指標的規則要用同一個字串）`);
      if (len(r?.measure) < 4) g(`${tag}: measure 缺（怎麼量）`);
      if (!OPS.has(r?.op)) g(`${tag}: op 必須是 < <= > >= ==`);
      const isNum = typeof r?.value === "number" && Number.isFinite(r.value);
      if (!isNum && !(typeof r?.value === "string" && len(r.value) > 0)) g(`${tag}: value 必須是數字或字串（門檻值）`);
      if (!isNum && r?.op !== "==" && OPS.has(r?.op)) g(`${tag}: value 不是數字時 op 只能用 ==`);
      if (!BASIS.has(r?.basis)) g(`${tag}: basis 必須是 evidence|heuristic|assumption（門檻的依據；沒有依據就標 heuristic，不要假裝是研究結論）`);
      else if (r.basis === "evidence" && !evById.has(r?.source)) g(`${tag}: basis=evidence 但 source 沒對上 evidence 的 id`);
      if (!ids.has(r?.then_option)) g(`${tag}: then_option 必須是 options 裡的 id`);
      else thenSet.add(r.then_option);
      if (OPS.has(r?.op) && len(r?.metric) >= 2 && ids.has(r?.then_option)) {
        if (isNum) {
          const v = r.value as number;
          const iv = { metric: r.metric, lo: -Infinity, loI: false, hi: Infinity, hiI: false, opt: r.then_option, i };
          if (r.op === "<") iv.hi = v; else if (r.op === "<=") { iv.hi = v; iv.hiI = true; }
          else if (r.op === ">") iv.lo = v; else if (r.op === ">=") { iv.lo = v; iv.loI = true; }
          else { iv.lo = v; iv.hi = v; iv.loI = true; iv.hiI = true; }
          ivs.push(iv);
        } else catv.push({ metric: r.metric, v: String(r.value), opt: r.then_option, i });
      }
    });
    if (rules.length >= 2 && thenSet.size < 2) g("rules 全都導向同一個選項——這不是判斷規則（要有至少一條會改變建議的條件）");
    // 同一指標的規則不能互相矛盾（同一個值落在兩條規則、卻導向不同選項）
    const overlap = (x: any, y: any) => {
      const lo = Math.max(x.lo, y.lo), hi = Math.min(x.hi, y.hi);
      if (lo < hi) return true;
      if (lo > hi) return false;
      const loIn = (x.lo === lo ? x.loI : true) && (y.lo === lo ? y.loI : true);
      const hiIn = (x.hi === hi ? x.hiI : true) && (y.hi === hi ? y.hiI : true);
      return loIn && hiIn;
    };
    for (let i = 0; i < ivs.length; i++)
      for (let j = i + 1; j < ivs.length; j++)
        if (ivs[i].metric === ivs[j].metric && ivs[i].opt !== ivs[j].opt && overlap(ivs[i], ivs[j]))
          g(`rules[${ivs[i].i}] 與 rules[${ivs[j].i}]：同一指標「${ivs[i].metric}」有值同時符合兩條規則卻導向不同選項（規則互相矛盾）`);
    for (let i = 0; i < catv.length; i++)
      for (let j = i + 1; j < catv.length; j++)
        if (catv[i].metric === catv[j].metric && catv[i].v === catv[j].v && catv[i].opt !== catv[j].opt)
          g(`rules[${catv[i].i}] 與 rules[${catv[j].i}]：同一指標「${catv[i].metric}」同一個值導向不同選項（規則互相矛盾）`);
    const dflt = b.rules_default;
    if (!dflt || !ids.has(dflt.option)) g("rules_default.option 必須是 options 裡的 id（所有規則都不成立時選哪個）");
    if (!dflt || len(dflt.note) < 6) g("rules_default.note 缺（規則都不成立或落在空檔時怎麼辦）");
  }

  // 先查
  const checks = arr(b.first_checks);
  if (checks.length < 1) g("first_checks 缺（先查什麼、怎麼查、多久、結果如何翻轉建議）");
  checks.forEach((c, i) => {
    if (len(c?.what) < 4 || len(c?.how) < 4) g(`first_checks[${i}]: what/how 缺`);
    if (len(c?.time) < 2) g(`first_checks[${i}]: time 缺（要多久）`);
    if (len(c?.flips) < 8) g(`first_checks[${i}]: flips 缺（若結果是…則建議改成…）`);
  });

  // 執行
  const plan = b.plan;
  const steps = arr(plan?.steps);
  if (steps.length < 2) g("plan.steps < 2（至少：一個先查證／準備的步驟、一個行動步驟）");
  steps.forEach((s, i) => {
    if (len(s?.do) < 4 || len(s?.who) < 1 || len(s?.when) < 1) g(`plan.steps[${i}]: do/who/when 缺`);
    if (s?.type !== "check" && s?.type !== "act") g(`plan.steps[${i}]: type 必須是 check|act`);
  });
  if (steps.length && rec && mustCheck(bl) && steps[0]?.type !== "check" && len(steps[0]?.no_regret) < 10)
    g("有『會翻轉選擇、且查的成本不高』的缺資料項：第一步要是 type=check；若第一步是行動，必須寫 no_regret（為什麼不論查到什麼，這一步都不浪費，≥10 字）");
  if (steps.length && rec && !mustCheck(bl) && steps[0]?.type === "check" && bl.length === 0 && rec.confidence !== "高")
    warnings.push("沒有缺會翻轉選擇的資料，第一步仍是先查——確認是不是真的需要，還是只是慣性");
  if (typeof plan?.reversible !== "boolean") g("plan.reversible 必須是 true/false（這個決定能不能回頭）");
  if (len(plan?.stop_loss) < 10) g("plan.stop_loss 缺（什麼可量測的情況下停止並回到原狀）");

  // 風險
  const risks = arr(b.risks);
  if (risks.length < 2) g(`risks ${risks.length} < 2`);
  risks.forEach((r, i) => {
    if (len(r?.risk) < 6) g(`risks[${i}]: risk 缺`);
    if (len(r?.early_warning) < 6) g(`risks[${i}]: early_warning 缺（怎麼提早察覺）`);
    else if (!MEASURABLE.test(String(r.early_warning))) g(`risks[${i}].early_warning 要可量測（要有數字或比較，例如「連續兩個月低於 85%」，不要寫「持續關注」）`);
  });

  // 反對意見
  const ob = arr(b.objections);
  if (ob.length < 2) g(`objections ${ob.length} < 2（寫最強的反對意見與你的回應）`);
  ob.forEach((o, i) => {
    if (len(o?.objection) < 12) g(`objections[${i}]: objection 缺或太短`);
    if (len(o?.response) < 12) g(`objections[${i}]: response 缺或太短`);
    if (!["holds", "weakened", "refuted"].includes(o?.outcome)) g(`objections[${i}]: outcome 必須是 holds|weakened|refuted`);
  });
  if (ob.length >= 2 && ob.every((o) => o?.outcome === "weakened")) warnings.push("所有反對意見都標為『部分成立、已下調』：自己反駁自己通常太客氣，建議請第二個獨立來源或另一輪提示重新反駁");

  // 關鍵主張
  const kc = arr(b.key_claims);
  if (kc.length < 3) g(`key_claims ${kc.length} < 3（答案依賴的關鍵事實或判斷，標明來自證據 id 或 from_memory）`);
  kc.forEach((k, i) => {
    if (len(k?.claim) < 6) g(`key_claims[${i}]: claim 缺`);
    if (k?.basis !== "from_memory" && !evById.has(k?.basis)) g(`key_claims[${i}]: basis 必須是 from_memory 或 evidence 的 id`);
  });
  if (len(b.weakest_link) < 10) g("weakest_link 缺");

  // 警示
  { const vc = volatileClaims(b); if (vc.length && rec?.confidence !== "高") warnings.push(`有 ${vc.length} 項憑記憶、含數字的主張（價格、利率、規則等易變事實可能已過期）：能查就查，或移到 blocking_data／first_checks`); }
  if (ev.length && strong === 0) warnings.push("沒有任何強證據（research/official）：所有證據都是百科、新聞、廠商、意見或憑記憶");
  const heur = rules.filter((r) => r?.basis !== "evidence").length;
  if (rules.length && heur === rules.length) warnings.push("所有門檻都是起始門檻／假設：輸出會標明，讀者要用自己的資料調整");
  const mem = kc.filter((k) => k?.basis === "from_memory").length;
  if (kc.length && mem === kc.length) warnings.push("所有關鍵主張都憑記憶：沒有任何一條查過");
  // 欄位長度上限
  cap(gaps, b.decision, 60, "decision"); cap(gaps, b.decision_maker?.assumption_note, 80, "decision_maker.assumption_note");
  cap(gaps, rec?.why, 240, "recommendation.why"); bl.forEach((x, i) => { cap(gaps, x.item, 50, `blocking_data[${i}].item`); cap(gaps, x.why, 80, `blocking_data[${i}].if_not_checked`); });
  opts.forEach((o, i) => { cap(gaps, o?.name, 30, `options[${i}].name`); cap(gaps, o?.pros, 60, `options[${i}].pros`); cap(gaps, o?.cons, 60, `options[${i}].cons`); });
  rules.forEach((r, i) => { cap(gaps, r?.if, 70, `rules[${i}].if`); cap(gaps, r?.metric, 40, `rules[${i}].metric`); cap(gaps, r?.measure, 70, `rules[${i}].measure`); });
  cap(gaps, b.rules_default?.note, 80, "rules_default.note");
  checks.forEach((c, i) => { cap(gaps, c?.what, 50, `first_checks[${i}].what`); cap(gaps, c?.how, 70, `first_checks[${i}].how`); cap(gaps, c?.time, 20, `first_checks[${i}].time`); cap(gaps, c?.flips, 90, `first_checks[${i}].flips`); });
  steps.forEach((x, i) => { cap(gaps, x?.do, 80, `plan.steps[${i}].do`); cap(gaps, x?.who, 20, `plan.steps[${i}].who`); cap(gaps, x?.when, 20, `plan.steps[${i}].when`); });
  cap(gaps, plan?.stop_loss, 140, "plan.stop_loss");
  risks.forEach((r, i) => { cap(gaps, r?.risk, 70, `risks[${i}].risk`); cap(gaps, r?.early_warning, 70, `risks[${i}].early_warning`); });
  ob.forEach((o, i) => { cap(gaps, o?.objection, 120, `objections[${i}].objection`); cap(gaps, o?.response, 120, `objections[${i}].response`); });
  ev.forEach((e, i) => { cap(gaps, e?.claim, 120, `evidence[${i}].claim`); cap(gaps, e?.scope, 70, `evidence[${i}].scope`); cap(gaps, e?.source, 80, `evidence[${i}].source`); });
  kc.forEach((k, i) => cap(gaps, k?.claim, 70, `key_claims[${i}].claim`));
  cap(gaps, b.weakest_link, 120, "weakest_link");
  warnings.push(...ruleGaps(b));
  let renderChars = 0;
  if (gaps.length === 0) {
    const txt = renderBrief(b); renderChars = txt.length;
    if (renderChars > BRIEF_MAX_CHARS) {
      // A54：冷啟動時只知道超過、不知道刪哪裡，來回 5 輪；改成列出最長的三段與要刪的字數
      const secs = txt.split(/\n(?=## )/).map((x) => ({ n: x.split("\n")[0].replace(/^##\s*/, "").slice(0, 16), c: x.length })).filter((x) => !/結論卡|資料限制|下一步/.test(x.n)).sort((a, c) => c.c - a.c).slice(0, 3);
      gaps.push(`簡報輸出共 ${renderChars} 字，超過上限 ${BRIEF_MAX_CHARS}（要刪約 ${renderChars - BRIEF_MAX_CHARS + 20} 字）：最長的段落是 ${secs.map((x) => `「${x.n}」${x.c} 字`).join("、")}；刪掉次要的證據、風險與細節，只留會改變決定的內容`);
    }
  }
  return { ok: gaps.length === 0, gaps, warnings, stats: { render_chars: renderChars, options: opts.length, rules: rules.length, evidence: ev.length, strong_evidence: strong, key_claims_from_memory: mem, key_claims: kc.length, objections_accepted: ob.filter((o) => o?.outcome !== "holds").length } };
}

/** 同一指標的數值規則之間沒有覆蓋的區間（會落到預設選項）。 */
export function ruleGaps(b: any): string[] {
  const out: string[] = [];
  const ivs: { metric: string; lo: number; loI: boolean; hi: number; hiI: boolean; opt: string }[] = [];
  for (const r of arr(b.rules)) {
    if (typeof r?.value !== "number" || !Number.isFinite(r.value) || !OPS.has(r?.op) || len(r?.metric) < 2) continue;
    const v = r.value as number;
    const iv = { metric: r.metric, lo: -Infinity, loI: false, hi: Infinity, hiI: false, opt: r.then_option };
    if (r.op === "<") iv.hi = v; else if (r.op === "<=") { iv.hi = v; iv.hiI = true; }
    else if (r.op === ">") iv.lo = v; else if (r.op === ">=") { iv.lo = v; iv.loI = true; }
    else { iv.lo = v; iv.hi = v; iv.loI = true; iv.hiI = true; }
    ivs.push(iv);
  }
  // 不同指標的規則可能同時成立、卻導向不同選項：由上而下第一條優先，順序要讀者看得見
  const rr = arr(b.rules).filter((r: any) => r && r.metric && r.then_option);
  const seenPair = new Set<string>(); const pairs: string[] = [];
  for (let i = 0; i < rr.length; i++)
    for (let j = i + 1; j < rr.length; j++) {
      if (rr[i].metric === rr[j].metric || rr[i].then_option === rr[j].then_option) continue;
      const k = rr[i].then_option + ">" + rr[j].then_option;
      if (seenPair.has(k)) continue;
      seenPair.add(k);
      pairs.push(`第${i + 1}條(→${rr[i].then_option})先於第${j + 1}條(→${rr[j].then_option})`);
    }
  if (pairs.length) out.push(`規則順序：不同指標的規則可能同時成立，由上而下第一條優先——${pairs.join("；")}。請確認否決條件（例如現店虧損→維持現狀）排在最前`);
  for (const m of new Set(ivs.map((x) => x.metric))) {
    const xs = ivs.filter((x) => x.metric === m).sort((a, c) => a.lo - c.lo);
    if (new Set(xs.map((x) => x.opt)).size < 2) continue;
    let reach = -Infinity;
    for (const x of xs) {
      if (Number.isFinite(reach) && x.lo > reach) out.push(`規則空檔：指標「${m}」在 ${reach} 到 ${x.lo} 之間沒有規則，會落到預設選項`);
      if (x.hi > reach) reach = x.hi;
    }
  }
  return out;
}
export function renderBrief(b: any): string {
  const opt = new Map<string, any>(arr(b.options).map((o) => [o.id, o]));
  const rec = b.recommendation;
  const ev = arr(b.evidence);
  const evBy = new Map<string, any>(ev.map((e) => [e.id, e]));
  const BL: Record<string, string> = { evidence: "有證據", heuristic: "起始門檻＊", assumption: "假設＊" };
  const OC: Record<string, string> = { holds: "站得住", weakened: "部分成立、已下調", refuted: "被反駁" };
  const out: string[] = [];
  const mix = evidenceMix(ev);
  const bl0 = blockers(rec); const blk0 = bl0.filter((x) => x.flips && x.cost !== "高");
  const memN = arr(b.key_claims).filter((k: any) => k.basis === "from_memory").length;
  const stp = arr(b.plan?.steps);
  const swRules = arr(b.rules).filter((r: any) => r.then_option && r.then_option !== rec.option).slice(0, 6).map((r: any) => ({ when: (String(r.if).includes(String(r.value)) || String(r.if).includes(String(r.metric)) ? String(r.if) : `${r.if}（${r.metric} ${r.op} ${r.value}）`), then: opt.get(r.then_option)?.name ?? r.then_option }));
  const kindOf = opt.get(rec.option)?.kind;
  const dec = {
    stance: {
      call: kindOf === "do_nothing" ? "不做" : kindOf === "act" || kindOf === "hybrid" ? "做" : "先試",
      note: blk0.length && stp[0]?.type === "check" ? "暫定，先查後定案" : "",
      horizon: String(stp[stp.length - 1]?.when ?? ""),
      basis: `信心${rec.confidence}；證據 ${ev.filter((e: any) => arr(e?.supports).includes(rec.option)).length} 筆支持、規則 ${arr(b.rules).length} 條`,
    },
    now: stp[0]?.type === "check" && blk0.length ? `先查：${stp[0]?.do ?? ""}；查完照「${opt.get(rec.option)?.name}」` : `${opt.get(rec.option)?.name}：${stp[0]?.do ?? ""}`,
    owner: stp[0]?.who ?? "決策者",
    fallback: opt.get(rec.fallback_option ?? rec.option)?.name ?? "",
    switch_if: swRules.length ? swRules : arr(b.first_checks).map((c: any) => ({ when: c.what, then: c.flips })),
    stop_loss: b.plan?.stop_loss ?? "",
    review: stp[stp.length - 1]?.when ?? "",
  };
  out.push(
    card([
      ...decisionLines(dec),
      `建議：**${opt.get(rec.option)?.name}**（信心：${rec.confidence}）${blk0.length ? (arr(b.plan?.steps)[0]?.type === "check" ? "——先查再決定" : "——先做不浪費的第一步，同時去查") : "——可先行動並監控"}`,
      b.intake ? `讀者資料：已回答 ${arr(b.intake.answered).length} 項、用假設 ${arr(b.intake.assumed).length} 項${knownInputs(b).size ? (() => { const s = sensitivity(b); return `；規則代入後會選「${s.current_pick}」${s.sensitive.length ? `，一翻就改：${s.sensitive.slice(0, 2).join("、")}${s.sensitive.length > 2 ? `等 ${s.sensitive.length} 項` : ""}` : ""}`; })() : ""}` : false,
      `證據：${mix.text}；支持建議選項的 ${ev.filter((e: any) => arr(e?.supports).includes(rec.option)).length} 筆；憑記憶的主張 ${memN} 項${volatileClaims(b).length ? `（其中含數字的易變事實 ${volatileClaims(b).length} 項，可能已過期）` : ""}`,
      `最脆弱：${b.weakest_link}`,
    ]),
  );
  out.push(`## 要做的決定\n${b.decision}\n決策者：${b.decision_maker.who}${b.decision_maker.assumed ? `（我替你假設：${b.decision_maker.assumption_note}；假設不對請告訴我）` : ""}`);
  const blAll = blockers(rec);
  out.push(`## 建議\n**${opt.get(rec.option)?.name}**｜信心：${rec.confidence}\n${rec.why}\n\n若現在非選不可：**${opt.get(rec.fallback_option ?? rec.option)?.name}**` +
    (blAll.length ? `\n\n缺少只有你手上才有的資料：\n\n${table(["缺什麼", "查到後會翻轉選擇？", "查的成本", "不查的處理"], blAll.map((x) => [x.item, x.flips ? "會" : "不會", x.cost, x.flips ? (x.cost === "高" ? "成本高：先照預設行動並監控" : "先查再決定") : x.why]))}` : ""));
  if (b.intake) out.push(`## 讀者提供的資料與假設\n${table(["問題", "狀態", "內容"], [...arr(b.intake.answered).map((x: any) => [x.ask, "已回答", x.answer]), ...arr(b.intake.assumed).map((x: any) => [x.ask, "假設", x.assumption])])}\n結論對「假設」的項目敏感；拿到真實答案後重跑檢查。`);
  if (arr(b.rules).length) {
    const ivs2 = new Set(arr(b.rules).map((r: any) => r.basis));
    const gapw = ruleGaps(b);
    out.push(
      `## 判斷規則（由上而下，第一條成立者優先）\n| 條件 | 怎麼量 | 判斷 | 依據 | 就選 |\n|---|---|---|---|---|\n${arr(b.rules)
        .map((r: any) => `| ${r.if} | ${r.measure} | ${r.metric} ${r.op} ${r.basis !== "evidence" && typeof r.value === "number" ? "約 " : ""}${r.value} | ${BL[r.basis]}${r.basis === "evidence" ? `（${r.source}）` : ""} | ${opt.get(r.then_option)?.name} |`)
        .join("\n")}\n以上都不成立：${opt.get(b.rules_default?.option)?.name}（${b.rules_default?.note}）${ivs2.has("heuristic") || ivs2.has("assumption") ? "\n＊起始門檻／假設：沒有研究依據的起始值，非研究結論，請依自己的資料調整。" : ""}${gapw.length ? "\n" + gapw.map((w) => "⚠ " + w).join("\n") : ""}`,
    );
  }
  out.push(`## 先查什麼（以及結果如何翻轉建議）\n${table(["查什麼", "怎麼查", "多久", "結果如何翻轉建議"], arr(b.first_checks).map((c: any) => [c.what, c.how, c.time, c.flips]))}`);
  out.push(
    `## 執行\n${arr(b.plan.steps).map((s: any, i: number) => {
      // A62：先查步驟若和「先查什麼」表的某一列內容重疊（雙字相似度 ≥0.25），只寫一次、指向那一列
      const fcs = arr(b.first_checks);
      const hit = s.type === "check" ? fcs.map((c: any, k: number) => ({ k, j: jacc(bigramsOf(s.do), bigramsOf(`${c?.what}${c?.how}`)) })).sort((x: any, y: any) => y.j - x.j)[0] : undefined;
      const body = hit && hit.j >= 0.25 ? `見上方「先查什麼」第 ${hit.k + 1} 項` : s.do;
      return `${i + 1}. ${s.type === "check" ? "【先查】" : ""}${body}（${s.who}；${s.when}）${s.no_regret ? `〔不論結果都不浪費：${s.no_regret}〕` : ""}`;
    }).join("\n")}\n- 可逆：${b.plan.reversible ? "是" : "否——動手前要更確定"}\n- 停損：${b.plan.stop_loss}`,
  );
  out.push(`## 風險與預警\n${table(["風險", "預警訊號"], arr(b.risks).map((r: any) => [r.risk, r.early_warning]))}`);
  out.push(
    `## 證據強度\n${ev.length ? table(["編號", "強度", "類型", "年份", "支持什麼", "適用範圍", "來源"], ev.map((e: any) => [e.id, ETYPE[e.type], e.type, e.year, e.claim, e.scope, e.source])) : "沒有查證任何證據。"}`,
  );
  out.push(
    `## 憑知識、未查證的主張\n${arr(b.key_claims).filter((k: any) => k.basis === "from_memory").map((k: any) => `- ${k.claim}`).join("\n") || "（無）"}`,
  );
  out.push(`## 最強反對意見與回應\n${arr(b.objections).map((o: any) => `- ${o.objection} → ${OC[o.outcome]}：${o.response}`).join("\n")}`);
  out.push(`## 最脆弱的地方\n${b.weakest_link}`);
  out.push(autoLimits({ ev, memoryClaims: memN, blocking: blk0.map((x) => x.item), extra: arr(b.rules).some((r: any) => r.basis !== "evidence") ? ["判斷規則裡有起始門檻或假設，沒有研究依據。"] : [] }));
  out.push(nextSteps(["把「先查什麼」第一項做完，再回來對照判斷規則", "觸發條件成立時，照執行步驟分批動作；停損條件成立就回到原狀", "有新證據就改證據與規則，重新 --brief-check 再輸出"]));
  return out.join("\n\n");
}
export const readB = () => {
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
export function cmdBriefTemplate() {
  console.log(
    JSON.stringify(
      {
        template: BRIEF_TEMPLATE,
        flow: [
          "1. 先釐清要做的決定與決策者；題目沒說就替讀者假設一個並寫在 decision_maker（assumed=true）",
          "2. 列 ≥3 個選項（含維持現狀）；寫優缺點",
          "3. 能查就查（WebSearch／WebFetch），每筆證據標來源類型、年份、適用範圍；查不到的主張標 from_memory，不要丟掉也不要假裝查過",
          "4. 寫判斷規則：可量測的條件→選項；沒有依據的門檻標 heuristic",
          "5. 寫先查什麼、怎麼翻轉建議；執行步驟、可逆性、停損；風險與預警",
          "6. 有先問再答：--intake-apply --file intake.json --brief b.json 會把答案（沒回答就用預設假設）寫進簡報的 intake 欄位；有用到假設的項目，recommendation.blocking_data 仍要列出（flips_choice=true）",
          "7. 寫最強反對意見並回應；--brief-check --file b.json 補到 ok:true；--brief-render --file b.json 取得簡報",
          "純解釋題：預設也轉成決策含義；只要原因分析用 --go 的 --explain-only（走 --answer-*，仍要有方向決策）",
        ],
      },
      null,
      1,
    ),
  );
}
export function cmdBriefCheck() {
  console.log(JSON.stringify(checkBrief(readB()), null, 1));
}
export function cmdBriefRender() {
  const b = readB();
  const c = checkBrief(b);
  if (!c.ok) die("E121", "簡報未通過檢查，不能產生輸出：" + c.gaps.slice(0, 3).join("；"));
  console.log(renderBrief(b));
  if (c.warnings.length) console.error("WARN: " + c.warnings.join("；"));
}

/** 建議類型分布監控（A49）：讀多份簡報，看建議的類型與第一步是否過度集中 */
export function cmdDecisionMix() {
  const files = String(arg("files") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (files.length < 2) die("E125", "用法：--decision-mix --files a.json,b.json,…（簡報檔，至少 2 份）");
  const rows: any[] = [];
  for (const f of files) {
    let b: any;
    try { b = JSON.parse(readFileSync(f, "utf8")); } catch { die("E105", `讀不到或不是 JSON：${f}`); }
    const opts = arr(b?.options), rec = b?.recommendation;
    const kind = opts.find((o: any) => o?.id === rec?.option)?.kind ?? "?";
    rows.push({ file: f, kind, confidence: rec?.confidence ?? "?", first_step: arr(b?.plan?.steps)[0]?.type ?? "?" });
  }
  const tally = (k: string) => rows.reduce((m: any, r) => ((m[r[k]] = (m[r[k]] ?? 0) + 1), m), {});
  const kinds = tally("kind"), steps = tally("first_step");
  const top = (m: any) => Object.entries(m).sort((a: any, b: any) => b[1] - a[1])[0] as [string, number];
  const warnings: string[] = [];
  const recent = rows.slice(-10);
  if (recent.length >= 4) {
    const [k, n] = top(tally2(recent, "kind")); if (n / recent.length > 0.7) warnings.push(`最近 ${recent.length} 份裡 ${n} 份建議都是「${k}」類（>70%）：檢查是不是規則在推著走，而不是題目本身`);
    const [s2, n2] = top(tally2(recent, "first_step")); if (n2 / recent.length > 0.7) warnings.push(`最近 ${recent.length} 份裡 ${n2} 份第一步都是「${s2}」：確認缺的資料真的會翻轉選擇`);
  }
  console.log(JSON.stringify({ ok: true, n: rows.length, kinds, first_step: steps, rows, warnings, note: "門檻 70% 是我訂的起始值，沒有研究依據；樣本小時只當提醒" }, null, 1));
}
function tally2(rows: any[], k: string) { return rows.reduce((m: any, r) => ((m[r[k]] = (m[r[k]] ?? 0) + 1), m), {}); }
