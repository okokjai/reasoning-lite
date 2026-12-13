// cli_overfit.ts — 策略層過擬合檢驗：--overfit-dsr（Deflated Sharpe）、--overfit-pbo（CSCV）。無狀態，只讀 CSV。
import { readFileSync, existsSync } from "fs";
import { parseCsv } from "./data.ts";
import { deflatedSharpe, minTrackRecord, moments, pbo, sharpe } from "./overfit.ts";
import { arg, die, need } from "./cli_core.ts";

/** 讀 CSV：回傳全部「每列皆為有限數字」的欄（每欄 = 一個策略的每期報酬）。 */
function loadReturns(): { names: string[]; cols: number[][] } {
  const f = need("csv");
  if (!existsSync(f)) die("E103", `找不到 CSV：${f}（路徑相對於目前目錄；用 --csv <檔案> 指定）`);
  const { cols, rows } = parseCsv(readFileSync(f, "utf8"));
  if (rows.length < 20) die("E103", "need >= 20 rows of per-period returns");
  const names = cols.filter((c) => rows.every((r) => typeof r[c] === "number" && Number.isFinite(r[c])));
  if (!names.length) die("E103", "no fully numeric columns");
  return { names, cols: names.map((c) => rows.map((r) => r[c] as number)) };
}

export function cmdOverfitDsr() {
  const { names, cols } = loadReturns();
  const sel = arg("col");
  const srs = cols.map(sharpe);
  let j = srs.indexOf(Math.max(...srs));
  if (sel !== undefined) {
    j = names.indexOf(sel);
    if (j < 0) die("E103", `column ${sel} not numeric/not in csv`);
  }
  let N = names.length;
  if (arg("trials") !== undefined) {
    N = Number(arg("trials"));
    if (!(Number.isInteger(N) && N >= 1)) die("E02", "--trials must be an integer >= 1");
  } else if (names.length < 2) die("E02", "single column: give --trials <how many strategies were tried>");
  let v: number | undefined;
  if (arg("sr-var") !== undefined) {
    v = Number(arg("sr-var"));
    if (!(v > 0)) die("E02", "--sr-var must be > 0");
  } else if (names.length >= 2) {
    const m = srs.reduce((a, b) => a + b, 0) / srs.length;
    v = srs.reduce((a, b) => a + (b - m) ** 2, 0) / (srs.length - 1);
    if (!(v > 0)) v = undefined;
  }
  const d = deflatedSharpe(cols[j], N, v);
  const mt = moments(cols[j]);
  const mtrl = minTrackRecord(d.sr, mt.skew, mt.kurt, d.sr0);
  console.log(
    JSON.stringify({
      column: names[j],
      selected_by: sel === undefined ? "best sharpe among numeric columns" : "--col",
      sharpe_per_period: +d.sr.toFixed(5),
      rows: d.T,
      skew: +d.skew.toFixed(3),
      kurtosis: +d.kurt.toFixed(3),
      trials: d.trials,
      sr_variance: +d.sr_var.toPrecision(4),
      sr_variance_source: arg("sr-var") !== undefined ? "--sr-var" : names.length >= 2 ? "across columns" : "default 1/(T-1)",
      expected_max_sharpe_by_luck: +d.sr0.toFixed(5),
      psr_vs_0_naive: +d.psr_vs_0.toFixed(4),
      dsr: +d.dsr.toFixed(4),
      min_track_record_rows: Number.isFinite(mtrl) ? Math.ceil(mtrl) : null,
      verdict: d.dsr > 0.95 ? "survives trial-count deflation (DSR>0.95)" : "NOT distinguishable from the best of luck after deflating for the number of trials",
      note: "夏普為每期（未年化）；trials 必須是真實試過的策略/想法數（含失敗者），少報會讓 DSR 偏樂觀。DSR 偏保守：真實 SR 只比運氣上限高約 1.5 個標準誤時約一半過不了。",
    }),
  );
}

export function cmdOverfitPbo() {
  const { names, cols } = loadReturns();
  if (names.length < 2) die("E103", "PBO needs >= 2 numeric strategy columns");
  const slices = Number(arg("slices") ?? 12);
  if (!(Number.isInteger(slices) && slices >= 4 && slices <= 16 && slices % 2 === 0)) die("E02", "--slices must be an even integer in 4..16");
  const T = cols[0].length;
  if (Math.floor(T / slices) < 2) die("E103", "too few rows for this many slices");
  const M = Array.from({ length: T }, (_, t) => cols.map((c) => c[t]));
  const r = pbo(M, slices);
  console.log(
    JSON.stringify({
      strategies: r.strategies,
      rows_used: r.rows,
      slices,
      combinations: r.combos,
      pbo: +r.pbo.toFixed(4),
      mean_in_sample_sharpe_of_selected: +r.mean_is_sr.toFixed(5),
      mean_out_of_sample_sharpe_of_selected: +r.mean_oos_sr.toFixed(5),
      verdict: r.pbo >= 0.5 ? "overfit: the in-sample best is as likely to be below median out-of-sample as not" : r.pbo >= 0.2 ? "borderline" : "low backtest-overfitting probability",
      note: "純噪音的 PBO 約 0.5；單一資料集的 PBO 變異大（組合彼此相依），0.2–0.5 之間別過度解讀。",
    }),
  );
}
