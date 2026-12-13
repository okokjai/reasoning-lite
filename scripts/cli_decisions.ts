// cli_decisions.ts — 決策回饋（A55）：簡報建議過之後，到期提醒複查、記錄實際結果、按信心統計校準。
// 不改任何 schema：複查日期用 --review-on 參數；結果是使用者自報，不是客觀量測。
import { existsSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, statSync, unlinkSync } from "fs";
import { dirname, join } from "path";
import { createHash } from "crypto";
import { arg, die, noFile } from "./cli_core.ts";
import { checkBrief } from "./cli_brief.ts";

const DB = () => process.env.LITE_DECISION_FILE || join(dirname(new URL(import.meta.url).pathname), ".lite_decisions.json");
const arr = (x: any): any[] => (Array.isArray(x) ? x : []);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && !isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const todaySG = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

function load(): { decisions: any[] } {
  const p = DB();
  if (!existsSync(p)) return { decisions: [] };
  try {
    const x = JSON.parse(readFileSync(p, "utf8"));
    return { decisions: arr(x?.decisions) };
  } catch { return die("E105", `決策檔 ${p} 不是合法 JSON（可能被手動改壞；備份後刪除即可重建）`); }
}
function save(d: { decisions: any[] }) {
  const p = DB(), tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(d, null, 1)); renameSync(tmp, p);
}
// 並行寫入：用獨佔建立的鎖檔把「讀—改—寫」包起來（A55 測出無鎖時 8 個進程同時登記會遺失更新）；鎖超過 10 秒視為過期（進程當掉）
function sleepMs(ms: number) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function mutate(fn: (d: { decisions: any[] }) => void) {
  const lock = DB() + ".lock"; let got = false;
  for (let i = 0; i < 400 && !got; i++) {
    try { closeSync(openSync(lock, "wx")); got = true; }
    catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) unlinkSync(lock); } catch {}
      sleepMs(10 + Math.floor(Math.random() * 20));
    }
  }
  if (!got) die("E131", "決策檔正被別的進程占用（等了約 10 秒）；稍後再試");
  try { const d = load(); fn(d); save(d); } finally { try { unlinkSync(lock); } catch {} }
}

export function cmdDecisionLog() {
  const f = arg("file"), on = arg("review-on");
  if (!f || !on) die("E02", "用法：--decision-log --file b.json --review-on YYYY-MM-DD [--id 名稱]（簡報必須先通過 --brief-check；到期日是你打算回頭看結果的日子）");
  if (!existsSync(f)) noFile(f);
  if (!validDate(on)) die("E130", `--review-on 必須是真實存在的日期 YYYY-MM-DD，收到「${on}」`);
  if (on <= todaySG()) die("E130", `--review-on ${on} 不在未來（今天 ${todaySG()}）：複查日要晚於今天`);
  let b: any;
  try { b = JSON.parse(readFileSync(f, "utf8")); } catch { return die("E105", `${f} 不是合法 JSON`); }
  const c = checkBrief(b);
  if (!c.ok) die("E121", `簡報未通過 --brief-check，不能登記（${c.gaps.length} 條缺口）：${c.gaps.slice(0, 2).join("；")}`);
  const opts = arr(b.options), rec = b.recommendation ?? {};
  const o = opts.find((x: any) => x?.id === rec.option);
  const id = arg("id") ?? "D" + createHash("sha256").update(String(b.question) + String(b.decision)).digest("hex").slice(0, 6);
  if (!/^[A-Za-z0-9_\-]{1,40}$/.test(id)) die("E130", "--id 只能用英數字、底線、連字號（≤40 字）");
  let dup = false;
  mutate((d) => {
    if (d.decisions.some((x) => x.id === id)) { dup = true; return; }
    d.decisions.push({
      id, status: "open", logged_on: todaySG(), review_on: on, question: b.question, decision: b.decision,
      recommended: o?.name ?? rec.option, kind: o?.kind ?? "?", confidence: rec.confidence, fallback: opts.find((x: any) => x?.id === (rec.fallback_option ?? rec.option))?.name,
      first_step: arr(b.plan?.steps)[0]?.do, first_step_type: arr(b.plan?.steps)[0]?.type, stop_loss: b.plan?.stop_loss,
      n_evidence: arr(b.evidence).length, assumed_inputs: arr(b.intake?.assumed).length,
    });
  });
  if (dup) die("E130", `決策 ${id} 已登記過（用 --id 換一個名字，或先 --decision-close）`);
  console.log(JSON.stringify({ ok: true, id, review_on: on, note: "到期後用 --decision-due 會列出；回頭看結果後用 --decision-close 記錄" }, null, 1));
}

export function cmdDecisionDue() {
  const today = arg("today") ?? todaySG();
  if (!validDate(today)) die("E130", `--today 必須是 YYYY-MM-DD，收到「${today}」`);
  const d = load().decisions.filter((x) => x.status === "open");
  const due = d.filter((x) => x.review_on <= today).sort((a, b) => a.review_on.localeCompare(b.review_on));
  const later = d.filter((x) => x.review_on > today).sort((a, b) => a.review_on.localeCompare(b.review_on));
  console.log(JSON.stringify({
    today, due: due.map((x) => ({ id: x.id, review_on: x.review_on, overdue_days: Math.round((Date.parse(today) - Date.parse(x.review_on)) / 864e5), question: x.question, recommended: x.recommended, confidence: x.confidence, stop_loss: x.stop_loss })),
    upcoming: later.slice(0, 5).map((x) => ({ id: x.id, review_on: x.review_on, question: x.question })), open: d.length,
    next: due.length ? `有 ${due.length} 項到期：照 stop_loss 檢查實際情況，再 --decision-close --id <id> --followed yes|no|partly --result better|same|worse|unknown --note "…"` : "沒有到期項目",
  }, null, 1));
}

export function cmdDecisionClose() {
  const id = arg("id"), fol = arg("followed"), res = arg("result"), note = arg("note") ?? "";
  if (!id || !fol || !res) die("E02", "用法：--decision-close --id <id> --followed yes|no|partly --result better|same|worse|unknown [--note \"…\"]（followed：你有沒有照建議做；result：和沒照做／原狀相比，結果更好／差不多／更差；結果是你自報的）");
  if (!["yes", "no", "partly"].includes(fol)) die("E130", "--followed 只能是 yes|no|partly");
  if (!["better", "same", "worse", "unknown"].includes(res)) die("E130", "--result 只能是 better|same|worse|unknown");
  let found = false, was = "";
  mutate((d) => {
    const x = d.decisions.find((y) => y.id === id);
    if (!x) return; found = true; was = x.status; if (x.status === "closed") return;
    Object.assign(x, { status: "closed", closed_on: todaySG(), followed: fol, result: res, note: note.slice(0, 300) });
  });
  if (!found) die("E130", `找不到決策 ${id}（用 --decision-due 或 --decision-report 看有哪些）`);
  if (was === "closed") die("E130", `決策 ${id} 已經結案`);
  console.log(JSON.stringify({ ok: true, id, followed: fol, result: res, note: fol === "no" ? "沒照建議做的不列入校準" : "已列入校準（見 --decision-report）" }, null, 1));
}

export function cmdDecisionReport() {
  const all = load().decisions, open = all.filter((x) => x.status === "open"), closed = all.filter((x) => x.status === "closed");
  const used = closed.filter((x) => x.followed !== "no" && x.result !== "unknown");
  const byConf: any = {};
  for (const c of ["高", "中", "低"]) {
    const xs = used.filter((x) => x.confidence === c);
    byConf[c] = { n: xs.length, better: xs.filter((x) => x.result === "better").length, same: xs.filter((x) => x.result === "same").length, worse: xs.filter((x) => x.result === "worse").length };
  }
  const warnings: string[] = [];
  if (used.length < 20) warnings.push(`列入校準的只有 ${used.length} 筆（<20）：樣本太少，不能判斷「高信心是否真的比低信心更準」，下面的數字只是計數`);
  const hi = byConf["高"], lo = byConf["低"];
  if (used.length >= 20 && hi.n >= 5 && lo.n >= 5 && hi.better / hi.n < lo.better / lo.n) warnings.push("高信心的『更好』比例低於低信心：信心標示可能沒有資訊量，檢查信心上限規則");
  const kinds = all.reduce((m: any, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});
  const top = Object.entries(kinds).sort((a: any, b: any) => b[1] - a[1])[0] as [string, number] | undefined;
  if (all.length >= 5 && top && top[1] / all.length > 0.7) warnings.push(`已登記的 ${all.length} 份裡 ${top[1]} 份建議都是「${top[0]}」類（>70%）`);
  console.log(JSON.stringify({ ok: true, logged: all.length, open: open.length, closed: closed.length, followed_counted: used.length, by_confidence: byConf, kinds, warnings, note: "結果是使用者自報；『更好』是和沒照做或原狀相比的主觀判斷；70% 與 20 筆是我訂的起始值，沒有研究依據" }, null, 1));
}
