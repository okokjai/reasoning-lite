// cli_release.ts — 版本、舊檔遷移、出貨自檢（A53）
//  --version      ：程式版本與各種檔案的 schema 版本
//  --migrate      ：把舊版簡報／解釋題／看板／intake 檔升級到目前的格式；只做機械可做的，其餘列成 todo，不捏造內容，不覆蓋原檔
//  --selfcheck    ：檢查出貨檔案齊全、MANIFEST 雜湊相符、狀態檔目錄可寫
import { existsSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { arg, die, noFile } from "./cli_core.ts";
import { SCHEMAS, arr, checkBrief } from "./cli_brief.ts";
import { checkAnswer } from "./cli_answer.ts";
import { checkBoard } from "./cli_board.ts";
import { checkIntake } from "./cli_intake.ts";

import { VERSION, BUILD, runSelfcheck } from "./selfcheck.ts";
export { VERSION, BUILD };

export function cmdVersion() {
  console.log(JSON.stringify({ version: VERSION, build: BUILD, schemas: SCHEMAS, runtime: typeof Bun !== "undefined" ? `bun ${Bun.version}` : "node" }, null, 1));
}

function detectKind(b: any): "brief" | "answer" | "board" | "intake" | null {
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  if (Array.isArray(b.indicators) && Array.isArray(b.scenarios)) return "board";
  if (Array.isArray(b.explanations)) return "answer";
  if (Array.isArray(b.options) && b.recommendation) return "brief";
  if (Array.isArray(b.questions) && b.decision) return "intake";
  return null;
}

export function migrate(b: any, kind: "brief" | "answer" | "board" | "intake") {
  const out = JSON.parse(JSON.stringify(b));
  const changed: string[] = [];
  const from = Number.isInteger(out.schema_version) ? out.schema_version : 0;
  if (kind === "brief") {
    const rec = out.recommendation;
    if (rec && Array.isArray(rec.blocking_data)) {
      rec.blocking_data = rec.blocking_data.map((x: any, i: number) => {
        if (typeof x !== "string") return x;
        changed.push(`recommendation.blocking_data[${i}]：字串改為物件（舊版預設：會翻轉選擇、成本中；請確認）`);
        return { item: x, flips_choice: true, cost: "中" };
      });
    }
    if (rec && !rec.fallback_option && rec.option) { rec.fallback_option = rec.option; changed.push("recommendation.fallback_option：預設等於建議選項（若有會翻轉選擇的缺資料，請改成你若現在非選不可的選項）"); }
  }
  out.schema_version = SCHEMAS[kind];
  if (from !== SCHEMAS[kind]) changed.push(`schema_version：${from} → ${SCHEMAS[kind]}`);
  const chk: any = kind === "brief" ? checkBrief(out) : kind === "answer" ? checkAnswer(out) : kind === "board" ? checkBoard(out) : checkIntake(out);
  return { out, from, to: SCHEMAS[kind], changed, todo: arr(chk.gaps), ok: !!chk.ok, warnings: arr(chk.warnings) };
}

export function cmdMigrate() {
  const p = arg("file");
  if (!p) die("E02", "用法：--migrate --file old.json [--out new.json]（不會覆蓋原檔）");
  if (!existsSync(p)) noFile(p);
  let b: any;
  try { b = JSON.parse(readFileSync(p, "utf8")); } catch { die("E105", `${p} 不是合法 JSON`); }
  const kind = detectKind(b);
  if (!kind) die("E128", "無法判斷檔案類型（簡報要有 options＋recommendation；解釋題要有 explanations；看板要有 indicators＋scenarios；intake 要有 questions＋decision）");
  const outPath = arg("out") ?? p.replace(/\.json$/i, "") + ".migrated.json";
  if (resolve(outPath) === resolve(p)) die("E129", "--out 不能與原檔相同：遷移不覆蓋原檔");
  const r = migrate(b, kind);
  writeFileSync(outPath, JSON.stringify(r.out, null, 1));
  console.log(JSON.stringify({ kind, from_version: r.from, to_version: r.to, out: outPath, changed: r.changed, todo_count: r.todo.length, todo: r.todo.slice(0, 40), ok_now: r.ok, note: "遷移只做機械可做的升級；todo 是必須由你補的欄位，我不替你編內容" }, null, 1));
}

/** 出貨自檢（實作在 selfcheck.ts，那支不依賴其他模組，缺檔時也能跑） */
export function cmdSelfcheck() {
  const r = runSelfcheck(dirname(new URL(import.meta.url).pathname));
  console.log(JSON.stringify(r, null, 1));
  if (!r.ok) process.exit(1);
}
