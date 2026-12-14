// cli_report.ts — 資料路徑（想法驗證）的人讀報告：與其他流程同一個「看板風格」
// 結論卡 → 想法結果表 → 沒通過的想法 → 資料限制（自動產生）→ 下一步。只讀狀態（和可選的 --ideas-run-csv 輸出檔），不改任何檢定。
import { existsSync, readFileSync } from "fs";
import { arg, die, load, noFile } from "./cli_core.ts";
import { card, decisionLines, nextSteps, section, table } from "./cli_style.ts";

const STATUS: Record<string, string> = { confirmed: "確認", inconclusive: "未確認", refuted: "被反駁", untested: "未驗證" };
export function renderIdeasReport(s: any, run: any | null): string {
  const ids: any[] = s.ideas ?? [];
  const cnt = (k: string) => ids.filter((x) => x.status === k).length;
  const fams = new Set(ids.map((x) => x.family)).size;
  const conf = ids.filter((x) => x.status === "confirmed");
  const indep: string[] = run?.independent_cond ?? run?.independent ?? [];
  const byId = new Map(ids.map((x) => [x.id, x]));
  const n = run?.n as number | undefined;
  const L: string[] = [];
  L.push(`# ${s.question ?? "想法驗證報告"}`);
  L.push(`${s.ideasFrozen ? `想法在 ${String(s.ideasFrozen.ts).slice(0, 10)} 凍結（hash ${s.ideasFrozen.hash}），凍結後只做驗證。` : "想法尚未凍結。"}**確認是統計上的規律，不等於因果；這不是個人化建議。**`);
  const decision = indep.length
    ? {
        stance: { call: "先試", horizon: "取得新樣本時複驗，否則每季一次", basis: `${indep.length} 條獨立驅動通過確認且條件選擇後仍獨立；資料 ${n ?? "?"} 列，先在新樣本驗證再行動` },
        now: `針對獨立驅動 ${indep.map((i) => byId.get(i)?.rule ?? i).slice(0, 2).join("、")} 設計後續驗證或小範圍試行`,
        owner: "分析負責人",
        fallback: "不採取行動，只保留記錄並等新資料",
        switch_if: [{ when: "新資料（或凍結後的新樣本）上該規律不再成立（效果方向反轉或檢定不顯著）", then: "撤回該規則，視為偶然" }],
        stop_loss: "新資料複驗不通過（檢定不顯著、效果小於原來一半）就停止依據該規則行動",
        review: "取得新樣本時立即複驗；否則每季一次",
      }
    : {
        stance: { call: "不做", horizon: "直到有新樣本或更多資料", basis: `${conf.length} 條規律通過確認、0 條獨立驅動；資料 ${n ?? "?"} 列，不足以支持任何依據它的行動` },
        now: "不要依據這份資料採取行動，先補資料或改想法",
        owner: "分析負責人",
        fallback: "維持現狀",
        switch_if: [{ when: "資料增加到 1000 列以上或取得新樣本後重新驗證，出現確認的規律", then: "依該規律設計小範圍試行" }],
        stop_loss: "沒有確認規律就不採取任何依據它的行動，不要換規則重試到過關",
        review: "有新資料時重跑一次",
      };
  L.push(
    card([
      ...decisionLines(decision),
      `想法 ${ids.length} 個（${fams} 個家族）：確認 ${cnt("confirmed")}、未確認 ${cnt("inconclusive")}、被反駁 ${cnt("refuted")}、未驗證 ${cnt("untested")}`,
      conf.length ? `確認的規律：${conf.map((x) => `${x.id}「${x.rule}」`).join("；")}` : "沒有任何想法通過確認——這是有效的結果，不要硬找",
      run && indep.length ? `條件選擇後獨立的驅動：${indep.map((i) => `${i}「${byId.get(i)?.rule ?? "?"}」`).join("；")}${conf.length > indep.length ? `（其餘 ${conf.length - indep.length} 條與它們重疊）` : ""}` : run ? "條件選擇後沒有獨立驅動" : false,
      n ? `資料：${n} 列（篩選 ${run.screen_n}／確認 ${run.confirm_n}）；${run.method}` : false,
      run?.placebo_fp_at_0_05 !== undefined ? `安慰劑校準：名義 5% 的假陽性實測 ${(run.placebo_fp_at_0_05 * 100).toFixed(1)}%（${run.placebo_n} 次）` : false,
      `最弱的一環：確認用的是同一份資料的後半，且推論變數與競爭解釋檢驗只是描述性的；要主張因果需要新資料或介入`,
    ]),
  );
  L.push(
    section(
      "想法結果",
      table(
        ["編號", "家族", "規則", "機制", "狀態", "結果", "推論變數", "競爭解釋", "深度"],
        ids.map((x) => [x.id, x.family, x.rule, x.mechanism, STATUS[x.status] ?? x.status, x.result ?? "", x.deeptest ? (x.deeptest.impl ? "成立" : "不成立") : "—", x.deeptest ? (x.deeptest.rival ? "未被取代" : "被取代") : "—", x.deeptest?.tier ?? "—"]),
      ),
    ),
  );
  const failed = ids.filter((x) => x.status !== "confirmed");
  if (failed.length) L.push(section("沒有確認的想法", failed.map((x) => `- ${x.id}「${x.rule}」（${x.family}）：${x.result ?? "未驗證"}——${x.reason}`).join("\n")));
  const lim: string[] = [];
  if (n && n < 1000) lim.push(`資料只有 ${n} 列（<1000），檢定力低；沒確認不代表沒有效果。`);
  if (run?.order_check?.nonrandom) lim.push(`列序不隨機（${run.order_check.worst?.col}）：重排前請確認合理；資料有時間欄時改用 --time-col。`);
  if (ids.length > 1) lim.push(`同時檢定 ${ids.length} 個想法，已用 Holm 控制整體錯誤率；信號弱的想法可能被擋掉。`);
  const reruns = (s.runCsvKeys ?? []).length - new Set(s.runCsvKeys ?? []).size;
  if (reruns > 0) lim.push(`同一份資料對同一組凍結想法重跑了 ${reruns} 次：重跑不增加確認力，以第一次為準。`);
  lim.push("確認的是關聯；因果要看機制、推論變數與競爭解釋，最好用新資料或介入實驗再驗證。");
  L.push(section("資料限制（自動產生）", lim.map((x) => `- ${x}`).join("\n")));
  L.push(nextSteps(["對確認的規律，用新資料（或之後的資料）再驗證一次，不要在同一份資料上調整", "沒確認的想法保留記錄，不要換規則再試到過關", "要寫成決策就用 --brief-template，規則的門檻用這裡確認的變數"]));
  return L.join("\n\n");
}
export function cmdIdeasReport() {
  const s: any = load();
  if (!s.ideas?.length) die("E124", "沒有想法可報告：先 --ideas-import、--ideas-freeze、--ideas-run-csv");
  const f = arg("file");
  let run: any = null;
  if (f) {
    if (!existsSync(f)) noFile(f);
    try { const t = readFileSync(f, "utf8"); run = JSON.parse(t.slice(t.indexOf("{"))); } catch (e: any) { die("E105", `${f} 不是 --ideas-run-csv 的輸出：${e.message}`); }
    if (run === null || typeof run !== "object" || Array.isArray(run)) die("E105", `${f} 不是 --ideas-run-csv 的輸出`);
  }
  console.log(renderIdeasReport(s, run));
}
