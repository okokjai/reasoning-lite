// cli_intake.ts — 先問再答（A49 發現：同質化主因是關鍵資料在讀者手上，卻被放到簡報最後才叫人去查）
// 流程：--intake-template → 擬 2–4 個「答案會翻轉選擇」的具體問題（附不回答時的預設假設）→ --intake-check → --intake-render 給讀者看
// 讀者回答後把 answers 填回同一個檔，--intake-render 會產生「已知／假設」表，簡報的 intake 欄位直接引用。
import { readFileSync, existsSync, writeFileSync } from "fs";
import { arg, die, noFile, unwrapTpl } from "./cli_core.ts";
import { arr, len, checkSchema } from "./cli_brief.ts";
import { card, md, nextSteps, table } from "./cli_style.ts";

const TEMPLATE = {
  schema_version: 1,
  question: "讀者原本的問題",
  decision: "要做的決定（一句話）",
  questions: [
    {
      ask: "具體問題（短，讀者一句話答得出來；例如：你現在的預備金夠付幾個月生活費？）",
      why: "答案如何改變選擇：若答案是 X 則選 A，若是 Y 則選 B",
      kind: "number|choice|text",
      default: "讀者不回答時，我假設什麼（要寫明）",
    },
  ],
  answers: [{ index: 0, answer: "（讀者回覆後才填）" }],
  // 選填（讓規則能代入答案做一致性檢查）：questions[i].metric = 簡報規則裡的 metric 字串；questions[i].default_value = 數字；answers[i].value = 實際數值
};

function readI(): any {
  const p = arg("file");
  if (!p) die("E02", "用法：--intake-check --file intake.json（先用 --intake-template 看格式）");
  if (!existsSync(p)) noFile(p);
  try {
    const x = unwrapTpl(JSON.parse(readFileSync(p, "utf8")));
    if (!x || typeof x !== "object" || Array.isArray(x)) die("E105", `${p} 必須是 JSON 物件`);
    return x;
  } catch (e: any) {
    if (String(e?.message ?? "").includes("E105")) throw e;
    return die("E105", `${p} 不是合法 JSON`);
  }
}

const KINDS = new Set(["number", "choice", "text"]);
const OUTCOME = /若|如果|則|→|就選|就改|改成/;
const GENERIC = /^你(目前|現在)?的?(情況|狀況|需求|目標|想法|預算|問題|背景)(是|為)?(什麼|如何|怎樣|怎麼樣)?[？?]?$/;

export function checkIntake(b: any) {
  const gaps: string[] = [], warnings: string[] = [];
  const g = (s: string) => gaps.push(s);
  checkSchema(b, "intake", g, (x) => warnings.push(x));
  if (len(b.question) < 4) g("question 缺");
  if (len(b.decision) < 6) g("decision 缺（要做的決定）");
  const qs = arr(b.questions);
  if (qs.length < 2) g(`questions ${qs.length} < 2（至少問 2 個會翻轉選擇的問題）`);
  if (qs.length > 4) g(`questions ${qs.length} > 4（問太多讀者不會答；留最會翻轉選擇的 4 個）`);
  const seen = new Set<string>();
  qs.forEach((q, i) => {
    if (len(q?.ask) < 8) g(`questions[${i}].ask 太短（≥8 字，要是具體問題）`);
    else if (len(q.ask) > 70) g(`questions[${i}].ask 超過 70 字（讀者要一眼看懂）`);
    else if (!/[？?]|多少|幾|是否|有沒有|哪|何時|嗎/.test(q.ask)) g(`questions[${i}].ask 不像問句（要讓讀者一句話答得出來）`);
    if (typeof q?.ask === "string" && GENERIC.test(q.ask.trim())) g(`questions[${i}].ask 太泛（「你的情況如何」問不出能翻轉選擇的資料）`);
    if (len(q?.why) < 15) g(`questions[${i}].why 缺（≥15 字：答案如何改變選擇）`);
    else if (!OUTCOME.test(q.why)) g(`questions[${i}].why 沒說明答案如何改變選擇（要寫「若…則選…」）`);
    else if ((String(q.why).match(/若|如果|→/g) ?? []).length < 2) g(`questions[${i}].why 只寫了一種答案的結果（要寫兩種答案各自導向哪個選擇：若 X 則…，若 Y 則…）`);
    if (!KINDS.has(q?.kind)) g(`questions[${i}].kind 必須是 number|choice|text`);
    if (len(q?.default) < 3) g(`questions[${i}].default 缺（讀者不回答時我假設什麼）`);
    // A56：選填。metric 要和簡報判斷規則的 metric 字串一致，default_value 是數字，才能把答案或假設代入規則做一致性檢查
    if (q?.metric !== undefined && len(q.metric) < 2) g(`questions[${i}].metric 若填要是字串（和簡報規則的 metric 完全一致）`);
    if (q?.default_value !== undefined && !(typeof q.default_value === "number" && Number.isFinite(q.default_value))) g(`questions[${i}].default_value 若填必須是數字`);
    if (q?.default_value !== undefined && q?.metric === undefined) g(`questions[${i}] 有 default_value 但沒有 metric（不知道要代入哪條規則）`);
    const key = String(q?.ask ?? "").replace(/\s|[？?，,。]/g, "").slice(0, 10);
    if (key && seen.has(key)) g(`questions[${i}] 與前面的問題重複`);
    seen.add(key);
  });
  const ans = arr(b.answers);
  ans.forEach((a, i) => {
    if (!Number.isInteger(a?.index) || a.index < 0 || a.index >= qs.length) g(`answers[${i}].index 超出範圍（0..${Math.max(0, qs.length - 1)}）`);
    if (len(a?.answer) < 1) g(`answers[${i}].answer 空白`);
    if (a?.value !== undefined && !(typeof a.value === "number" && Number.isFinite(a.value))) g(`answers[${i}].value 若填必須是數字（對應該題 metric 的實際數值）`);
  });
  const idx = ans.map((a: any) => a?.index);
  if (new Set(idx).size !== idx.length) g("answers 有重複的 index");
  const answered = new Set(idx.filter((x: any) => Number.isInteger(x) && x >= 0 && x < qs.length));
  if (qs.length && qs.every((q: any) => q?.kind === "text")) warnings.push("所有問題都是自由文字：讀者回答成本高，能用數字或選項就不要用文字");
  return { ok: gaps.length === 0, gaps, warnings, stats: { questions: qs.length, answered: answered.size, assumed: qs.length - answered.size } };
}

export function renderIntake(b: any): string {
  const qs = arr(b.questions), ans = new Map(arr(b.answers).map((a: any) => [a.index, a.answer]));
  const st = checkIntake(b).stats;
  const out: string[] = [];
  out.push(`# ${b.question}`);
  if (st.answered === 0) {
    out.push(card([
      `要做的決定：${b.decision}`,
      `想先問你 ${qs.length} 件事：這些資料只有你手上有，而且答案會直接改變建議`,
      `你不回答也可以：我會用下表的預設假設往下做，並標明哪些是假設`,
    ]));
    out.push("## 請回答（一句話即可）\n" + qs.map((q: any, i: number) => `${i + 1}. ${q.ask}\n   - 為什麼問：${q.why}\n   - 不回答的話我假設：${q.default}`).join("\n"));
    out.push(nextSteps(["把答案直接貼回來（可只答部分）", "我會把已回答與假設分開標示，再產出決策簡報"]));
  } else {
    out.push(card([
      `要做的決定：${b.decision}`,
      `已回答 ${st.answered} 項、用假設 ${st.assumed} 項`,
      st.assumed ? "未回答的項目：簡報裡會標「假設」，結論對這些假設敏感" : "全部已回答",
    ]));
    out.push("## 已知與假設\n" + table(["問題", "狀態", "內容", "答案如何影響選擇"], qs.map((q: any, i: number) => [q.ask, ans.has(i) ? "已回答" : "假設", ans.has(i) ? ans.get(i) : q.default, q.why])));
    out.push(nextSteps(["把這張表放進簡報的 intake 欄位（answered／assumed）", "假設的項目一旦拿到真實答案，重跑 --brief-check 看結論是否翻轉"]));
  }
  return out.join("\n\n");
}

export function cmdIntakeTemplate() { console.log(JSON.stringify({ template: TEMPLATE, note: "（選填）想讓規則自動代入答案：questions[i] 加 metric（和簡報規則的 metric 字串完全一致）與 default_value（數字）；answers[i] 加 value（實際數值）。先問再答：只問『答案會翻轉選擇、而且只有讀者知道』的 2–4 件事；每題都要有不回答時的預設假設" }, null, 1)); }
export function cmdIntakeCheck() { const c = checkIntake(readI()); console.log(JSON.stringify(c, null, 1)); }
export function cmdIntakeRender() {
  const b = readI(); const c = checkIntake(b);
  if (!c.ok) die("E126", "intake 未通過檢查，不能產生輸出：" + c.gaps.slice(0, 3).join("；"));
  console.log(renderIntake(b));
}

// 把先問再答的結果寫進簡報的 intake 欄位（A54：冷啟動時文件沒說 intake 的格式，手寫容易錯）
export function cmdIntakeApply() {
  const ip = arg("file"), bp = arg("brief");
  if (!ip || !bp) die("E02", "用法：--intake-apply --file intake.json --brief b.json [--out b2.json]（把先問再答的答案或預設假設寫進簡報的 intake 欄位；不覆蓋原簡報）");
  const it = readI();
  if (!existsSync(bp)) noFile(bp);
  let b: any;
  try { b = unwrapTpl(JSON.parse(readFileSync(bp, "utf8"))); } catch { return die("E105", `${bp} 不是合法 JSON`); }
  if (!b || typeof b !== "object" || Array.isArray(b)) die("E105", `${bp} 必須是 JSON 物件`);
  const c = checkIntake(it);
  if (!c.ok) die("E127", `先問再答檔案還沒通過 --intake-check（${c.gaps.length} 條缺口），請先補完：${c.gaps.slice(0, 2).join("；")}`);
  const out = arg("out") ?? bp.replace(/\.json$/, "") + ".with_intake.json";
  if (out === bp) die("E129", "--out 不能和原簡報同一個檔案（不覆蓋原檔）");
  const answered: any[] = [], assumed: any[] = [];
  arr(it.questions).forEach((q: any, i: number) => {
    const a = arr(it.answers).find((x: any) => x?.index === i);
    const ans = typeof a?.answer === "string" ? a.answer.trim() : a?.answer !== undefined ? String(a.answer) : "";
    const m = q.metric !== undefined ? { metric: q.metric } : {};
    if (ans && !/^（.*）$/.test(ans)) answered.push({ ask: q.ask, answer: ans, ...m, ...(typeof a?.value === "number" ? { value: a.value } : {}) });
    else assumed.push({ ask: q.ask, assumption: q.default, ...m, ...(typeof q.default_value === "number" ? { value: q.default_value } : {}) });
  });
  b.intake = { answered, assumed };
  writeFileSync(out, JSON.stringify(b, null, 1));
  console.log(JSON.stringify({ ok: true, out, answered: answered.length, assumed: assumed.length, note: assumed.length ? "有用假設的項目：簡報的 recommendation.blocking_data 仍要列出這些會翻轉選擇的缺資料（讀者之後可補）" : "全部已回答" }, null, 1));
}
