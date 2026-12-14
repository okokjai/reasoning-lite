// cli_board.ts — 指標看板（多指標整合）：幾十個指標 → 家族 → 衝突 → 互斥情境 → 機率；專給「總經／景氣／多因素」這類要整合大量數據的題目
// 設計重點（防挑資料、防過舊、防自欺）：
//  1) 家族在取數前就要預登記（required_families），每個家族要有足夠多的新鮮指標，否則必須承認「證據不足」
//  2) 每個指標必須有資料日期、來源與來源類型；過舊的自動排除，不計入也不能被情境引用
//  3) 與多數方向相反的家族、內部互相矛盾的家族，都必須在 conflicts 裡被解釋，不能只引用同向指標
//  4) ≥3 個互斥情境，機率總和 = 1，各自寫明「什麼會推翻它」；最終機率必須等於情境加權（或寫明理由）
//  5) 機率相對 p0 的移動必須追溯到預登記的推翻條件；信心由證據組成決定（官方資料占比、缺漏數量）
import { arg, die, need } from "./cli_core.ts";
import { arr, len, readB, checkSchema } from "./cli_brief.ts";
import { DECISION_TEMPLATE, decisionLines, decisionProblems } from "./cli_style.ts";

export const BOARD_MAX_INDICATORS = 60;
const STYPES: Record<string, string> = { official: "官方", research: "研究", news: "新聞轉述", vendor: "廠商", opinion: "評論", memory: "憑記憶" };
const FRESH_DAYS: Record<string, number> = { D: 45, W: 21, M: 75, Q: 150, E: 120 };
const FREQ_NAME: Record<string, string> = { D: "日", W: "週", M: "月", Q: "季", E: "事件" };
const DIRS: Record<string, string> = { "1": "支持", "-1": "反對", "0": "中性" };
const CONF = new Set(["高", "中", "低"]);

export const BOARD_TEMPLATE = {
  schema_version: 3,
  question: "使用者原本的問題",
  target: "要估計機率的結果＋期限（寫成可結算的句子，例如：2027-06-11 前美國進入衰退）",
  as_of: "資料截止日 YYYY-MM-DD（今天）",
  required_families: ["取數前就固定：例如 通膨", "勞動", "流動性", "利率", "信用", "成長", "情緒（至少 3 個）"],
  min_per_family: 2,
  insufficient_ack: [{ family: "新鮮指標不足的家族", reason: "為什麼取不到＋對結論的影響" }],
  indicators: [
    {
      id: "I1", family: "屬於哪個家族", name: "指標名稱", value: "數值（含單位與必要的前值）",
      asof: "資料所屬期間：YYYY-MM-DD｜YYYY-MM｜YYYY-Qn", freq: "D|W|M|Q|E（日/週/月/季/事件）",
      source: "來源與取得日期（轉述就寫轉述者）", stype: "official|research|news|vendor|opinion|memory",
      dir: "1=支持目標發生；-1=反對；0=中性", note: "口徑、基期扭曲、與其他來源衝突等",
    },
  ],
  missing: ["想要但沒取到的指標（會寫進輸出）"],
  conflicts: [{ between: ["家族或指標 A", "家族或指標 B"], explain: "為什麼方向不同、可能原因（≥30 字）", resolution: "之後用什麼指標來裁決（≥15 字）" }],
  scenarios: [
    { id: "A", name: "情境名稱", p: 0.5, p_target: 0.05, path: "這個情境怎麼走", support: ["I1"], against: ["I2"], refuted_by: "什麼觀察出現就推翻這個情境（≥10 字）" },
  ],
  prereg: {
    p0: 0.25,
    up_conditions: [{ id: "U1", text: "取數前寫下：看到什麼會上調機率" }],
    down_conditions: [{ id: "D1", text: "取數前寫下：看到什麼會下調機率" }],
    up_met: [],
    down_met: ["D1"],
  },
  final: { p0: 0.25, p1: 0.12, confidence: "高|中|低", override_reason: "只有 p1 與情境加權差 >0.015 時才需要（≥20 字）" },
  decision: DECISION_TEMPLATE,
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);
function parseAsof(s: any): Date | null {
  const t = typeof s === "string" ? s.trim() : "";
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return isNaN(+d) ? null : d; }
  m = /^(\d{4})-(\d{2})$/.exec(t);
  if (m && +m[2] >= 1 && +m[2] <= 12) return new Date(Date.UTC(+m[1], +m[2], 0)); // 當月月底
  m = /^(\d{4})-Q([1-4])$/.exec(t);
  if (m) return new Date(Date.UTC(+m[1], +m[2] * 3, 0)); // 當季季底
  return null;
}
// 期間起點：月／季格式的資料可以是「正在進行中的期間」（例如本月初值），只要期間開始日不晚於 as_of
function periodStart(s: any): Date | null {
  const t = typeof s === "string" ? s.trim() : "";
  let m = /^(\d{4})-(\d{2})$/.exec(t);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, 1));
  m = /^(\d{4})-Q([1-4])$/.exec(t);
  if (m) return new Date(Date.UTC(+m[1], (+m[2] - 1) * 3, 1));
  return parseAsof(t);
}

export function checkBoard(b: any) {
  const gaps: string[] = [];
  const warnings: string[] = [];
  const g = (s: string) => gaps.push(s);
  const w = (s: string) => warnings.push(s);
  checkSchema(b, "board", g, w);
  if (len(b.question) < 4) g("question 缺");
  if (len(b.target) < 8) g("target 缺（要估計的結果與期限，寫成可結算的句子）");
  const asOf = parseAsof(b.as_of);
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.as_of))) g("as_of 必須是 YYYY-MM-DD");
  const fams: string[] = arr(b.required_families).filter((x) => len(x) >= 1);
  if (fams.length < 3) g("required_families 至少 3 個（取數前就固定，不能事後增刪來挑故事）");
  if (new Set(fams).size !== fams.length) g("required_families 有重複");
  const minPer = Number.isInteger(b.min_per_family) && b.min_per_family >= 1 ? b.min_per_family : 2;

  const inds = arr(b.indicators);
  if (inds.length < 8) g(`indicators ${inds.length} < 8（這個流程是給多指標整合用的；指標很少請改用 --forecast-* 或 --brief-*）`);
  if (inds.length > BOARD_MAX_INDICATORS) g(`indicators ${inds.length} > ${BOARD_MAX_INDICATORS}`);
  const ids = new Set<string>();
  const fresh: any[] = [];
  const stale: any[] = [];
  inds.forEach((x, i) => {
    const tag = `indicators[${i}]`;
    if (len(x?.id) < 1) { g(`${tag}: id 缺`); return; }
    if (ids.has(x.id)) g(`${tag}: id ${x.id} 重複`);
    ids.add(x.id);
    for (const k of ["family", "name", "value", "source"]) if (len(x[k]) < 1) g(`${x.id}: ${k} 缺`);
    if (len(x.name) > 60) g(`${x.id}: name 超過 60 字`);
    if (len(x.value) > 140) g(`${x.id}: value 超過 140 字（只放數值與前值，其餘放 note）`);
    if (len(x.note) > 160) g(`${x.id}: note 超過 160 字`);
    if (!STYPES[x.stype]) g(`${x.id}: stype 必須是 ${Object.keys(STYPES).join("|")}`);
    if (![1, -1, 0].includes(x.dir)) g(`${x.id}: dir 必須是 1、-1 或 0`);
    if (!FRESH_DAYS[x.freq]) { g(`${x.id}: freq 必須是 D|W|M|Q|E`); return; }
    const d = parseAsof(x.asof);
    if (!d) { g(`${x.id}: asof 格式錯（YYYY-MM-DD｜YYYY-MM｜YYYY-Qn）`); return; }
    if (["D", "W", "E"].includes(x.freq) && !/^\d{4}-\d{2}-\d{2}$/.test(String(x.asof))) { g(`${x.id}: ${FREQ_NAME[x.freq]}頻率指標的 asof 要寫完整日期 YYYY-MM-DD`); return; }
    if (asOf) {
      const st = periodStart(x.asof);
      if (st && +st > +asOf) { g(`${x.id}: asof ${x.asof} 在 as_of 之後`); return; }
      const age = Math.max(0, Math.round((+asOf - +d) / 86400000));
      if (age > FRESH_DAYS[x.freq]) { stale.push({ ...x, age }); return; }
    }
    if (x.stype === "memory") w(`${x.id}: 憑記憶的指標不應放進看板（改查數據，查不到就放 missing）`);
    fresh.push(x);
  });
  if (stale.length) w(`過舊未計入：${stale.map((s) => `${s.id}（${s.age} 天）`).join("、")}`);

  // 家族覆蓋
  const ack = new Map<string, string>();
  arr(b.insufficient_ack).forEach((a: any) => { if (len(a?.family) > 0 && len(a?.reason) >= 10) ack.set(a.family, a.reason); });
  const famStat: Record<string, { fresh: number; up: number; down: number; net: number }> = {};
  const famOf = (f: string) => (famStat[f] ??= { fresh: 0, up: 0, down: 0, net: 0 });
  fams.forEach((f) => famOf(f));
  for (const x of fresh) {
    if (len(x.family) < 1) continue;
    const s = famOf(x.family); s.fresh++; if (x.dir === 1) s.up++; if (x.dir === -1) s.down++; s.net += x.dir === 1 ? 1 : x.dir === -1 ? -1 : 0;
  }
  const unreg = Object.keys(famStat).filter((f) => !fams.includes(f));
  if (unreg.length) w(`未預登記的家族只算補充，不能取代預登記家族：${unreg.join("、")}`);
  const insufficient: string[] = [];
  for (const f of fams) {
    const n = famStat[f].fresh;
    if (n >= minPer) continue;
    if (ack.has(f)) { insufficient.push(f); w(`家族「${f}」新鮮指標只有 ${n} 個（已承認證據不足）`); }
    else g(`家族「${f}」新鮮指標只有 ${n} 個 < ${minPer}：補指標，或在 insufficient_ack 寫明為什麼取不到與對結論的影響`);
  }

  // 衝突：與多數方向相反的家族、內部矛盾的家族，都要被解釋
  const cons = arr(b.conflicts);
  cons.forEach((c, i) => {
    const bt = arr(c?.between);
    if (bt.length !== 2 || bt.some((t) => len(t) < 2)) g(`conflicts[${i}]: between 要有 2 個說明（≥2 字）`);
    if (len(c?.explain) < 30) g(`conflicts[${i}]: explain 太短（為什麼方向不同、可能原因，≥30 字）`);
    if (len(c?.resolution) < 15) g(`conflicts[${i}]: resolution 太短（之後用什麼指標裁決，≥15 字）`);
  });
  const conText = cons.map((c) => arr(c?.between).join(" ") + " " + (c?.explain ?? "")).join("\n");
  const total = Object.values(famStat).reduce((a, s) => a + s.net, 0);
  const majority = Math.sign(total);
  for (const [f, s] of Object.entries(famStat)) {
    if (!s.fresh) continue;
    if (s.up && s.down && !conText.includes(f)) g(`家族「${f}」內部同時有支持與反對的指標，但 conflicts 沒有解釋（不能挑著用）`);
    if (majority !== 0 && s.net !== 0 && Math.sign(s.net) === -majority && !conText.includes(f)) g(`家族「${f}」的方向與整體多數相反，但 conflicts 沒有解釋它`);
  }

  // 情境
  const sc = arr(b.scenarios);
  if (sc.length < 3) g(`scenarios ${sc.length} < 3（至少 3 個互斥情境）`);
  const freshIds = new Set(fresh.map((x) => x.id));
  const staleIds = new Set(stale.map((x) => x.id));
  let ps = 0, wsum = 0;
  const used = new Set<string>();
  const sids = new Set<string>();
  sc.forEach((s, i) => {
    const tag = `scenarios[${i}]`;
    if (len(s?.id) < 1) g(`${tag}: id 缺`); else if (sids.has(s.id)) g(`${tag}: id 重複`); else sids.add(s.id);
    if (len(s?.name) < 2) g(`${tag}: name 缺`);
    if (len(s?.path) < 15) g(`${tag}: path 太短（這個情境怎麼走，≥15 字）`);
    if (typeof s?.p !== "number" || s.p <= 0 || s.p >= 1) g(`${tag}: p 必須在 0 與 1 之間`);
    if (typeof s?.p_target !== "number" || s.p_target < 0 || s.p_target > 1) g(`${tag}: p_target 必須在 0 到 1`);
    if (typeof s?.p === "number" && typeof s?.p_target === "number") { ps += s.p; wsum += s.p * s.p_target; }
    if (len(s?.refuted_by) < 10) g(`${tag}: refuted_by 缺（什麼觀察會推翻這個情境，≥10 字）`);
    if (arr(s?.support).length < 1) g(`${tag}: support 至少 1 個指標`);
    if (arr(s?.against).length < 1) g(`${tag}: against 至少 1 個指標（每個情境都要面對反面證據）`);
    for (const r of [...arr(s?.support), ...arr(s?.against)]) {
      if (!ids.has(r)) g(`${tag}: 引用不存在的指標 ${r}`);
      else if (staleIds.has(r)) g(`${tag}: 引用了過舊的指標 ${r}`);
      else used.add(r);
    }
  });
  if (sc.length && Math.abs(ps - 1) > 1e-6) g(`情境機率總和 ${ps.toFixed(4)} ≠ 1（情境必須互斥且窮盡）`);
  const unused = fresh.filter((x) => x.dir !== 0 && !used.has(x.id)).map((x) => x.id);
  if (unused.length) w(`有方向的指標沒被任何情境使用（是不是被忽略了？）：${unused.slice(0, 8).join("、")}${unused.length > 8 ? "…" : ""}`);

  // 預登記與最終機率
  const pr = b.prereg ?? {};
  const fin = b.final ?? {};
  const p0 = pr.p0;
  if (typeof p0 !== "number" || p0 < 0 || p0 > 1) g("prereg.p0 必須是 0 到 1");
  if (typeof fin.p0 === "number" && typeof p0 === "number" && Math.abs(fin.p0 - p0) > 1e-9) g("final.p0 與 prereg.p0 不同（行前直覺不能事後改）");
  const upc = arr(pr.up_conditions), dnc = arr(pr.down_conditions);
  const upIds = new Set(upc.map((c: any) => c?.id)), dnIds = new Set(dnc.map((c: any) => c?.id));
  if (upc.length < 1 || dnc.length < 1) g("prereg 要同時有上調與下調條件（取數前寫下，各 ≥1 條）");
  for (const c of [...upc, ...dnc]) if (len(c?.id) < 1 || len(c?.text) < 8) g("prereg 條件要有 id 與說明（≥8 字）");
  const upMet = arr(pr.up_met), dnMet = arr(pr.down_met);
  upMet.forEach((i: string) => { if (!upIds.has(i)) g(`prereg.up_met 的 ${i} 不在 up_conditions`); });
  dnMet.forEach((i: string) => { if (!dnIds.has(i)) g(`prereg.down_met 的 ${i} 不在 down_conditions`); });
  const p1 = fin.p1;
  if (typeof p1 !== "number" || p1 < 0 || p1 > 1) g("final.p1 必須是 0 到 1");
  const weighted = sc.length ? wsum / (ps || 1) : NaN;
  if (typeof p1 === "number" && Number.isFinite(weighted) && Math.abs(p1 - weighted) > 0.015 && len(fin.override_reason) < 20) g(`final.p1 ${p1} 與情境加權 ${weighted.toFixed(3)} 差 >0.015，要寫 override_reason（≥20 字）或改成一致`);
  if (typeof p1 === "number" && typeof p0 === "number" && Math.abs(p1 - p0) >= 0.03) {
    const down = p1 < p0;
    if (down && (dnMet.length < 1 || upMet.length > dnMet.length)) g("p1 比 p0 低，但沒有追溯到預登記的下調條件（或上調條件更多）");
    if (!down && (upMet.length < 1 || dnMet.length > upMet.length)) g("p1 比 p0 高，但沒有追溯到預登記的上調條件（或下調條件更多）");
  }

  // 信心：由證據組成決定
  const official = fresh.filter((x) => x.stype === "official" || x.stype === "research").length;
  const share = fresh.length ? official / fresh.length : 0;
  const nMissing = arr(b.missing).filter((m: any) => len(m) > 0).length;
  decisionProblems(b.decision, g, "decision", typeof b.final?.p1 === "number" ? b.final.p1 : undefined);
  if (!CONF.has(fin.confidence)) g("final.confidence 必須是 高|中|低");
  else {
    if (fin.confidence === "高" && !(share >= 0.5 && nMissing <= 2 && insufficient.length === 0)) g(`信心「高」需要官方／研究指標占比 ≥50%（現在 ${(share * 100).toFixed(0)}%）、缺漏 ≤2 項（現在 ${nMissing}）、沒有證據不足的家族`);
    if (fin.confidence === "中" && !(official >= 2 && nMissing <= 6)) g(`信心「中」需要至少 2 個官方／研究指標（現在 ${official}）且缺漏 ≤6 項（現在 ${nMissing}）；否則信心只能是「低」`);
  }
  if (fresh.length && share < 0.2) w(`官方／研究指標只占 ${(share * 100).toFixed(0)}%：多數來自轉述，數字可能有誤差`);
  return {
    ok: gaps.length === 0, gaps, warnings,
    stats: {
      indicators: inds.length, fresh: fresh.length, stale: stale.length, official_share: Math.round(share * 100) / 100,
      missing: nMissing, weighted_p: Number.isFinite(weighted) ? Math.round(weighted * 10000) / 10000 : null,
      families: famStat, insufficient,
    },
  };
}

export function renderBoard(b: any): string {
  const c = checkBoard(b);
  const asOf = parseAsof(b.as_of)!;
  const inds = arr(b.indicators);
  const stale = inds.filter((x) => { const d = parseAsof(x.asof); return d && Math.max(0, Math.round((+asOf - +d) / 86400000)) > FRESH_DAYS[x.freq]; });
  const staleIds = new Set(stale.map((x) => x.id));
  const fresh = inds.filter((x) => !staleIds.has(x.id));
  const fams: string[] = arr(b.required_families);
  const order = [...fams, ...Object.keys(c.stats.families).filter((f) => !fams.includes(f))];
  const L: string[] = [];
  const fin = b.final, pr = b.prereg;
  L.push(`# ${b.question}`);
  L.push(`資料截至 ${b.as_of}。目標：${b.target}。多數數據的口徑與來源見表，**這不是個人化建議**。`);
  L.push("## 結論卡");
  for (const x of decisionLines(b.decision)) L.push(`- ${x}`);
  L.push(`- 機率：行前直覺 ${(pr.p0 * 100).toFixed(0)}% → 看完資料 **${(fin.p1 * 100).toFixed(0)}%**（信心：${fin.confidence}）；情境加權 ${((c.stats.weighted_p ?? 0) * 100).toFixed(1)}%。`);
  L.push(`- 證據組成：${inds.length} 個指標，新鮮 ${fresh.length} 個、過舊排除 ${stale.length} 個；官方／研究占 ${(c.stats.official_share * 100).toFixed(0)}%；缺 ${c.stats.missing} 項。`);
  const up = arr(pr.up_met), dn = arr(pr.down_met);
  const txt = (ids: string[], list: any[]) => ids.map((i) => list.find((x: any) => x.id === i)?.text ?? i).join("；") || "無";
  L.push(`- 預登記條件：下調達成 ${dn.length}／${arr(pr.down_conditions).length}（${txt(dn, pr.down_conditions)}）；上調達成 ${up.length}／${arr(pr.up_conditions).length}（${txt(up, pr.up_conditions)}）。`);
  L.push("- 家族訊號（支持／反對／新鮮數）：" + order.filter((f) => c.stats.families[f]).map((f) => { const s = c.stats.families[f]; return `${f} ${s.up}／${s.down}／${s.fresh}${c.stats.insufficient.includes(f) ? "（證據不足）" : ""}`; }).join("；"));
  L.push("## 指標看板（方向：對「目標」是支持、反對或中性）");
  for (const f of order) {
    const ls = fresh.filter((x) => x.family === f);
    if (!ls.length) { if (fams.includes(f)) L.push(`### ${f}\n（沒有新鮮指標：${(arr(b.insufficient_ack).find((a: any) => a.family === f)?.reason) ?? "未說明"}）`); continue; }
    L.push(`### ${f}${fams.includes(f) ? "" : "（補充，未預登記）"}\n| 指標 | 數值 | 資料日期 | 方向 | 來源（類型） | 備註 |\n|---|---|---|---|---|---|`);
    for (const x of ls) L.push(`| ${x.name} | ${x.value} | ${x.asof}（${FREQ_NAME[x.freq]}） | ${DIRS[String(x.dir)]} | ${x.source}（${STYPES[x.stype]}） | ${x.note ?? ""} |`);
  }
  if (stale.length) L.push(`### 過舊、未計入\n${stale.map((x) => `- ${x.name}（${x.asof}）`).join("\n")}`);
  L.push("## 指標之間的衝突與判讀\n" + (arr(b.conflicts).map((x: any) => `- **${x.between[0]} vs ${x.between[1]}**：${x.explain} → 裁決指標：${x.resolution}`).join("\n") || "（無）"));
  L.push("## 互斥情境\n| 情境 | 機率 | 該情境下目標發生 | 路徑 | 什麼會推翻它 |\n|---|---|---|---|---|");
  for (const s of arr(b.scenarios)) L.push(`| ${s.id} ${s.name} | ${(s.p * 100).toFixed(0)}% | ${(s.p_target * 100).toFixed(0)}% | ${s.path} | ${s.refuted_by} |`);
  L.push("各情境內的條件機率是判斷，不是統計估計。");
  L.push("## 沒有取到的資料\n" + (arr(b.missing).join("、") || "（無）"));
  L.push("## 資料限制（自動產生）");
  if (c.stats.official_share < 0.5) L.push(`- 官方／研究指標占比 ${(c.stats.official_share * 100).toFixed(0)}%，其餘是轉述或評論；轉述可能有誤。`);
  if (c.stats.missing) L.push(`- 缺 ${c.stats.missing} 項指標，結論要把這些缺口視為未檢驗。`);
  if (c.stats.insufficient.length) L.push(`- 證據不足的家族：${c.stats.insufficient.join("、")}。`);
  if (stale.length) L.push(`- ${stale.length} 個指標過舊，已排除。`);
  if (c.warnings.length) L.push(...c.warnings.map((x) => `- ${x}`));
  L.push("## 下一步\n1. 用 --forecast-template 把家族整理成因素（≥4 家族、正反各 ≥2），--forecast-seal 封存機率，到期用 --forecast-resolve 結算。\n2. 用 --brief-template 寫成可執行的決策簡報（規則的門檻用本表的指標）。");
  return L.join("\n");
}

export function cmdBoardTemplate() {
  console.log(
    JSON.stringify(
      {
        template: BOARD_TEMPLATE,
        flow: [
          "1. 取數前先寫 prereg（p0、上調／下調條件各 ≥1 條）與 required_families，並用 sha256sum 留底；之後不能增刪家族來挑故事",
          "2. 取數（WebSearch／WebFetch）：每個指標記數值、資料所屬期間、來源類型；搜尋結果常混有舊年份版本，要核對年份；轉述就寫轉述者",
          "3. 每個家族要有足夠的新鮮指標；取不到就放 missing，或在 insufficient_ack 承認證據不足",
          "4. 寫 conflicts：家族內互相矛盾的、與整體多數相反的家族，都要解釋，並寫之後用什麼指標裁決",
          "5. 寫 ≥3 個互斥情境（機率總和 1），各自有支持與反對的指標、推翻條件；final.p1 取情境加權",
          "6. --board-check --file b.json 補到 ok:true；--board-render --file b.json 取得看板",
          "7. 接著用 --forecast-* 封存機率、--brief-* 寫決策；指標不足時不要改走簡單流程：把缺口寫進 missing／insufficient_ack，並降低信心",
        ],
      },
      null,
      1,
    ),
  );
}
export function cmdBoardCheck() {
  console.log(JSON.stringify(checkBoard(readB()), null, 1));
}
export function cmdBoardRender() {
  const b = readB();
  const c = checkBoard(b);
  if (!c.ok) die("E123", "看板未通過檢查，不能產生輸出：" + c.gaps.slice(0, 3).join("；"));
  console.log(renderBoard(b));
}
