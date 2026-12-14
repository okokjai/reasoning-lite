// cli_flow.ts — 流程控制與完整性指令：--start/--abort/--batch/--finish/--gate/--metrics/--fingerprint/--lenses/--snapshot-check。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, existsSync, rmSync } from "fs";
import { createHash } from "crypto";
import { spawnSync } from "child_process";
import { join, dirname } from "path";
import { shouldInject } from "./router-heuristics.ts";
import { cardText, LENSES, PAGES, STATE, TIME_RE, agendaOf, arg, calc, die, ev, freshness, lensOk, load, need, on, peekState, save, snapshotVerify } from "./cli_core.ts";
import type { Claim, Route, State } from "./cli_core.ts";

export const EVENTS = process.env.LITE_EVENTS_FILE || join(dirname(STATE), ".lite_events.jsonl");
const freshOk = (c: Claim) => {
  const f = freshness(c);
  return f === "ok" || (f === "undeclared" && !on("g.fresh"));
};
// A60：簡單路線（closed 雙算、medium 直接答）已移除——任何問題都走深度推理，沒有「簡單題」例外。
export function route(_q: string): Route {
  return "open";
}

const DATA_RE = /(\.csv|\bcsv\b|表格|資料檔|資料集|dataset|spreadsheet|xlsx|資料表)/i;
const IDEA_RE = /(想法|假設|驅動因素|驅動|哪些因素|什麼因素|找出.*規律|\bideas?\b|hypothes|drivers?)/i;
const IND_RE = /通膨|通脹|CPI|PPI|失業率|失業救濟|初領|M2|利差|殖利率|非農|PMI|聯準會|GDP/gi;
const CORP_RE = /公司|營收|業績|產品|門市|店|我們|我的|團隊|部門/;
const MACROCTX_RE = /總經|宏觀|經濟|景氣|美國|全球|歐元區|GDP|聯準會/;
/** 總經題：至少 2 個不同的總經指標，或明確的總經詞；「公司營收衰退」這類不算 */
function isMacro(q: string): boolean {
  const hits = new Set((q.match(IND_RE) ?? []).map((x) => x.toUpperCase()));
  if (hits.size >= 2) return true;
  if (!MACRO_RE.test(q)) return false;
  return !(CORP_RE.test(q) && !MACROCTX_RE.test(q));
}
const DECISION_STRICT = /要不要|該不該|應不應該|應該|值得|選哪|怎麼辦|如何決定|怎麼規劃|如何規劃|怎麼準備|怎麼做|如何做|should i|whether|which one/i;
const DECISION_RE = /要不要|該不該|應不應該|應該|是否|值得|選哪|選擇|還是|怎麼辦|如何決定|怎麼規劃|如何規劃|怎麼準備|怎麼做|如何做|should i|whether|which one/i;
const EXPLAIN_RE = /為什麼|為何|原因|怎麼會|如何解釋|why |what causes/i;
const MACRO_RE = /宏觀|總經|經濟數據|經濟指標|景氣循環|recession|macro|多項指標|多個指標|幾十個指標|指標整合|(經濟|景氣|總體|美國|全球|歐元區|GDP).{0,12}衰退|衰退.{0,12}(機率|風險|預測)/i;
const FORECAST_LOOSE = /會(漲|跌|上漲|下跌|升值|貶值|升息|降息|贏|輸|奪冠|獲勝|當選|通過|超過|成長|衰退|倒閉|嚴重)|(升值|貶值|上漲|下跌|漲|跌)還是|還是(升值|貶值|上漲|下跌|漲|跌)|誰會(贏|奪冠|勝|當選|獲勝)/;
const FORECAST_RE0 = /機率有多|多大可能|會不會|是否會|是否將|會否|機率|可能性|能否|預測|預期|將會|will |probability|odds|chance|likely|forecast|predict|by (20\d\d|end of)/i;
/** 單一入口：不建立狀態，只告訴你這題該走哪條流程與下一步指令。 */
export function cmdGo() {
  const q = arg("question") ?? "";
  const forced = arg("flow");
  let flow: string;
  if (forced) {
    if (!["data", "forecast", "map", "brief", "answer", "board"].includes(forced)) die("E67", "--flow 只能是 data | forecast | board | brief | answer | map");
    flow = forced;
  } else if (process.argv.includes("--csv") || DATA_RE.test(q)) flow = "data";
  else if (isMacro(q)) flow = "board";
  else if (FORECAST_RE0.test(q) || (FORECAST_LOOSE.test(q) && !EXPLAIN_RE.test(q) && !DECISION_STRICT.test(q))) flow = "forecast";
  else if (process.argv.includes("--deep")) flow = "map";
  else if (process.argv.includes("--explain-only") || (EXPLAIN_RE.test(q) && !DECISION_RE.test(q))) flow = "answer";
  else flow = "brief";
  const FLOWS: Record<string, { name: string; when: string; steps: string[] }> = {
    data: { name: "資料表的想法驗證／探索", when: "你有 CSV，要找規律或驗證想法", steps: ["--start --question \"…\"", "--inventory data.csv", "--ideas-template → 寫想法 JSON → --ideas-import → --ideas-quality → --ideas-freeze", "--ideas-run-csv --csv data.csv --target y --domain 領域", "或資料驅動：--ideas-discover --csv data.csv --target y，再 --discover-explain 補機制", "把 --ideas-run-csv 的輸出存成 run.json，用 --ideas-report --file run.json 取得看板風格的報告"] },
    forecast: { name: "預測／機率判斷", when: "題目問會不會發生、機率多少、是否超過某門檻", steps: ["--forecast-template → 先寫 question、resolution、p0 → --forecast-seal --file f.json", "找基準率；有門檻題就查目前水準寫 anchor", "列 ≥6 因素（正反各 ≥2），能查就查並標 checked", "--forecast-check --file f.json 補到 ok:true", "結果出來：--forecast-resolve --file f.json --outcome 0|1；多題 --forecast-score --files a.json,b.json --domain 領域"] },
    board: { name: "指標看板（總經／景氣／多因素整合）", when: "要整合十幾到幾十個指標（CPI、PPI、失業、M2、利差…）再得出機率與決策；指標少於 8 個請改用 forecast 或 brief", steps: ["--board-template → 取數前先寫 prereg（p0、上調／下調條件）與 required_families，用 sha256sum 留底", "取數：每個指標記數值、資料所屬期間、來源類型；搜尋結果常混舊年份，要核對", "寫 conflicts（家族內矛盾、與多數相反的家族都要解釋）與 ≥3 個互斥情境", "--board-check --file b.json 補到 ok:true → --board-render --file b.json", "接著 --forecast-* 封存機率、--brief-* 寫成決策"] },
    brief: { name: "決策簡報（沒有資料表的決策／解釋／方案題）", when: "要讓人據此決定與行動；純解釋題也預設轉成決策含義（只要原因分析加 --explain-only）", steps: ["（先問再答）若關鍵資料只有讀者知道、答案會翻轉選擇、查起來不貴：先 --intake-template 擬 2–4 個具體問題，--intake-check 後 --intake-render 給讀者；讀者不回答就用預設假設，答案填回簡報的 intake 欄位", "--brief-template → 先定要做的決定與決策者（沒說就替讀者假設並標明）", "列 ≥3 個選項（含維持現狀），寫優缺點", "能查就查：每筆證據標來源類型、年份、適用範圍；查不到的主張標 from_memory，不丟掉也不假裝查過", "寫判斷規則（可量測條件→選項；沒依據的門檻標 heuristic）、先查什麼與如何翻轉建議、執行步驟、停損、風險與預警、反對意見", "--brief-check --file b.json 補到 ok:true → --brief-render --file b.json 取得簡報"] },
    answer: { name: "解釋題（為什麼／原因）：競爭解釋加決策含義", when: "問原因或機制；先給結論，再給 3–6 個有機制的競爭解釋，最後落到對讀者的含義", steps: ["--answer-template → 先想讀者是誰（沒說就替讀者假設並標明）", "寫 3–6 個跨家族的競爭解釋：每個有機制、反例、可查觀察點、另一個原因", "能查就查：證據標來源類型、年份、適用範圍；查不到的標 from_memory，不丟掉也不假裝查過", "解釋依信心排序；『高』需要強證據", "--answer-check --file a.json 補到 ok:true → --answer-render --file a.json"] },
    map: { name: "想法地圖（--deep：要大量發散時才用；預設不再使用）", when: "解釋、比較、方案、決策，沒有資料表也不是機率題", steps: ["--map-template → 寫 ≥8 想法（≥5 家族、≥4 算子）", "每個想法寫機制鏈、反例、可查觀察點、競爭解釋", "能查就查（checked 要附 evidence 與 evidence_scope）", "對信心最高的 2 個想法做挑戰回合", "--map-check --file m.json 通過後 --map-render --file m.json"] },
  };
  const fl: any = (FLOWS as any)[flow];
  const goCard = cardText([
    `方向：走「${fl.name}」流程（沒有簡單路線，所有問題都走深度推理）`,
    `現在做什麼：${String(fl.steps?.[0] ?? "").slice(0, 120)}`,
    `判斷不對怎麼辦：用 --flow ${Object.keys(FLOWS).filter((k) => k !== flow).join("|")} 指定`,
    `限制：這是依關鍵字的粗略路由，不是理解題意；題目含資料表／機率／總經詞才會走對應流程`,
  ]);
  console.log(JSON.stringify({ card: goCard, flow, ...FLOWS[flow], override: "不同意判斷時用 --flow data|forecast|board|brief|answer|map 指定", other_flows: Object.keys(FLOWS).filter((k) => k !== flow) }, null, 1));
}
export function cmdStart() {
  const q = need("question");
  if (existsSync(STATE) && !peekState() && !process.argv.includes("--force"))
    die("E04", "state file exists but is corrupt; move it aside or pass --force");
  const forced = arg("route") as Route | undefined;
  if (forced !== undefined && forced !== "open")
    die("E67", "簡單路線（closed／medium）已移除：所有問題都走深度推理，--route 只接受 open（或不填）");
  const old = peekState();
  if (old && old.phase !== "FINISHED" && arg("force") === undefined && !process.argv.includes("--force"))
    die("E03", `unfinished session exists (phase ${old.phase}); finish it or pass --force`);
  const s: State = { schema: 1, question: q, route: forced ?? route(q), phase: "ROUTED", fetches: 0 };
  rmSync(PAGES, { recursive: true, force: true });
  ev(s, "start", { route: s.route });
  save(s);
  const hasData = process.argv.includes("--csv") || process.argv.includes("--ideas") || DATA_RE.test(q);
  if (hasData && (process.argv.includes("--ideas") || IDEA_RE.test(q)))
    return console.log(
      JSON.stringify({
        route: s.route,
        mode: "ideas",
        next: "有資料的想法/探索題：--inventory <csv或變數清單> → 寫想法 JSON（--ideas-template）→ --ideas-import → --ideas-quality → --ideas-freeze → --ideas-run-csv；或資料驅動 --ideas-discover，再 --discover-explain 補機制。",
      }),
    );
  const thinkMode = !hasData;
  const FORECAST_RE = /會不會|是否會|是否將|會否|機率|可能性|能否|預測|預期|將會|will |probability|odds|chance|likely|forecast|predict|by (20\d\d|end of)/i;
  const forecastQ = thinkMode && FORECAST_RE.test(q);
  console.log(
    JSON.stringify({
      card: cardText([
        `方向：已建立任務（route=open，深度推理）；${thinkMode ? (forecastQ ? "這是預測題，先封存直覺機率 p0" : "沒有資料的開放題，先做廣深地圖或決策簡報") : "有資料，走資料流程"}`,
        `現在做什麼：${thinkMode ? (forecastQ ? "--forecast-template → --forecast-seal" : "--go --question \"…\" 取得流程步驟") : "--commit registry.json"}`,
        "限制：這只是建立狀態，還沒有任何推理結果",
      ]),
      route: s.route,
      next: "--commit registry.json",
      ...(thinkMode
        ? {
            mode: "think",
            ...(forecastQ
              ? {
                  forecast:
                    "這是預測／判斷題：先下直覺機率 p0 並封存，再找基準率與正反各 ≥2 個因素，查證後才給最終機率。流程：--forecast-template → --forecast-seal --file f.json → 寫地圖並查證 → --forecast-check --file f.json（含公式機率）→ 結果出來 --forecast-resolve／--forecast-score --files a.json,b.json --domain <領域>（寫入帳本，量測地圖有沒有比直覺準）。答案必須同時給 p0、基準率、最終機率與最弱環節。",
                }
              : {}),
            think:
              "沒有資料的開放題，答案前先做可檢查的廣深地圖：--map-template 取得範本 → 寫 ≥8 個想法（≥5 家族、≥4 種創意算子，機器會比對機制文字防換名字）→ 每個想法寫機制鏈、反例、可查觀察點、競爭解釋 → 找互相衝突的想法、淘汰至少一個、寫最弱環節與什麼證據會改變結論 → 能查的去查（標 checked 附證據，沒查的維持 unchecked）→ --map-check --file m.json 通過後 --map-render 取得答案骨架（未查證的想法會被強制揭露為假說）。純閒聊或單一事實查詢不需要。",
            map_flow: ["--map-template", "--map-check --file m.json", "--map-render --file m.json"],
            brief_flow: ["--brief-template", "--brief-check --file b.json", "--brief-render --file b.json"],
            brief_note: "要讓人據此決定與行動時，用 brief_flow（決策簡報）；只要原因分析才用 map_flow",
          }
        : {}),
    }),
  );
}
export function cmdSnapshotCheck() {
  const st = peekState();
  if (!st) die("E10", "沒有進行中的任務狀態：請先 `--start --question \"你的問題\"`");
  const b = (st as any).snapshot;
  if (!b) die("E21", "no data snapshot bound (add registry.snapshot.manifest before --commit)");
  const v = snapshotVerify(b.manifest);
  const bad = [...v.errs];
  if (v.bound && v.bound.manifest_sha !== b.manifest_sha) bad.push("manifest changed since commit");
  if (bad.length) die("E21", `snapshot changed or unreadable since commit: ${bad.join("; ")}`);
  console.log(
    `snapshot OK (mcp ${b.mcp_version}, interface ${b.interface_hash}, ${b.n_days} days, manifest ${b.manifest_sha})`,
  );
}
export function tokenize(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\(["\\])/g, "$1") : m[2]);
  return out;
}
export function cmdBatch() {
  // one call runs a whole session file (one lite.ts command per line). Same gates: every line is a normal invocation in its own process; stops at the first failure.
  const f = need("file");
  if (!existsSync(f)) die("E10", `batch file not found: ${f}`);
  const lines = readFileSync(f, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (!lines.length) die("E19", "batch file has no commands");
  const script = process.argv[1];
  let last = "";
  for (let i = 0; i < lines.length; i++) {
    const tok = tokenize(lines[i]);
    if (tok[0] === "bun") tok.shift();
    if (tok[0]?.endsWith("lite.ts")) tok.shift();
    if (!tok[0]?.startsWith("--") || tok[0] === "--batch") {
      console.log(
        `STEP ${i + 1}/${lines.length} REJECTED: ${lines[i]}  (each line must be a lite.ts command like --angle ...; nested --batch is not allowed)`,
      );
      process.exit(1);
    }
    const r = spawnSync(process.execPath, [script, ...tok], { encoding: "utf8", env: process.env });
    const out = ((r.stdout ?? "") + (r.stderr ?? "")).trim();
    last = out.split("\n").pop() ?? "";
    if (r.status !== 0) {
      console.log(
        `STEP ${i + 1}/${lines.length} FAILED: ${lines[i]}\n${out}\n(fix this line and run --batch again from a fresh --start; ${i} earlier step(s) succeeded)`,
      );
      process.exit(1);
    }
    if (process.argv.includes("--verbose")) console.log(`[${i + 1}/${lines.length}] ${tok[0]} -> ${last}`);
  }
  console.log(`BATCH OK ${lines.length} steps; last: ${last}`);
}
export function cmdFingerprint() {
  // anchor the state outside the file: store this hash elsewhere (note, email); a later mismatch proves the file changed
  const st = peekState();
  if (!st) die("E10", "沒有進行中的任務狀態：請先 `--start --question \"你的問題\"`");
  const h = createHash("sha256").update(JSON.stringify(st)).digest("hex").slice(0, 16);
  const ex = arg("expect");
  if (ex !== undefined && ex !== h)
    die("E99", `state fingerprint ${h} != expected ${ex}: the state changed since it was anchored`);
  console.log(
    ex !== undefined
      ? `fingerprint matches (${h})`
      : `fingerprint ${h}  (store it outside this folder; check later with --fingerprint --expect ${h})`,
  );
}
export function cmdLenses() {
  const s = peekState();
  const used = new Set((s?.angles ?? []).filter((a) => a.status === "tested" && lensOk(a)).map((a) => a.lens));
  console.log(
    JSON.stringify(
      Object.entries(LENSES).map(([k, q]) => ({ lens: k, used: used.has(k), question: q })),
      null,
      1,
    ),
  );
}
export function cmdGate() {
  const msgs = JSON.parse(readFileSync(need("messages"), "utf8"));
  const r = shouldInject(msgs);
  console.log(JSON.stringify(r));
}
export function cmdMetrics() {
  if (!existsSync(EVENTS)) die("E70", "no event log");
  const rows = readFileSync(EVENTS, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const codes: Record<string, number> = {},
    byEvent: Record<string, { ok: number; fail: number }> = {};
  const terminals: Record<string, number> = {};
  for (const r of rows) {
    (byEvent[r.event] ??= { ok: 0, fail: 0 })[r.ok ? "ok" : "fail"]++;
    if (r.code) codes[r.code] = (codes[r.code] ?? 0) + 1;
    if (r.terminal) terminals[r.terminal] = (terminals[r.terminal] ?? 0) + 1;
  }
  const cap = byEvent["--capture"];
  const fakeQuoteRate = cap ? (codes["E25"] ?? 0) / (cap.ok + cap.fail) : null;
  console.log(
    JSON.stringify(
      {
        events: rows.length,
        byEvent,
        errorCodes: codes,
        terminals,
        fakeQuoteRate,
        gatesOffSeen: [...new Set(rows.flatMap((r) => r.gatesOff ?? []))],
      },
      null,
      1,
    ),
  );
}

export function cmdAbort() {
  const s = load();
  if (s.phase === "FINISHED") die("E60", "already finished");
  s.terminal = "ABORTED";
  s.phase = "FINISHED";
  save(s);
  console.log("ABORTED (reason: " + (arg("reason") ?? "none") + ")");
}

export function cmdFinish() {
  const s = load();
  if (s.phase !== "AUDITED") die("E50", `run --audit first (phase ${s.phase})`);
  const keys = (s.registry?.claims ?? []).filter((c) => c.key);
  const keysOk =
    keys.length > 0 &&
    keys.every((c) =>
      c.own_test
        ? !!s.finals?.[c.id] || !c.sealed
        : c.fetched &&
          (!on("g.programFetch") || c.fetched_by === "program") &&
          (c.tier ?? 3) <= 2 &&
          !c.single_source &&
          freshOk(c),
    );
  s.terminal = !s.auditOk
    ? "UNVERIFIED_REPORT"
    : keysOk && !(s.unverified && s.unverified > 0)
      ? "SUPPORTED"
      : "SUPPORTED_BUT_UNCERTAIN";
  if (s.registry?.explore?.deep && s.terminal === "SUPPORTED") {
    const gr = new Set<string>();
    for (const c of s.registry.claims) {
      if (c.own_test && (s.finals?.[c.id] || c.negative_finding)) gr.add(c.data_group ?? c.id);
      else if (c.fetched && (c.tier ?? 3) <= 2) gr.add(c.domain ?? c.id);
    }
    if (gr.size < 2) {
      s.terminal = "SUPPORTED_BUT_UNCERTAIN";
      console.log(
        `NOTE: only ${gr.size} independent evidence group(s); the same data restated is not independent (declare data_group per claim)`,
      );
    }
  }
  s.phase = "FINISHED";
  ev(s, "finish", { terminal: s.terminal });
  save(s);
  console.log(s.terminal);
  if (s.registry?.explore) {
    const g = agendaOf(s);
    if (g.total)
      console.log(`AGENDA_OPEN ${g.total} (run --agenda): the conclusion is bounded by what was not explored`);
  }
}