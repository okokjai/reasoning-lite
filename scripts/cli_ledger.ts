// cli_ledger.ts — 結果學習層指令：帳本、信心校準、探索分配。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, writeFileSync, existsSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import { ledgerReport, calibrateConf, steer, type LedgerEntry } from "./ideas_tools.ts";
import { IDEA_FORMS, __dirname, arg, cardText, die, ev, ideaCore, load, need, save } from "./cli_core.ts";
import type { Idea } from "./cli_core.ts";

const LEDGER = process.env.LITE_LEDGER_FILE || join(__dirname, "lite_ledger.json");
const readLedger = (): LedgerEntry[] => {
  try {
    return JSON.parse(readFileSync(LEDGER, "utf8"));
  } catch {
    return [];
  }
};
export function ledgerAddFromState(s: any, domain: string, trial: string) {
  const es = readLedger();
  let add = 0,
    skip = 0;
  for (const x of (s.ideas ?? []) as Idea[]) {
    if (!x.status || !["confirmed", "refuted", "inconclusive"].includes(x.status)) continue;
    const key =
      createHash("sha256")
        .update(JSON.stringify(ideaCore(x)))
        .digest("hex")
        .slice(0, 12) +
      "|" +
      trial;
    if (es.some((e) => e.domain === domain && e.key === key)) {
      skip++;
      continue;
    }
    es.push({
      domain,
      id: x.id,
      key,
      family: x.family,
      form: x.form,
      confidence: x.confidence,
      effect: x.effect,
      screen: !!x.screen?.pass,
      outcome: x.status === "confirmed" ? 1 : 0,
      status: x.status,
      ts: new Date().toISOString(),
    });
    add++;
  }
  writeFileSync(LEDGER, JSON.stringify(es));
  return { added: add, skipped_duplicates: skip, ledger_total: es.length, ledger: LEDGER };
}
export function ledgerAddRaw(domain: string, items: any[]) {
  const es = readLedger();
  let add = 0, skip = 0;
  for (const x of items) {
    if (es.some((e: any) => e.domain === domain && e.key === x.key)) { skip++; continue; }
    es.push({ domain, ...x, ts: new Date().toISOString() });
    add++;
  }
  writeFileSync(LEDGER, JSON.stringify(es));
  return { added: add, skipped_duplicates: skip, ledger_total: es.length, ledger: LEDGER };
}
/** 同領域帳本的形式先驗（樣本 >= 10 才給），供下一輪排想法優先順序與名額；不改任何檢定門檻。 */
export function domainPrior(domain: string) {
  const es = readLedger().filter((e) => e.domain === domain);
  if (es.length < 10) return { n: es.length, note: "同領域帳本 <10 筆，先驗不足，不採用" };
  return { n: es.length, steer: steer(es, 8, IDEA_FORMS as string[], domain) };
}
export function cmdLedgerAdd() {
  const s: any = load();
  console.log(JSON.stringify(ledgerAddFromState(s, need("domain"), arg("trial") ?? "t1")));
}
export function cmdLedgerReport() {
  const d = arg("domain");
  const es = readLedger().filter((e) => !d || e.domain === d);
  const rep: any = ledgerReport(es);
  console.log(JSON.stringify({ card: cardText([
    `方向：${rep.total === 0 ? "帳本是空的，還沒有任何可學習的紀錄" : `帳本 ${rep.total} 筆、其中確認 ${rep.confirmed} 筆；${rep.confirmed === 0 ? "沒有確認的規律，先別調整任何先驗" : "只能當先驗排序，不降低檢定門檻"}`}`,
    `現在做什麼：${rep.total === 0 ? "跑完資料流程或 --forecast-score --domain 後再看" : "用 --ideas-steer 取得下一輪的名額建議"}`,
    `限制：帳本是自己的歷史，樣本小時只代表自己的習慣`,
  ]), ...rep }));
}
export function cmdConfidenceAdjust() {
  const p = Number(need("p"));
  if (!(p >= 0 && p <= 1)) die("E103", "--p in [0,1]");
  console.log(JSON.stringify({ raw: p, ...calibrateConf(readLedger(), p) }));
}
export function cmdIdeasSteer() {
  const n = Number(arg("n") ?? 8);
  const es = readLedger();
  console.log(JSON.stringify(steer(es, n, IDEA_FORMS as string[], arg("domain"))));
}
export function cmdIdeasCalib() {
  const s: any = load();
  const f = need("file");
  if (!existsSync(f)) die("E103", "calib file not found");
  let j: any;
  try {
    j = JSON.parse(readFileSync(f, "utf8"));
  } catch {
    die("E103", "校準檔不是合法 JSON；請重新用 --ideas-calib 產生");
  }
  const kind = arg("kind") ?? "default";
  const ps: number[] = Array.isArray(j) ? j : (j[kind]?.ps ?? j[kind]);
  if (!Array.isArray(ps) || !ps.every((v: any) => typeof v === "number" && v >= 0 && v <= 1))
    die("E103", "calib needs an array of placebo p-values in [0,1] (or {kind:{ps:[...]}})");
  if (ps.length < 100)
    die(
      "E116",
      `only ${ps.length} placebo p-values; need >= 100 (and >= 1/alpha for the budgeted alpha to be resolvable)`,
    );
  s.calib = {
    kind,
    n: ps.length,
    ps: ps
      .slice()
      .sort((a, b) => a - b)
      .map((v: number) => Number(v.toPrecision(5))),
    ts: new Date().toISOString(),
  };
  ev(s, "ideas-calib", { kind, n: ps.length });
  save(s);
  console.log(
    JSON.stringify({
      kind,
      n: ps.length,
      "placebo_false_positive_at_0.05": Number((ps.filter((v: number) => v < 0.05).length / ps.length).toFixed(3)),
      "at_0.01": Number((ps.filter((v: number) => v < 0.01).length / ps.length).toFixed(3)),
      note: "若假陽性率明顯高於名義值，代表原本的 p 值偏樂觀；請用 --p-calibrate 取得校準後 p",
    }),
  );
}
export function cmdPCalibrate() {
  const s: any = load();
  if (!s.calib) die("E116", "no calibration recorded; run --ideas-calib first");
  const p = Number(need("p"));
  if (!Number.isFinite(p)) die("E103", "--p numeric");
  const c = (s.calib.ps as number[]).filter((v) => v <= p).length;
  console.log(
    JSON.stringify({
      raw_p: p,
      calibrated_p: Number(((1 + c) / (1 + s.calib.n)).toPrecision(4)),
      placebo_n: s.calib.n,
      kind: s.calib.kind,
      note: "校準後 p＝同類型隨機安慰劑特徵得到不大於此 p 的比例；安慰劑數不足時下限為 1/(n+1)",
    }),
  );
}