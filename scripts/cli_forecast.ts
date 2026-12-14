// cli_forecast.ts — 沒有資料表的題目（預測、判斷、決策）也走「廣 → 深 → 分析 → 驗證 → 回饋」。
// 不靠 CSV 欄位：因素用「可觀察的事」描述；機器只做三件事：
//  (1) 檢查廣度（家族數、正反兩面）與深度（機制鏈、反例、可觀察點、基準率參照類）；
//  (2) 用可稽核的公式把因素地圖轉成機率（基準率 logit + 有上限的加減項，未查證的因素折半），並與先下的直覺 p0 對照；
//  (3) 事後以結果計分（Brier 對 p0／基準率／0.5），並把「因素家族方向是否猜對」寫進帳本供下一題參考。
// 機器不替你查證事實、不產生機制；它只擋掉沒寫完整的地圖，並讓「地圖有沒有比直覺好」可被量測。
import { readFileSync, writeFileSync, existsSync } from "fs";
import { createHash } from "crypto";
import { arg, cardText, die, need, noFile, unwrapTpl } from "./cli_core.ts";
import { ledgerAddRaw } from "./cli_ledger.ts";

const W: Record<number, number> = { 1: 0.15, 2: 0.3, 3: 0.5 };
const CAP = 1.2;
const logit = (p: number) => Math.log(p / (1 - p));
const sig = (x: number) => 1 / (1 + Math.exp(-x));
const arrows = (m: string) => (m.match(/→|->/g) ?? []).length;
const nodes = (m: string) => new Set(m.split(/→|->/).map((x) => x.trim()).filter(Boolean)).size;

export const FORECAST_TEMPLATE = {
  question: "一句話、可判真假的問題（例：2026-12-31 前 X 是否發生？）",
  resolution: { source: "誰／哪個資料源裁決（可查）", date: "YYYY-MM-DD", trap: "題目字面可能被誤判的地方（口徑、時區、四捨五入、定義）" },
  p0: 0.5,
  base_rate: { p: 0.3, ref_class: "同類事件的參照類（例：過去 20 次同類選舉的在任者勝率）", why_applicable: "為什麼這個參照類適用於本題" },
  factors: [
    {
      family: "結構／動機／資源／時程／外部衝擊／資訊品質／制度規則 等不同家族",
      name: "因素名稱",
      direction: "up",
      strength: 2,
      mechanism: "因素→中介→中介→結果機率變化（至少 3 個箭頭、節點不重複）",
      counter: "什麼觀察會反駁這個因素",
      observable: "可以去查的具體事（來源＋指標）",
      evidence_status: "unchecked",
      evidence: "已查證時寫查到什麼（來源、日期、數字）",
    },
  ],
  rival: "最可能讓我的最終機率錯得最離譜的另一種解釋／情境（事前驗屍）",
  weakest_link: "整張地圖最弱的一環與要怎麼補",
  p1: 0.5,
  override_reason: "p1 與公式差 >0.10 時必填：為什麼不照公式",
  lean_note: "p1 在 0.4–0.6 之間（接近五成）時必填：哪一邊的尾端風險較大、依據要有數字（例如跌破／突破某價位的機率）",
};

// 門檻題的定量錨：把「目前水準距門檻多遠」換成機率（對數常態或常態），或直接引用市場隱含機率。
const Phi = (z: number) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};
export function anchorP(a: any): number | null {
  if (!a || typeof a !== "object") return null;
  let p: number | null = null;
  if (a.type === "market" && typeof a.p === "number") p = a.p;
  else if (a.type === "lognormal" && a.current > 0 && a.threshold > 0 && a.vol_annual > 0 && a.days > 0) {
    const z = Math.log(a.threshold / a.current) / (a.vol_annual * Math.sqrt(a.days / 365));
    p = a.direction === "below" ? Phi(z) : 1 - Phi(z);
  } else if (a.type === "normal" && typeof a.current === "number" && typeof a.threshold === "number" && a.sd > 0) {
    const z = (a.threshold - a.current) / a.sd;
    p = a.direction === "below" ? Phi(z) : 1 - Phi(z);
  }
  return p === null || !isFinite(p) ? null : Math.min(0.98, Math.max(0.02, p));
}
export function aggregate(f: any) {
  const b = f.base_rate?.p;
  let adj = 0;
  const lines: any[] = [];
  const hasAnchor = anchorP(f.anchor) !== null;
  for (const x of f.factors ?? []) {
    // A57：定量錨已吸收的資訊（目前水準、勝率差等）不能再用因素加一次；標 in_anchor:true 的因素只當證據記錄，不調整機率
    if (hasAnchor && x.in_anchor === true) { lines.push({ name: x.name, family: x.family, delta_logit: 0, in_anchor: true }); continue; }
    const w = W[x.strength] ?? 0;
    const k = x.evidence_status === "checked" ? 1 : 0.5;
    const d = (x.direction === "up" ? 1 : -1) * w * k;
    adj += d;
    lines.push({ name: x.name, family: x.family, delta_logit: +d.toFixed(3) });
  }
  const capped = Math.max(-CAP, Math.min(CAP, adj));
  // 先驗池：直覺 p0 已含我對「當下狀態」的資訊，基準率含長期頻率；兩者等權平均後才加因素調整（A38：只錨基準率會把 p0 的資訊洗掉）
  const p0 = f.p0;
  const pa = anchorP(f.anchor);
  const prior0 = typeof p0 === "number" && p0 > 0 && p0 < 1 ? sig(0.5 * logit(b) + 0.5 * logit(p0)) : b;
  // 有定量錨時：錨 0.7、基準率與直覺各 0.15（A42 事前登記的權重，結果出來前決定）
  const prior = pa !== null && typeof p0 === "number" ? sig(0.7 * logit(pa) + 0.15 * logit(b) + 0.15 * logit(p0)) : prior0;
  const p = sig(logit(prior) + capped);
  return { base: b, anchor_p: pa === null ? undefined : +pa.toFixed(4), prior_pool: +prior.toFixed(4), raw_adj: +adj.toFixed(3), capped_adj: +capped.toFixed(3), p_formula: +p.toFixed(4), lines };
}

export function checkForecast(f: any) {
  const gaps: string[] = [];
  const str = (v: any, n: number) => typeof v === "string" && v.trim().length >= n;
  const prob = (v: any) => typeof v === "number" && v > 0 && v < 1;
  if (!str(f.question, 10)) gaps.push("question 太短或缺");
  if (!str(f.resolution?.source, 4) || !/^\d{4}-\d{2}-\d{2}$/.test(f.resolution?.date ?? "")) gaps.push("resolution.source / resolution.date(YYYY-MM-DD) 必填：沒有裁決來源的問題無法計分");
  if (!str(f.resolution?.trap, 8)) gaps.push("resolution.trap：寫出題目字面可能被誤判的地方");
  if (!prob(f.p0)) gaps.push("p0 必須是 (0,1) 的機率，且要在寫因素之前先下並 --forecast-seal");
  if (!prob(f.base_rate?.p) || !str(f.base_rate?.ref_class, 8) || !str(f.base_rate?.why_applicable, 8))
    gaps.push("base_rate 需要 p、ref_class（同類事件參照類）、why_applicable：先找基準率再調整");
  const fs: any[] = f.factors ?? [];
  const fam = new Set(fs.map((x) => (x.family ?? "").trim()).filter(Boolean));
  if (fs.length < 6) gaps.push(`factors ${fs.length} < 6：廣度不足`);
  if (fam.size < 4) gaps.push(`factor 家族 ${fam.size} < 4：換不同角度，不要同一類換名字`);
  const up = fs.filter((x) => x.direction === "up").length, dn = fs.filter((x) => x.direction === "down").length;
  if (up < 2 || dn < 2) gaps.push(`正面 ${up}／反面 ${dn} 因素各需 ≥2：替另一邊的最強論點寫完整`);
  fs.forEach((x, i) => {
    const t = `factors[${i}]${x.name ? "(" + x.name + ")" : ""}`;
    if (!["up", "down"].includes(x.direction)) gaps.push(`${t}: direction 只能 up|down（對「題目為真」的機率）`);
    if (![1, 2, 3].includes(x.strength)) gaps.push(`${t}: strength 1|2|3`);
    if (!str(x.mechanism, 12) || arrows(x.mechanism) < 3 || nodes(x.mechanism) < 4) gaps.push(`${t}: mechanism 需 ≥3 個箭頭、≥4 個不同節點`);
    if (!str(x.counter, 8)) gaps.push(`${t}: counter 缺（什麼觀察會反駁它）`);
    if (!str(x.observable, 8)) gaps.push(`${t}: observable 缺（可查的具體事）`);
    if (!["checked", "unchecked"].includes(x.evidence_status)) gaps.push(`${t}: evidence_status checked|unchecked`);
    if (x.evidence_status === "checked" && !str(x.evidence, 12)) gaps.push(`${t}: 標 checked 必須寫 evidence（來源、日期、數字）`);
  });
  if (!str(f.rival, 12)) gaps.push("rival 缺：事前驗屍——最可能讓我錯最多的情境");
  if (!str(f.weakest_link, 12)) gaps.push("weakest_link 缺");
  if (!prob(f.p1)) gaps.push("p1 必須是 (0,1) 的機率");
  const agg = gaps.length === 0 || prob(f.base_rate?.p) ? aggregate({ ...f, factors: fs.filter((x) => ["up", "down"].includes(x.direction)) }) : null;
  if (agg && prob(f.p1) && Math.abs(f.p1 - agg.p_formula) > 0.1 && !str(f.override_reason, 12))
    gaps.push(`p1(${f.p1}) 與公式(${agg.p_formula}) 差 >0.10，必須寫 override_reason`);
  if (f.seal && f.seal.sha !== sealOf(f)) gaps.push("p0／基準率／題目在封存後被改動：p0 必須在看因素前下定且不可改");
  // 證據閘門：未查證的因素只是我的想像，不得單靠它把機率從直覺 p0 推開太遠
  const chk = fs.length ? fs.filter((x) => x.evidence_status === "checked").length / fs.length : 0;
  const lim = chk >= 0.5 ? 0.2 : 0.08;
  const apv = anchorP(f.anchor);
  if (f.anchor !== undefined) {
    if (apv === null) gaps.push("anchor 格式錯誤：type=lognormal{current,threshold,direction,vol_annual,days}｜normal{current,threshold,direction,sd}｜market{p}");
    else if (!str(f.anchor.source, 8) || !/^\d{4}-\d{2}-\d{2}$/.test(f.anchor.as_of ?? "")) gaps.push("anchor 需要 source（資料來源）與 as_of(YYYY-MM-DD)：定量錨必須是查證過的數字");
    else if (f.anchor.type !== "market" && !(f.factors ?? []).some((x: any) => x.evidence_status === "checked")) gaps.push("anchor 要有至少一個 checked 因素記載同一筆目前水準的證據");
  }
  if (apv !== null && prob(f.p1) && Math.abs(f.p1 - apv) > 0.1 && !str(f.override_reason, 12)) gaps.push(`p1(${f.p1}) 與定量錨(${apv.toFixed(2)}) 差 >0.10，必須寫 override_reason`);
  if (apv === null && prob(f.p1) && prob(f.p0) && Math.abs(f.p1 - f.p0) > lim)
    gaps.push(`證據閘門：已查證因素 ${(chk * 100).toFixed(0)}%，p1 離 p0 不得超過 ${lim}（目前 ${Math.abs(f.p1 - f.p0).toFixed(2)}）；先查證再移動，或把 p1 拉回`);
  const unchecked = fs.filter((x) => x.evidence_status !== "checked").length;
  const warnings: string[] = [];
  // A58：p1 比定量錨更極端、又沒有任何 in_anchor 因素時，override_reason 必須點名一個「錨以外」的因素，不能只寫樣板句。已封存的檔不套用（否則會擋住誠實的結算）
  if (!f.seal && apv !== null && prob(f.p1) && Math.abs(f.p1 - apv) > 0.1 && Math.abs(f.p1 - 0.5) > Math.abs(apv - 0.5) && !(f.factors ?? []).some((x: any) => x.in_anchor === true)) {
    const why = String(f.override_reason ?? "");
    const named = (f.factors ?? []).some((x: any) => typeof x?.name === "string" && x.name.length >= 2 && why.includes(x.name.slice(0, Math.min(6, x.name.length))));
    if (!named) gaps.push(`p1(${f.p1}) 比定量錨(${apv.toFixed(2)})更極端，而且沒有因素標 in_anchor:true：疑似重複計算。標好 in_anchor，或在 override_reason 點名哪個「錨以外」的因素把機率推得更極端`);
  }
  if (apv !== null && !(f.factors ?? []).some((x: any) => x.in_anchor === true))
    warnings.push("有定量錨，但沒有任何因素標 in_anchor:true：記載錨所用水準的因素（例如「目前水準與門檻的距離」「戰績強度」）若沒標，會在錨之外又調整一次機率（重複計算），p1 會比錨更極端");
  if (apv !== null && prob(f.p1) && Math.abs(f.p1 - apv) > 0.1 && (f.factors ?? []).every((x: any) => x.in_anchor !== true)) warnings.push(`p1 比定量錨(${apv.toFixed(2)})多移動 ${(Math.abs(f.p1 - apv)).toFixed(2)}：先確認不是重複計算`);
  // A60：每份預測都要有方向；接近五成時不能只說五成，要說哪邊的尾端風險較大（已封存的舊檔不受影響）
  const direction = !prob(f.p1) ? undefined : f.p1 >= 0.6 ? "傾向發生" : f.p1 <= 0.4 ? "傾向不發生" : "接近五成";
  if (direction === "接近五成" && !f.seal && (!str(f.lean_note, 15) || !/\d/.test(String(f.lean_note)))) gaps.push(`p1=${f.p1} 接近五成，沒有方向：寫 lean_note（哪一邊的尾端風險較大，依據要有數字）`);
  return { ok: gaps.length === 0, gaps, warnings, factors: fs.length, families: fam.size, up, down: dn, unchecked, aggregate: agg, direction };
}
const sealOf = (f: any) => createHash("sha256").update(JSON.stringify([f.question, f.p0, f.base_rate?.p, f.resolution?.source, f.resolution?.date])).digest("hex");
const readF = () => {
  const p = need("file");
  if (!existsSync(p)) noFile(p);
  try {
    const f = unwrapTpl(JSON.parse(readFileSync(p, "utf8")));
    if (f === null || typeof f !== "object" || Array.isArray(f)) die("E105", `${p} 必須是 JSON 物件`);
    return { p, f };
  } catch (e: any) {
    die("E105", `${p} 不是合法 JSON：${e.message}`);
  }
};
export function cmdForecastTemplate() {
  console.log(JSON.stringify({ template: FORECAST_TEMPLATE, flow: [
    "1. 先寫 question / resolution / p0（直覺機率）→ --forecast-seal --file f.json 封存",
    "2. 找基準率（參照類），再列 ≥6 個跨 ≥4 家族的因素，正反各 ≥2，每個寫機制、反例、可查的觀察點",
    "3. 去查證（WebSearch/工具），查到的標 checked 並寫 evidence；沒查的維持 unchecked（公式只算一半權重）",
    "4. --forecast-check --file f.json → 補到 ok:true；p1 偏離公式 >0.10 要寫理由",
    "（有定量錨 anchor 時）記載錨所用水準的因素（例如目前水準與門檻的距離、戰績強度）標 in_anchor:true：只當證據、不再調整機率，避免重複計算",
    "5. 結果出來後 --forecast-resolve --file f.json --outcome 0|1；多題用 --forecast-score --files a.json,b.json [--domain X]",
  ] }, null, 1));
}
export function cmdForecastSeal() {
  const { p, f } = readF();
  if (!(f.p0 > 0 && f.p0 < 1) || !f.question) die("E103", "先填 question 與 p0 再封存");
  f.seal = { sha: sealOf(f), ts: new Date().toISOString() };
  writeFileSync(p, JSON.stringify(f, null, 1));
  console.log(JSON.stringify({ sealed: true, sha: f.seal.sha.slice(0, 12) }));
}
export function cmdForecastCheck() {
  const { f } = readF();
  console.log(JSON.stringify(checkForecast(f), null, 1));
}
export function cmdForecastResolve() {
  const { p, f } = readF();
  const o = Number(need("outcome"));
  if (o !== 0 && o !== 1) die("E103", "--outcome 0|1");
  const c = checkForecast(f);
  if (!c.ok) die("E120", "地圖未通過檢查，不可結算（避免事後補寫）：" + c.gaps.slice(0, 3).join("；"));
  f.outcome = o;
  f.resolved_ts = new Date().toISOString();
  writeFileSync(p, JSON.stringify(f, null, 1));
  console.log(JSON.stringify({ resolved: true, outcome: o }));
}
export function cmdForecastScore() {
  const files = need("files").split(",").filter(Boolean);
  const rows: any[] = [];
  for (const p of files) {
    if (!existsSync(p)) noFile(p);
    let f: any;
    try {
      f = unwrapTpl(JSON.parse(readFileSync(p, "utf8")));
    } catch (e: any) {
      die("E105", `${p} 不是合法 JSON：${e.message}`);
    }
    if (f.outcome !== 0 && f.outcome !== 1) continue;
    const a = aggregate(f);
    rows.push({ q: f.question.slice(0, 40), o: f.outcome, p0: f.p0, base: f.base_rate.p, p1: f.p1, formula: a.p_formula, f });
  }
  const br = (k: string) => rows.length ? +(rows.reduce((s, r) => s + (r[k] - r.o) ** 2, 0) / rows.length).toFixed(4) : null;
  const coin = rows.length ? +(rows.reduce((s, r) => s + (0.5 - r.o) ** 2, 0) / rows.length).toFixed(4) : null;
  const out: any = { n: rows.length, brier: { p0: br("p0"), base: br("base"), formula: br("formula"), p1: br("p1"), coin },
    map_beats_gut: rows.length ? br("p1")! < br("p0")! : null, per_question: rows.map(({ f, ...r }) => r),
    caveat: rows.length < 20 ? "n<20：差異不具統計意義，只看方向與哪題錯最多" : undefined };
  out.card = cardText(rows.length === 0 ? ["方向：尚無已結算的題目，還不能判斷流程有沒有用", "現在做什麼：到期的題先用 --forecast-resolve 結算，再重跑本指令"] : [
    `方向：${out.map_beats_gut ? "地圖後的機率暫時比直覺準" : "地圖後的機率沒有比直覺準"}（Brier p0 ${out.brier.p0} → p1 ${out.brier.p1}；越低越準，硬幣基準 ${out.brier.coin}）`,
    `現在做什麼：${rows.length < 20 ? "繼續累積結算題到 20 題以上再判斷，現在只看方向" : out.map_beats_gut ? "維持目前流程，並抽查 p1 離結果最遠的題" : "回頭檢查 p1 離結果最遠的題，找出是哪個因素把機率推錯"}`,
    `限制：已結算 ${rows.length} 題${rows.length < 20 ? "（n<20，差異不具統計意義）" : ""}；題目由同一人出題與評分`,
  ]);
  const dom = arg("domain");
  if (dom) out.ledger = ledgerAddRaw(dom, rows.flatMap((r) => (r.f.factors as any[]).map((x, i) => {
    const hit = (x.direction === "up") === (r.o === 1);
    return { id: `F${i}`, key: createHash("sha256").update(r.f.question + "|" + x.name).digest("hex").slice(0, 12) + "|fc", family: x.family, form: "other", confidence: x.strength / 3, effect: 0, screen: x.evidence_status === "checked", outcome: hit ? 1 : 0, status: hit ? "confirmed" : "refuted" };
  })));
  console.log(JSON.stringify(out, null, 1));
}
