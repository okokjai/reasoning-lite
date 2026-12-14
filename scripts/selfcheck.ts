// selfcheck.ts — 出貨自檢（刻意不 import 任何本地模組：缺檔時 lite.ts 本身會載入失敗，這支仍要能跑）
// 用法：bun selfcheck.ts   （或 bun lite.ts --selfcheck）
import { existsSync, readFileSync, accessSync, constants } from "fs";
import { createHash } from "crypto";
import { dirname, join, resolve } from "path";

export const VERSION = "1.6.3";
export const BUILD = "A63";

export function runSelfcheck(dir: string) {
  const missing: string[] = [], mismatched: string[] = [];
  const rf = join(dir, "runtime_files.txt");
  let required: string[] = ["lite.ts"];
  if (existsSync(rf)) required = readFileSync(rf, "utf8").split("\n").map((x) => x.trim()).filter((x) => x && !x.startsWith("#"));
  for (const f of required) if (!existsSync(join(dir, f))) missing.push(f);
  const mf = join(dir, "MANIFEST.sha256");
  let manifest = false, checked = 0;
  if (existsSync(mf)) {
    manifest = true;
    for (const line of readFileSync(mf, "utf8").split("\n")) {
      const m = line.match(/^([0-9a-f]{64})\s+(.+)$/);
      if (!m) continue;
      const f = join(dir, m[2]); checked++;
      if (!existsSync(f)) { if (!missing.includes(m[2])) missing.push(m[2]); continue; }
      if (createHash("sha256").update(readFileSync(f)).digest("hex") !== m[1]) mismatched.push(m[2]);
    }
  }
  let writable = true;
  try { accessSync(dirname(resolve(process.env.LITE_STATE_FILE ?? "./x")), constants.W_OK); } catch { writable = false; }
  const ok = missing.length === 0 && mismatched.length === 0 && writable;
  return { ok, version: VERSION, build: BUILD, required: required.length, missing, mismatched, manifest, manifest_checked: checked, state_dir_writable: writable, note: manifest ? "" : "沒有 MANIFEST.sha256（開發目錄）：只檢查檔案齊全" };
}

if (import.meta.main) {
  const r = runSelfcheck(dirname(new URL(import.meta.url).pathname));
  console.log(JSON.stringify(r, null, 1));
  if (!r.ok) process.exit(1);
}
