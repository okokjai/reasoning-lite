// cli_core.ts — 共用層：型別、常數、錯誤、狀態讀寫（load/save/ev）、參數（arg/need）與多組指令共用的小工具。其他模組只依賴這裡。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, writeFileSync, existsSync, renameSync } from "fs";
import { createHash } from "crypto";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

export const __dirname = dirname(fileURLToPath(import.meta.url));
export const STATE = process.env.LITE_STATE_FILE || join(__dirname, ".lite_state.json");
export const PAGES = join(dirname(STATE), ".lite_pages");
export const OFF = new Set(
  (process.env.LITE_GATES_OFF || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
export const on = (g: string) => !OFF.has(g);
export const QUOTE_MIN = 8;
export const TIERS_FILE = process.env.LITE_TIERS_FILE || join(__dirname, "tiers.json");

export type Phase = "ROUTED" | "COMMITTED" | "CAPTURING" | "AUDITED" | "FINISHED";
export type Route = "open"; // A60：簡單路線（closed／medium）已移除
export interface Hyp {
  min_n?: number;
  kind?: string;
  id: string;
  text: string;
  falsify_if: string;
  status?: "selected" | "rejected";
  flip_if?: string;
  is_rival_explanation?: boolean;
}
export interface Claim {
  id: string;
  text: string;
  class: "C3" | "C4" | "C5";
  key?: boolean;
  time_sensitive?: boolean;
  max_age_days?: number;
  tier?: 1 | 2 | 3 | 4;
  source?: string;
  domain?: string;
  date?: string;
  quote?: string;
  fetched?: boolean;
  fetched_by?: "program" | "caller";
  page_sha256?: string;
  final_url?: string;
  single_source?: boolean;
  negative_query?: string;
  negative_finding?: string;
  bar?: string;
  data_group?: string;
  null_claim?: boolean;
  min_detectable?: number;
  sealed?: boolean;
  own_test?: boolean;
}
export interface Registry {
  hypotheses: Hyp[];
  claims: Claim[];
  unlisted_failure_mode: string;
  empirical?: boolean;
  preflight?: Record<string, string>;
  explore?: {
    dimensions: string[];
    min_rival_kinds?: number;
    min_implications?: number;
    deep?: boolean;
    family_alpha?: number;
    min_lenses?: number;
  };
}
export interface State {
  schema: 1;
  question: string;
  route: Route;
  phase: Phase;
  commitHash?: string;
  registry?: Registry;
  fetches: number;
  terminal?: string;
  auditOk?: boolean;
  computes?: Record<string, Record<string, number>>;
  assumed?: Record<string, boolean>;
  unverified?: number;
  tiersHash?: string;
  exprs?: Record<string, Record<string, string>>;
  errStreak?: number;
  finals?: Record<string, { result: string; ts: string; p?: number }>;
  powers?: Record<string, { planted: number; rate: number }>;
  rounds?: number;
  angles?: {
    id: string;
    dim: string;
    text: string;
    status: "tested" | "untested" | "blocked";
    result?: string;
    reason?: string;
    plan?: string;
    legacy?: string;
    spawn?: string;
    lens?: string;
  }[];
  implications?: {
    id: string;
    hyp: string;
    text: string;
    how: string;
    status: "tested" | "untested";
    result?: string;
    spawn?: string;
  }[];
  surprises?: { id: string; text: string; follow?: string }[];
}

export class LiteError extends Error {
  constructor(
    public code: string,
    msg: string,
  ) {
    super(msg);
  }
}
// 找不到檔案：說清楚路徑、目前所在目錄，並提示下一步（A54：冷啟動時最常見的卡點）
export function noFile(p: string, hint = "先用對應的 --…-template 產生範本存成檔案，再把檔名傳給 --file"): never {
  return die("E02", `找不到檔案：${p}（目前所在目錄 ${process.cwd()}）。${hint}`);
}
export function die(code: string, msg: string): never {
  throw new LiteError(code, msg);
}
export const lockHash = (r: Registry) => {
  const hy = r.hypotheses.map((h) => [h.id, h.falsify_if]);
  const fr = r.claims
    .filter((c) => c.time_sensitive !== undefined || c.max_age_days !== undefined)
    .map((c) => [c.id, c.time_sensitive ?? null, c.max_age_days ?? null]);
  if (r.empirical) {
    const em = [
      r.hypotheses.map((h) => [h.id, h.min_n ?? null, h.kind ?? null]),
      r.explore
        ? [
            r.explore.dimensions,
            r.explore.min_rival_kinds ?? null,
            r.explore.min_implications ?? null,
            r.explore.deep ?? null,
            r.explore.family_alpha ?? null,
            r.explore.min_lenses ?? null,
          ]
        : null,
      r.explore?.deep ? [r.preflight ?? null, r.claims.map((c) => c.data_group ?? null)] : null,
      r.claims.map((c) => [
        c.id,
        c.bar ?? null,
        c.null_claim ?? null,
        c.min_detectable ?? null,
        c.sealed ?? null,
        c.own_test ?? null,
      ]),
    ];
    return createHash("sha256")
      .update(JSON.stringify([fr.length ? [hy, fr] : hy, em]))
      .digest("hex")
      .slice(0, 12);
  } // empirical: bar/min_n/min_detectable are locked too
  return createHash("sha256")
    .update(JSON.stringify(fr.length ? [hy, fr] : hy))
    .digest("hex")
    .slice(0, 12); // no freshness fields => same hash as before
};
export const LENSES: Record<string, string> = {
  target_noise: "目標噪音審計：預測目標本身是否充滿隨機噪音？事件怎麼定義、有多少、是否重疊？",
  leakage: "洩漏與時間對齊：有沒有用到未來資訊、時間戳錯位、事後挑選？",
  decompose: "訊號分解：資訊來自哪一層（跨截面或時間序列、市場層級或個別）？拆開後還成立嗎？",
  regime: "分階段：牛市、熊市、不同年份是否一致？在哪個階段失效？",
  randomize: "隨機化對照：把訊號打亂或隨機位移後結果還在嗎？（排除「單純降低曝險」之類的替代解釋）",
  cost: "成本與執行：加上成本、滑價、延遲後還成立嗎？",
  eff_n: "有效樣本：重疊與相關之後，獨立事件到底有多少？",
  power: "偵測力：植入已知大小的效應，流程偵測得到嗎？沒偵測到是不存在還是看不見？",
  rival: "對立解釋：有沒有更簡單的解釋（偶然、基線、倖存者偏差、反向因果）？",
  holdout: "封存檢驗：在從未用於選擇的資料上只跑一次，還成立嗎？",
  scale: "尺度與校準：效應有多大、機率是否校準、不確定度多少？",
  usage: "使用方式：同一訊號換成預測、濾網、排序，哪個真的有用？",
};
export const LENS_HINT: Record<string, RegExp> = {
  target_noise: /目標|事件|噪音|標籤|定義/,
  leakage: /洩漏|未來|對齊|時間戳|事後/,
  decompose: /分解|截面|時間序列|去均值|拆/,
  regime: /階段|分年|逐年|牛市|熊市|狀態|2022/,
  randomize: /隨機|打亂|位移|置換|對照/,
  cost: /成本|滑價|費用|手續費/,
  eff_n: /有效樣本|非重疊|獨立事件|重疊/,
  power: /偵測力|植入|偵測/,
  rival: /對立|替代|偶然|基準|倖存|相關而非/,
  holdout: /封存|樣本外|未用於選擇|保留期/,
  scale: /校準|不確定|區間|規模|機率/,
  usage: /濾網|排序|預測|曝險|使用方式|持倉/,
};
export const lensOk = (a: { lens?: string; text: string; result?: string; plan?: string }) =>
  !!a.lens && (LENS_HINT[a.lens]?.test(`${a.text} ${a.result ?? ""} ${a.plan ?? ""}`) ?? false);
export const TIME_RE =
  /(最新|目前|現在|现在|現時|當前|今天|今日|近期|最近|本週|本月|今年|價格|股價|牛市|熊市|政策|利率|匯率|latest|current|currently|now|today|recent|price)/i;
export const NUM_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
export const nums = (t: string) => (t.match(NUM_RE) ?? []).map((x) => x.replace(/,/g, ""));
export const norm10 = (x: number) => String(+x.toPrecision(10));
export const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
export const isShort = (n: string) => n.length <= 2 && !n.includes(".");
export const TAG_AFTER = /^[^\d\[\n]{0,6}\[(推斷|記憶|推断|记忆)\]/; // a tag exempts only the number it directly follows
/** Numbers that count as sourced: captured quotes, negative findings, dates, the question itself, and non-assumed compute results. */
export function sourceValues(
  r: Registry | undefined,
  question: string,
  computes?: Record<string, Record<string, number>>,
  assumed?: Record<string, boolean>,
  finals?: Record<string, { result: string }>,
  extra: string[] = [],
): number[] {
  const out: number[] = [];
  const exploreTexts: string[] = extra;
  for (const f of Object.values(finals ?? {})) for (const n of nums(f.result)) out.push(parseFloat(n));
  for (const c of r?.claims ?? [])
    for (const t of [c.quote, c.negative_finding, c.date]) if (t) for (const n of nums(t)) out.push(parseFloat(n));
  for (const t of exploreTexts) for (const n of nums(t)) out.push(parseFloat(n));
  if (r?.empirical) {
    for (const h of r.hypotheses) {
      for (const n of nums(h.falsify_if ?? "")) out.push(parseFloat(n));
      if (h.min_n) out.push(h.min_n);
    }
    for (const c of r.claims) {
      for (const n of nums(c.bar ?? "")) out.push(parseFloat(n));
      if (c.min_detectable) out.push(c.min_detectable);
    }
  } // pre-registered, locked numbers are sourced
  for (const n of nums(question)) out.push(parseFloat(n));
  for (const [l, m] of Object.entries(computes ?? {}))
    if (!assumed?.[l])
      for (const v of Object.values(m)) {
        out.push(v, +v.toFixed(4), +v.toFixed(2));
      }
  return out;
}
export const nowMs = () => (process.env.LITE_NOW ? Date.parse(process.env.LITE_NOW) : Date.now());
/** ok | stale | nodate | undeclared. Declared at commit (locked), judged at finish. */
export function freshness(c: Claim): "ok" | "stale" | "nodate" | "undeclared" {
  if (c.time_sensitive === false) return "ok";
  if (!(typeof c.max_age_days === "number" && c.max_age_days > 0)) return "undeclared";
  const t = c.date ? Date.parse(c.date) : NaN;
  if (isNaN(t)) return "nodate";
  return (nowMs() - t) / 864e5 > c.max_age_days ? "stale" : "ok";
}
export function load(): State {
  if (!existsSync(STATE)) die("E01", "沒有進行中的任務狀態：請先 `--start --question \"你的問題\"`");
  let s: State;
  try {
    s = JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    die("E04", "state file is corrupt (not valid JSON); move it aside or --start --force");
  }
  if ((s as any).route === "closed" || (s as any).route === "medium")
    die("E68", `這個狀態檔是舊版的簡單路線（${(s as any).route}），已不再支援：所有問題都走深度推理。請 --start --question "…" --force 重新開始`);
  if (on("g.lock") && s.registry && s.commitHash && lockHash(s.registry) !== s.commitHash)
    die("E80", "falsify_if or hypothesis ids changed after commit (state file edited?)");
  if (on("g.lock") && s.tiersHash && readTiers().hash !== s.tiersHash)
    die("E82", "tiers whitelist file changed after commit (locked at --commit)");
  return s;
}
export function save(s: State) {
  const t = STATE + ".tmp";
  writeFileSync(t, JSON.stringify(s, null, 1));
  renameSync(t, STATE);
}
export function ev(_s: State, _type: string, _data: any = {}) {
  /* detail goes to the append-only event log written by run() */
}
export function arg(name: string): string | undefined {
  const i = process.argv.indexOf("--" + name);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v !== undefined && v.startsWith("--") ? undefined : v;
}
export function need(name: string): string {
  const v = arg(name);
  if (v === undefined) {
    const cmd = process.argv.find((x) => x.startsWith("--") && x !== "--" + name) ?? "";
    const U: Record<string, string> = {
      "--start": '--start --question "你的問題"',
      "--ideas-discover": "--ideas-discover --csv data.csv --target y",
      "--discover-explain": "--discover-explain --csv data.csv（先跑過 --ideas-discover）",
      "--forecast-check": "--forecast-check --file forecast.json（範本：--forecast-template）",
      "--forecast-score": "--forecast-score --files a.json,b.json [--domain 領域]",
      "--forecast-resolve": "--forecast-resolve --file forecast.json --outcome 0|1",
      "--map-check": "--map-check --file map.json（範本：--map-template）",
      "--map-render": "--map-render --file map.json（需先通過 --map-check）",
      "--brief-check": "--brief-check --file brief.json（範本：--brief-template）",
      "--brief-render": "--brief-render --file brief.json（需先通過 --brief-check）",
      "--intake-template": "--intake-template（先問再答：先看格式）",
      "--intake-check": "--intake-check --file intake.json",
      "--intake-render": "--intake-render --file intake.json（需先通過 --intake-check）",
      "--intake-apply": "--intake-apply --file intake.json --brief b.json [--out b2.json]（把答案或預設假設寫進簡報的 intake 欄位）",
      "--version": "--version（程式版本與各檔案的 schema 版本）",
      "--migrate": "--migrate --file old.json [--out new.json]（舊檔升級；不覆蓋原檔、不捏造欄位）",
      "--selfcheck": "--selfcheck（出貨自檢：檔案齊全、MANIFEST 雜湊相符）",
      "--decision-log": "--decision-log --file b.json --review-on YYYY-MM-DD（簡報要先通過 --brief-check）",
      "--decision-due": "--decision-due [--today YYYY-MM-DD]（列出到期要複查的決策）",
      "--decision-close": "--decision-close --id <id> --followed yes|no|partly --result better|same|worse|unknown",
      "--decision-report": "--decision-report（按信心統計實際結果；樣本小時只是計數）",
      "--brief-sensitivity": "--brief-sensitivity --file b.json（規則＋讀者資料 → 會選什麼；哪個指標一翻、建議就變）",
      "--decision-mix": "--decision-mix --files a.json,b.json,…（簡報檔；看建議類型與第一步是否過度集中）",
      "--answer-check": "--answer-check --file a.json（範本：--answer-template）",
      "--answer-render": "--answer-render --file a.json（需先通過 --answer-check）",
      "--ideas-report": "--ideas-report [--file run.json]（先 --ideas-run-csv；run.json 是它的輸出）",
      "--board-check": "--board-check --file b.json（範本：--board-template）",
      "--board-render": "--board-render --file b.json（需先通過 --board-check）",
      "--ideas-run-csv": "--ideas-run-csv --csv data.csv --target y [--domain 領域]",
      "--ledger-add": "--ledger-add --domain 領域 [--trial t1]",
    };
    die("E02", `missing --${name}${cmd && U[cmd] ? `。用法：${U[cmd]}` : cmd ? `（指令 ${cmd}；完整流程見 SKILL.md）` : ""}`);
  }
  return v;
}
// ---- source tiers: decided by the whitelist file, never by the caller. Unlisted => Tier 3. ----
export function readTiers(): { map: Record<string, number>; hash: string } {
  if (!existsSync(TIERS_FILE)) return { map: {}, hash: "none" };
  const raw = readFileSync(TIERS_FILE, "utf8");
  let d: any;
  try {
    d = JSON.parse(raw);
  } catch {
    die("E83", `tiers file is not valid JSON: ${TIERS_FILE}`);
  }
  const map: Record<string, number> = {};
  for (const [k, v] of Object.entries(d?.domains ?? {})) {
    if (![1, 2, 3, 4].includes(v as number)) die("E83", `tiers file: ${k} must map to 1-4`);
    map[k.toLowerCase()] = v as number;
  }
  return {
    map,
    hash: createHash("sha256")
      .update(JSON.stringify(Object.entries(map).sort()))
      .digest("hex")
      .slice(0, 12),
  };
}

export function snapshotVerify(manifest: string): { errs: string[]; bound?: any } {
  // freeze binding: manifest schema + sha256 of every listed data file (paths relative to the manifest)
  const errs: string[] = [];
  if (!existsSync(manifest)) return { errs: [`E_SNAPSHOT_MISSING ${manifest}`] };
  let m: any;
  try {
    m = JSON.parse(readFileSync(manifest, "utf8"));
  } catch {
    return { errs: ["E_SNAPSHOT_BAD_JSON"] };
  }
  for (const k of ["schema_version", "mcp", "data", "costs"])
    if (m[k] === undefined) errs.push(`E_SCHEMA_MISSING_FIELD ${k}`);
  for (const k of ["name", "version", "interface_hash"])
    if (m.mcp && m.mcp[k] === undefined) errs.push(`E_SCHEMA_MISSING_FIELD mcp.${k}`);
  for (const k of ["n_days", "first_day", "last_day", "tz", "files"])
    if (m.data && m.data[k] === undefined) errs.push(`E_SCHEMA_MISSING_FIELD data.${k}`);
  if (m.data?.tz && m.data.tz !== "UTC") errs.push("E_TZ expected UTC");
  const dir = manifest.includes("/") ? manifest.slice(0, manifest.lastIndexOf("/")) : ".";
  for (const [f, h] of Object.entries(m.data?.files ?? {})) {
    const p = `${dir}/${f}`;
    if (!existsSync(p)) {
      errs.push(`E_DATA_FILE_MISSING ${f}`);
      continue;
    }
    if (createHash("sha256").update(readFileSync(p)).digest("hex") !== h) errs.push(`E_HASH_MISMATCH ${f}`);
  }
  if (errs.length) return { errs };
  return {
    errs,
    bound: {
      manifest,
      manifest_sha: createHash("sha256").update(readFileSync(manifest)).digest("hex").slice(0, 16),
      mcp_version: m.mcp.version,
      interface_hash: m.mcp.interface_hash,
      n_days: m.data.n_days,
    },
  };
}
// ---- v2: insight assist (discovery phase only; frozen before OOS/sealed; afterwards validation only) ----
export interface IdeaTest {
  metric: "conf_corr" | "abs_conf_corr" | "conf_signed" | "oos_corr";
  op: ">=" | "<=" | ">" | "<";
  value: number;
  h?: number;
}
export interface Idea {
  confidence?: number;
  rule?: string;
  sign?: number;
  rivalvar?: string;
  deeptest?: { impl: boolean; rival: boolean; ts: string; ladder?: number; tier?: string; explained_by?: string };
  form?: string;
  vars?: string;
  implvar?: string;
  impldir?: string;
  countervar?: string;
  rival?: string;
  effect?: number;
  nsub?: number;
  screen?: { pass: boolean; rho: number };
  implication?: string;
  mechanism?: string;
  condition?: string;
  counter?: string;
  parent?: string;
  round?: number;
  diag?: { cause: string; next: string; ts: string };
  family?: string;
  lens?: string;
  candidate?: boolean;
  id: string;
  source: "rule" | "data-obs" | "literature" | "llm" | "payoff";
  reason: string;
  expect: string;
  verify: string;
  recipe?: any;
  test?: IdeaTest;
  ref?: string;
  ts: string;
  status?: "confirmed" | "refuted" | "inconclusive";
  result?: string;
}
export const ideaCore = (i: Idea) =>
  ideaCore0(i).concat(
    i.family ? ["fam:" + i.family] : [],
    i.mechanism ? ["mech:" + i.mechanism] : [],
    i.condition ? ["cond:" + i.condition] : [],
    i.counter ? ["ctr:" + i.counter] : [],
    i.parent ? ["par:" + i.parent] : [],
    i.implication ? ["imp:" + i.implication] : [],
    i.effect !== undefined ? ["eff:" + i.effect] : [],
    i.form ? ["form:" + i.form] : [],
    i.vars ? ["vars:" + i.vars] : [],
    i.implvar ? ["iv:" + i.implvar] : [],
    i.countervar ? ["cv:" + i.countervar] : [],
    i.rival ? ["rv:" + i.rival] : [],
    i.rivalvar ? ["rvv:" + i.rivalvar] : [],
    i.rule ? ["rule:" + i.rule] : [],
    i.confidence !== undefined ? ["conf:" + i.confidence] : [],
    i.sign !== undefined ? ["sg:" + i.sign] : [],
    i.nsub !== undefined ? ["nsub:" + i.nsub] : [],
  );
export const ideaCore0 = (i: Idea) =>
  i.lens
    ? [i.id, i.source, i.reason, i.expect, i.verify, i.recipe ?? null, i.ref ?? null, i.test ?? null, i.lens]
    : i.test
      ? [i.id, i.source, i.reason, i.expect, i.verify, i.recipe ?? null, i.ref ?? null, i.test]
      : [i.id, i.source, i.reason, i.expect, i.verify, i.recipe ?? null, i.ref ?? null];
export const ideasHash = (xs: Idea[]) =>
  createHash("sha256")
    .update(JSON.stringify(xs.map(ideaCore)))
    .digest("hex")
    .slice(0, 12);
export const IDEA_FORMS = [
  "single",
  "threshold",
  "interaction",
  "ratio",
  "change",
  "lag",
  "regime",
  "nonlinear",
  "cross",
  "event",
  "other",
];
export const vset = (t?: string) =>
  new Set(
    (t ?? "")
      .split(/[,，、]/)
      .map((x) => x.trim())
      .filter(Boolean),
  );
export function ideaAuditFails(s: any, text: string): string[] {
  const xs: Idea[] = s.ideas ?? [];
  if (!xs.length) return [];
  const f: string[] = [];
  if (!s.ideasFrozen) f.push("ideas exist but were never frozen (--ideas-freeze before OOS/sealed validation)");
  else if (ideasHash(xs) !== s.ideasFrozen.hash) f.push("idea list changed after the freeze (state edited?)");
  if (!new RegExp(`想法\\s*${xs.length}\\s*個`).test(text))
    f.push(`report must state the idea count ("想法 ${xs.length} 個")`);
  const open = xs.filter((i) => !i.status);
  if (open.length && !open.every((i) => new RegExp(`未驗證想法[^\\n]*${i.id}`).test(text)))
    f.push(
      `ideas without a validation result must be listed in the report as "未驗證想法 ${open.map((i) => i.id).join(" ")}"`,
    );
  return f;
}

export function trialsOf(s: State): number {
  return (
    (s.angles ?? []).filter((a) => a.status === "tested").length +
    (s.implications ?? []).filter((i) => i.status === "tested").length
  );
}
export function agendaOf(s: State) {
  const dims = s.registry?.explore?.dimensions ?? [];
  const A = s.angles ?? [];
  const untestedDims = dims.filter((d) => {
    const a = A.filter((x) => x.dim === d);
    return !a.some((x) => x.status === "tested") && !(a.length > 0 && a.every((x) => x.status === "blocked"));
  });
  const untestedAngles = A.filter((x) => x.status === "untested").map((x) => `${x.id}[${x.dim}] ${x.text}`);
  const untestedImpl = (s.implications ?? [])
    .filter((x) => x.status === "untested")
    .map((x) => `${x.id}(${x.hyp}) ${x.text} | how: ${x.how}`);
  const openSurprises = (s.surprises ?? []).filter((x) => !x.follow).map((x) => x.id);
  const usedLenses = [
    ...new Set((s.angles ?? []).filter((x) => x.status === "tested" && lensOk(x)).map((x) => x.lens as string)),
  ];
  const unusedLenses = Object.keys(LENSES).filter((k) => !usedLenses.includes(k));
  return {
    usedLenses,
    unusedLenses,
    untestedDims,
    untestedAngles,
    untestedImpl,
    openSurprises,
    total: untestedDims.length + untestedAngles.length + untestedImpl.length + openSurprises.length,
  };
}

// ---- M9: whitelist arithmetic (no eval). Grammar: + - * / ^ ( ) numbers, unary minus. ----
export function calc(expr: string): number {
  if (!/^[0-9+\-*/^().eE\s]+$/.test(expr))
    die("E61", "expression has characters outside the whitelist [0-9 + - * / ^ ( ) . e]");
  let i = 0;
  const src = expr.replace(/\s+/g, "");
  const peek = () => src[i];
  function num(): number {
    const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (!m) die("E62", `number expected at ${i}`);
    i += m[0].length;
    return parseFloat(m[0]);
  }
  function atom(): number {
    if (peek() === "(") {
      i++;
      const v = add();
      if (peek() !== ")") die("E62", "missing )");
      i++;
      return v;
    }
    if (peek() === "-") {
      i++;
      return -atom();
    }
    if (peek() === "+") {
      i++;
      return atom();
    }
    return num();
  }
  function pow(): number {
    const b = atom();
    if (peek() === "^") {
      i++;
      return Math.pow(b, pow());
    }
    return b;
  }
  function mul(): number {
    let v = pow();
    while (peek() === "*" || peek() === "/") {
      const o = src[i++];
      const r = pow();
      if (o === "/" && r === 0) die("E63", "division by zero");
      v = o === "*" ? v * r : v / r;
    }
    return v;
  }
  function add(): number {
    let v = mul();
    while (peek() === "+" || peek() === "-") {
      const o = src[i++];
      const r = mul();
      v = o === "+" ? v + r : v - r;
    }
    return v;
  }
  const v = add();
  if (i !== src.length) die("E62", `unexpected '${src[i]}' at ${i}`);
  if (!Number.isFinite(v)) die("E63", "non-finite result");
  return v;
}
export function peekState(): State | null {
  try {
    return existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
  } catch {
    return null;
  }
}
export const LOCK = STATE + ".lock";
/** 模板指令輸出是 {"template": {...}, ...}；直接存成檔案再填也能用：只有這一種外殼會被拆開 */
export function unwrapTpl(m: any): any {
  if (m && typeof m === "object" && !Array.isArray(m) && m.template && typeof m.template === "object" && !Array.isArray(m.template) && !("question" in m) && !("schema_version" in m)) return m.template;
  return m;
}

/** A62：機器指令的結論卡（輸出 JSON 的 card 欄位，與人讀輸出同一個版面）。 */
export const cardText = (lines: Array<string | false | null | undefined>): string =>
  `## 結論卡\n${lines.filter((x): x is string => !!x).map((x) => `- ${x}`).join("\n")}`;
