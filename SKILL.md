---
name: reasoning-lite
description: 決策級推理與誠實驗證工具（TypeScript 狀態機）。遇到需要做決定的問題（要不要／該選哪個）、機率與預測題、總經多指標整合、問原因的開放題、或有 CSV 要驗證規律時使用：先分流，再用有檢查的流程產出可行動的結論，並標明證據強度、假設與停損。封閉計算題用雙方法重算。
---

# reasoning-lite（版本與格式見 `--version`）

目標：深入推理之後，讓讀者能決策、能執行，並誠實標示哪些有證據、哪些只是假說。推理交給模型；本工具負責「先承諾、查證、程式檢查、誠實終止」。執行：`bun scripts/lite.ts <指令>`（或 `npx tsx scripts/lite.ts ...`）。

## 先看這裡：一個入口
```
bun scripts/lite.ts --go --question "<使用者的問題>"
```
不建立狀態；回傳該走哪條流程與步驟。判斷不對時 `--flow data|forecast|board|brief|answer|map` 指定。

| 流程 | 什麼時候 | 主要指令 |
|---|---|---|
| brief（預設） | 要做決定、選方案；沒有資料表 | `--intake-*` 先問 → `--brief-template` → `--brief-check` → `--brief-render` |
| answer | 問原因／機制（「為什麼…」） | `--answer-template` → `--answer-check` → `--answer-render` |
| forecast | 會不會發生、機率、是否過門檻 | `--forecast-template` → `--forecast-seal` → `--forecast-check` → 結果出來 `--forecast-resolve` |
| board | 十幾到幾十個總經指標整合 | `--board-template` → `--board-check` → `--board-render` |
| data | 有 CSV，要找規律或驗證想法 | `--start` → `--inventory` → `--ideas-template` … `--ideas-run-csv` → `--ideas-report`（細節見 REFERENCE.md） |
| map | 要把想法攤開比較（`--deep`） | `--map-template` → `--map-check` → `--map-render` |

## 每個流程都一樣的做法
1. **範本照填**：`--<流程>-template` 給欄位；`--<流程>-check` 回 `gaps`（必須補）與 `warnings`；補到 `ok:true` 才 `--<流程>-render`。錯誤訊息會說下一步，不要改狀態檔、不要繞過檢查。
2. **能查就查**：證據寫來源類型、年份、適用範圍；查不到的主張標 `from_memory`，不丟掉也不假裝查過。價格、利率、規則、日期這類易變事實一律先查。
3. **信心由證據決定**：信心只有 高／中／低；只算「支持建議選項」的證據；憑記憶的數字不能撐起「高」。
3b. **沒有簡單路線**：任何問題（包括看起來很簡單、可以直接算的）都走深度推理與上述檢查；`--start` 一律 `route: open`，`closed`／`medium`、直接答、`explain_only` 都已移除。
4. **方向與決策區塊**：每份輸出的結論卡第一行是**方向**（偏多／偏空／做／不做／先試／觀望），接著是「現在做什麼／若非選不可／什麼條件改做什麼／停損與複查」，條件與停損必須可量測。「維持現狀」「觀望」「等待」本身不算方向：選觀望要寫 `lean`（偏哪邊）和 `watch_for`（什麼可量測的條件出現就改成明確方向）；方向與機率相反（例如偏多卻 p1≤0.4）會被擋；預測題 p1 在 0.4–0.6 要寫 `lean_note`（哪一邊的尾端風險較大，要有數字）。
5. **先問再答**：關鍵資料只有讀者知道、答案會翻轉選擇、查起來不貴時，先用 `--intake-template` 問 2–4 個具體問題（每題附預設假設）；讀者不回答就用假設並標明。讀者回覆後（或不回答）用 `--intake-apply --file intake.json --brief b.json` 把答案或預設假設寫進簡報的 `intake` 欄位；用了假設的項目，`recommendation.blocking_data` 仍要列出（`flips_choice: true`）。
6. **誠實終止**：證據不夠就說「只是假說」或「先查再決定」，不要硬給精確數字。

## 簡報要點（最常用的流程）
- 選項 ≥3 個且含維持現狀；每個選項有 `feasible`（可行／條件可行／不可行＋依據），不能建議做不到的選項；選項之間要真的不同。
- 每筆證據有 `supports`（它支持哪些選項）；缺的資料標 `flips_choice`（會不會翻轉選擇）與 `cost`，只有會翻轉且不貴的才強制先查。
- 判斷規則可量測、第一條成立者優先（否決條件放最前面）；風險預警要有數字或比較。
- 讓規則自動代入讀者資料：先問再答的題目加 `metric`（和規則的 metric 字串完全一致）與 `default_value`（數字），`--intake-apply` 會寫進簡報。之後 `--brief-check` 會擋「規則代入後選到的選項，既不是建議也不是備用選項」的矛盾；`--brief-sensitivity --file b.json` 列出哪個指標一翻、建議就變，以及各指標落在各區間時規則會選什麼（只評得出單一指標的數字門檻）。
- 預測題有定量錨（`anchor`）時：記載錨所用水準的因素（目前水準與門檻的距離、戰績強度等）標 `in_anchor: true`，只當證據、不再調整機率；沒標會重複計算、p1 比錨更極端（`--forecast-check` 會警告）。
  - 未封存的預測檔若 p1 比錨更極端（差 >0.1）而沒有 `in_anchor` 因素，`override_reason` 必須點名一個錨以外的因素，否則 `--forecast-check` 擋下；封存後的舊檔不受影響。
- 簡報輸出有字數上限（約 4200 字）：超過時檢查訊息會列出最長的三段與要刪的字數，先刪那幾段；欄位也有各自的字數上限。

## 升級、出貨、維護
- `--version`：程式版本與各檔案格式（schema）版本。
- `--migrate --file old.json [--out new.json]`：舊版檔升級；不覆蓋原檔、不替你編內容，必須人補的欄位列在 `todo`。
- `--selfcheck`（或 `bun selfcheck.ts`）：檢查檔案齊全與 MANIFEST 雜湊。
- 開發者：`dev/run_tests.sh` 跑全套；`dev/release.sh` 產出完整乾淨的發行包。

## 其他
- 開工先 `python3 scripts/due_check.py [預測題資料夾…]`：列出到期的預測題與到期要複查的決策，並顯示距離「可校準」還差多少題或幾筆；到期的預測題查結果後 `--forecast-resolve`。
- 決策回饋：給出簡報後用 `--decision-log --file b.json --review-on YYYY-MM-DD` 登記；每次開工先 `--decision-due`，到期的照停損條件檢查實際情況，再 `--decision-close --id … --followed yes|no|partly --result better|same|worse|unknown`；`--decision-report` 按信心統計（20 筆以內只是計數，不能當校準；結果是使用者自報）。
- 資料流程的細節、舊版查證流程（`--start`／registry／稽核）、時間序列、策略過擬合、各種修補歷史：見 `REFERENCE.md`。
- 這是輔助判斷的工具，不是投資、法律或醫療建議；檢查只確認結構與一致性，不確認內容為真。
