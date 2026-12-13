import { ledgerAddFromState } from "./cli_ledger.ts";
// cli_discover.ts — 資料驅動探索：--ideas-discover/--ts-discover/--ideas-run-csv/--ideas-import。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, writeFileSync, existsSync, rmSync } from "fs";
import { createHash } from "crypto";
import { spawnSync } from "child_process";
import { generate } from "./breadth.ts";
import { enrichTS } from "./tsengine.ts";
import { mulberry32, parseCsv, runCsv } from "./ideas_tools.ts";
import { LOCK, arg, die, ev, load, need, save } from "./cli_core.ts";
import type { Idea } from "./cli_core.ts";

export function cmdIdeasImport() {
  rmSync(LOCK, { recursive: true, force: true });
  const f = need("file");
  if (!existsSync(f)) die("E103", "file not found");
  let arr: any;
  try {
    arr = JSON.parse(readFileSync(f, "utf8"));
  } catch {
    die("E103", "檔案不是合法 JSON；請用 --ideas-template 的格式重寫，或檢查是否有多餘逗號／引號");
  }
  if (!Array.isArray(arr) || !arr.length) die("E103", "need a non-empty JSON array (see --ideas-template)");
  const keymap: Record<string, string> = {
    family: "family",
    form: "form",
    vars: "vars",
    rule: "rule",
    sign: "sign",
    reason: "reason",
    mechanism: "mechanism",
    condition: "condition",
    counter: "counter",
    countervar: "counter-var",
    implication: "implication",
    implvar: "impl-var",
    impldir: "impl-dir",
    rival: "rival",
    rivalvar: "rival-var",
    expect: "expect",
    verify: "verify",
    effect: "effect",
    nsub: "nsub",
    parent: "parent",
    source: "source",
    lens: "lens",
    confidence: "confidence",
  };
  let ok = 0;
  const errs: string[] = [];
  arr.forEach((it: any, k: number) => {
    const a: string[] = [process.argv[1], "--idea"];
    if (!it.source) {
      a.push("--source", "llm");
    }
    for (const [kk, v] of Object.entries(it)) {
      const flag = keymap[kk];
      if (!flag) {
        errs.push(`#${k + 1}: unknown field ${kk}`);
        continue;
      }
      a.push("--" + flag, String(v));
    }
    const r = spawnSync(process.execPath, a, { encoding: "utf8", env: process.env });
    if (r.status === 0) ok++;
    else errs.push(`#${k + 1}: ${(r.stdout + r.stderr).trim().split("\n").pop()}`);
  });
  console.log(JSON.stringify({ imported: ok, failed: arr.length - ok, errors: errs }));
  if (errs.length) process.exit(1);
}
/**
 * 列序檢查與隨機重排（iid 表格）。真實資料常按某欄排序或按時間匯入（例：Fair 資料前半與後半的變數分布不同），
 * 而前後半篩選/確認假設列序隨機，順序有結構會讓真訊號在某半邊消失。
 * 做法：先檢查前後半各欄均值差的 t 統計量（最大者 >4.5 視為非隨機），再以固定種子重排（可重現）。
 * 時間序列資料請用 --ts-discover；iid 指令若確實要保留列序用 --keep-order。
 */
function prepRows(rows: any[], cols: string[], seed: number) {
  const half = Math.floor(rows.length / 2);
  let worst = { col: "", t: 0 };
  for (const c of cols) {
    if (!rows.every((r) => typeof r[c] === "number")) continue;
    const a = rows.slice(0, half).map((r) => r[c] as number),
      b = rows.slice(half).map((r) => r[c] as number);
    const m = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
    const v = (x: number[]) => {
      const mu = m(x);
      return x.reduce((s, t) => s + (t - mu) ** 2, 0) / Math.max(1, x.length - 1);
    };
    const se = Math.sqrt(v(a) / a.length + v(b) / b.length) || 1;
    const t = Math.abs(m(a) - m(b)) / se;
    if (t > worst.t) worst = { col: c, t: Number(t.toFixed(2)) };
  }
  const nonrandom = worst.t > 4.5;
  const tcol = arg("time-col");
  if (tcol) {
    if (!cols.includes(tcol)) die("E107", `--time-col 指定的欄位 ${tcol} 不在 csv 中（可用欄位：${cols.slice(0, 12).join(", ")}）`);
    const key = (r: any) => r[tcol];
    const ord = rows.map((r, i) => ({ r, i })).sort((a, b) => {
      const x = key(a.r), y = key(b.r);
      if (x === y) return a.i - b.i;
      if (typeof x === "number" && typeof y === "number") return x - y;
      return String(x) < String(y) ? -1 : 1;
    });
    const maxR = Number(arg("max-rows") ?? 50000);
    let sorted = ord.map((o) => o.r);
    let sub: any = undefined;
    if (Number.isFinite(maxR) && maxR > 1000 && sorted.length > maxR) {
      const step = sorted.length / maxR;
      sub = { from: sorted.length, to: maxR, note: "大檔案依時間序等距抽樣" };
      sorted = Array.from({ length: maxR }, (_, k) => sorted[Math.floor(k * step)]);
    }
    return {
      rows: sorted,
      order_check: { mode: "time", time_col: tcol, nonrandom, worst, action: `依 ${tcol} 排序、不重排：前半篩選、後半（較晚期）確認；確認反映「規律在較晚時期是否仍成立」`, ...(sub ? { subsampled: sub } : {}) },
    };
  }
  const keep = process.argv.includes("--keep-order");
  if (keep) return { rows, order_check: { nonrandom, worst, action: "保留原列序（--keep-order）" } };
  const rnd = mulberry32(seed + 7);
  const idx = rows.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const maxRows = Number(arg("max-rows") ?? 50000);
  const take = Number.isFinite(maxRows) && maxRows > 1000 && idx.length > maxRows ? idx.slice(0, maxRows) : idx;
  return {
    rows: take.map((i) => rows[i]),
    order_check: {
      nonrandom,
      worst,
      action: nonrandom ? "列序疑似非隨機，已以固定種子重排後再分前後半" : "已以固定種子重排（列序看起來隨機，重排無害）",
      ...(take.length < idx.length ? { subsampled: { from: idx.length, to: take.length, note: "大檔案以固定種子隨機抽樣（可用 --max-rows 調整）；樣本已遠大於檢定所需，主要影響速度" } } : {}),
    },
  };
}
export function cmdIdeasDiscover() {
  const f = need("csv"),
    target = need("target");
  if (!existsSync(f)) die("E103", `找不到 CSV：${f}（路徑相對於目前目錄；用 --csv <檔案> 指定）`);
  const txt = readFileSync(f, "utf8");
  const parsed = parseCsv(txt);
  const cols = parsed.cols;
  if (!cols.includes(target)) die("E103", `target column ${target} not in csv`);
  const { rows, order_check } = prepRows(parsed.rows, cols, Number(arg("seed") ?? 20260101));
  const key = createHash("sha256")
    .update(txt + "|" + target)
    .digest("hex")
    .slice(0, 16);
  const mark = f + ".discover_used.json";
  if (existsSync(mark) && process.argv.indexOf("--force") < 0)
    die(
      "E118",
      "this csv+target was already explored; re-running on the same data is peeking. Use new data, or --force --reason <why>",
    );
  if (process.argv.indexOf("--force") >= 0 && (arg("reason") ?? "").length < 8)
    die("E02", "--force needs --reason (>= 8 chars)");
  const seed = Number(arg("seed") ?? 20260101);
  const gen = generate(rows, cols, target, mulberry32(seed), { forms: arg("forms")?.split(",") });
  const res: any = runCsv(gen, {
    rows,
    cols,
    target,
    maxConfirm: Number(arg("max-confirm") ?? 80),
    seed,
    perms: Number(arg("perms") ?? 4000),
    placebos: Number(arg("placebos") ?? 500),
    screenBudget: Number(arg("screen-budget") ?? 20),
    dedupe: true,
    capTop: Number(arg("cap-top") ?? 60),
    expand: process.argv.indexOf("--no-expand") >= 0 ? undefined : { refine: true, maxKids: 150 },
    conditional: process.argv.indexOf("--no-conditional") < 0,
  });
  const byId = (id: string) =>
    gen.find((x) => x.id === id) ?? ({ form: "child", rule: res.kid_rules?.[id] ?? "" } as any);
  const _unused = (id: string) => gen.find((x) => x.id === id)!;
  const view = (id: string) => ({
    id,
    form: byId(id).form,
    rule: byId(id).rule,
    sign: res.per[id].sign_eff,
    diff: res.per[id].confirm_diff,
    p_cal: res.per[id].calibrated_p,
    depth_tier: res.per[id].depth_tier,
    ladder: res.per[id].ladder_confirm?.score,
    rival: res.per[id].ladder_confirm?.rival,
    redundant_with: res.per[id].redundant_with ?? null,
  });
  const out = {
    n: res.n,
    order_check,
    ...(rows.length < 1000 ? { small_n_warning: `只有 ${rows.length} 列（<1000）：前後半各約一半，確認半資料檢定力低，找不到規則不代表沒有；小群體訊號（如樣本中只佔 5% 的子群）幾乎無法確認。請改用想法驅動、先寫機制再驗證。` } : {}),
    candidates: gen.length,
    forms: [...new Set(gen.map((x) => x.form))],
    screen_pass: res.screen_pass.length,
    confirmed: res.confirmed.length,
    independent: (res.independent ?? []).map(view),
    independent_cond: (res.independent_cond ?? []).map(view),
    explained_by_selected: res.confirmed.filter((id: string) => res.per[id].explained_by).length,
    redundant: res.confirmed.filter((id: string) => res.per[id].redundant_with).map(view),
    note: res.note,
    alpha: res.alpha,
    warning: "找到的是『資料內穩定的關聯』，深度階梯/冗餘只是額外證據，不是因果證明；同一份資料不可重複探索。",
  };
  writeFileSync(mark, JSON.stringify({ key, ts: new Date().toISOString(), seed }));
  writeFileSync(f + ".discover_out.json", JSON.stringify({ target, out }));
  console.log(
    JSON.stringify(
      {
        ...out,
        next:
          out.independent_cond.length > 0
            ? `統計關聯尚無機制。下一步：--discover-explain --csv ${f} --target ${target}（自動混淆檢查＋機制補寫模板）`
            : undefined,
      },
      null,
      1,
    ),
  );
}
export function cmdTsDiscover() {
  const f = need("csv"),
    target = need("target"),
    h = Number(need("h"));
  if (!existsSync(f)) die("E103", `找不到 CSV：${f}（路徑相對於目前目錄；用 --csv <檔案> 指定）`);
  if (!(h >= 1)) die("E02", "--h must be >= 1 (outcome horizon in rows; overlapping windows)");
  const txt = readFileSync(f, "utf8");
  const { cols, rows } = parseCsv(txt);
  if (!cols.includes(target)) die("E103", `target column ${target} not in csv`);
  const mark = f + ".tsdiscover_used.json";
  if (existsSync(mark) && process.argv.indexOf("--force") < 0)
    die(
      "E118",
      "this csv+target was already explored; re-running on the same data is peeking. Use new data, or --force --reason <why>",
    );
  if (process.argv.indexOf("--force") >= 0 && (arg("reason") ?? "").length < 8)
    die("E02", "--force needs --reason (>= 8 chars)");
  const skip = (arg("skip") ?? "").split(",").filter(Boolean);
  const e = enrichTS(rows, cols, target, {
    windows: (arg("windows") ?? "3,7,14,30").split(",").map(Number),
    maxCols: Number(arg("max-cols") ?? 6),
    skip,
  });
  const seed = Number(arg("seed") ?? 20260101);
  const bin = e.rows.map((r) => ({ ...r, [target]: Number(r[target]) }));
  const y = bin.map((r) => r[target]);
  const ym = y.reduce((a, b) => a + b, 0) / y.length;
  const gen = generate(
    bin,
    e.cols.filter((c) => !skip.includes(c)),
    target,
    mulberry32(seed),
    { maxFeat: Number(arg("max-feat") ?? 36), maxNum: Number(arg("max-num") ?? 10), forms: arg("forms")?.split(",") },
  );
  const rows2 = bin.map((r) => ({ ...r, [target]: r[target] > ym ? 1 : 0 }));
  void rows2;
  const res: any = runCsv(gen, {
    rows: bin,
    cols: e.cols,
    target,
    maxConfirm: Number(arg("max-confirm") ?? 80),
    seed,
    perms: 1,
    placebos: 0,
    screenBudget: Number(arg("screen-budget") ?? 5),
    dedupe: true,
    capTop: Number(arg("cap-top") ?? 60),
    ts: { h, shifts: Number(arg("shifts") ?? 1000) },
  });
  const byId = (id: string) => gen.find((x) => x.id === id)!;
  const view = (id: string) => ({
    id,
    form: byId(id).form,
    rule: byId(id).rule,
    sign: res.per[id].sign_eff,
    diff: res.per[id].confirm_diff,
    p_adj: res.per[id].calibrated_p,
    depth_tier: res.per[id].depth_tier,
    redundant_with: res.per[id].redundant_with ?? null,
  });
  const out = {
    n_used: bin.length,
    dropped_warmup: e.dropped,
    base_cols: e.base,
    derived_features: e.derived.length,
    candidates: gen.length,
    method: res.method,
    screen_pass: res.screen_pass.length,
    confirmed: res.confirmed.length,
    independent: (res.independent ?? []).map(view),
    note: res.note,
    warning:
      "時間序列：確認為時間後半段樣本外＋循環位移 maxT；仍是單一歷史路徑的關聯，不是因果；同一份資料不可重複探索。",
  };
  writeFileSync(mark, JSON.stringify({ ts: new Date().toISOString(), seed, h }));
  console.log(JSON.stringify(out, null, 1));
}
export function cmdIdeasRunCsv() {
  const s: any = load();
  if (!s.ideasFrozen) die("E105", "freeze ideas before validation (--ideas-freeze ...)");
  const f = need("csv"),
    target = need("target");
  if (!existsSync(f)) die("E103", `找不到 CSV：${f}（路徑相對於目前目錄；用 --csv <檔案> 指定）`);
  const parsedR = parseCsv(readFileSync(f, "utf8"));
  const cols = parsedR.cols;
  if (!cols.includes(target)) die("E103", `target column ${target} not in csv`);
  const { rows, order_check } = prepRows(parsedR.rows, cols, Number(arg("seed") ?? 20260101));
  // 重複驗證警示：同一份資料對同一組凍結想法再跑不會增加確認力（結果以第一次為準）
  const runKey = createHash("sha256").update(readFileSync(f, "utf8") + "|" + target + "|" + (s.ideasFrozen?.hash ?? "")).digest("hex").slice(0, 12);
  s.runCsvKeys = s.runCsvKeys ?? [];
  const prevRuns = s.runCsvKeys.filter((k: string) => k === runKey).length;
  s.runCsvKeys.push(runKey);
  const cur = s.round ?? 0;
  const xs: Idea[] = (s.ideas ?? []).filter((x: Idea) => (x.round ?? 0) === cur && x.rule && x.sign !== undefined);
  if (!xs.length) die("E103", "no idea has --rule and --sign");
  const mc = Number(arg("max-confirm") ?? 3);
  const res: any = runCsv(
    xs.map((x) => ({ id: x.id, rule: x.rule!, sign: x.sign!, implvar: x.implvar, implsign: x.impldir === "lower" ? -1 : 1, rivalvar: x.rivalvar })),
    {
      rows,
      cols,
      target,
      maxConfirm: mc,
      seed: Number(arg("seed") ?? 20260101),
      perms: Number(arg("perms") ?? 20000),
      placebos: Number(arg("placebos") ?? 600),
      conditional: process.argv.indexOf("--no-conditional") < 0,
      blockOverMax: process.argv.includes("--block-over-max"),
    },
  );
  for (const x of xs) {
    const p = res.per[x.id];
    x.screen = { pass: !!p.screen_pass, rho: p.screen_phi };
    if (res.blocked) continue;
    if (p.queued) {
      x.result = "queued（名額不足，未確認）";
      continue;
    }
    if (p.confirmed) {
      x.status = "confirmed";
      x.result = `confirm diff ${p.confirm_diff} p_cal ${p.calibrated_p}`;
      if (p.deep || p.ladder_confirm)
        x.deeptest = {
          impl: !!p.deep?.impl_held,
          rival: !!p.deep?.rival_ok,
          ts: new Date().toISOString(),
          ladder: p.ladder_confirm?.score,
          tier: p.depth_tier,
          explained_by: p.ladder_confirm?.rival,
        };
    } else {
      x.status =
        p.screen_pass &&
        p.confirm_diff !== undefined &&
        Math.sign(p.confirm_diff) !== Math.sign(x.sign!) &&
        Math.abs(p.confirm_phi) >= 0.03
          ? "refuted"
          : "inconclusive";
      x.result = p.screen_pass ? `screen pass, confirm not passed (p_cal ${p.calibrated_p ?? "-"})` : "screen fail";
    }
  }
  res.children_suggested = (res.screen_pass as string[]).flatMap((id: string) =>
    (res.per[id].ladder?.children ?? []).map((c: any) => ({ parent: id, rule: c.rule, sign: c.sign, why: c.why })),
  );
  res.depth_summary = (res.screen_pass as string[]).map((id: string) => ({
    id,
    ladder: res.per[id].ladder?.score,
    explained_by: res.per[id].ladder?.rival,
    tier: res.per[id].depth_tier,
  }));
  ev(s, "ideas-run-csv", { confirmed: res.confirmed, screen_pass: res.screen_pass });
  save(s);
  // 回饋：給 --domain 時自動寫入帳本（形式×結果），下一輪 --ideas-next --domain 會顯示該領域的形式先驗
  res.order_check = order_check;
  if (prevRuns > 0) res.rerun_warning = `同一份資料已對這組凍結想法驗證過 ${prevRuns} 次；重跑不增加確認力，請以第一次結果為準（重跑只適合檢查程式修補，不是新證據）`;
  const dom = arg("domain");
  if (dom) res.ledger = ledgerAddFromState(s, dom, arg("trial") ?? "t1");
  else res.ledger_hint = "加 --domain <領域> 可把本輪結果自動寫入帳本（回饋層）；下一輪用 --ideas-next --domain <領域> 看形式先驗";
  console.log(JSON.stringify(res));
}