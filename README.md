# reasoning-lite

給大型語言模型用的**決策級推理**工具（TypeScript，執行環境 [bun](https://bun.sh)）。
它不替你推理，而是強迫推理「先承諾、再查證、由程式檢查、誠實終止」，最後交出**讀者能直接決策的簡報**：現在做什麼、什麼條件改做什麼、停損與複查日。

**沒有簡單路線**：任何問題（包括看起來很簡單的）都走深度推理，每份輸出都要有明確方向決策。目標是「深入推理後可決策」，**不是研究級結論**：結論的強度由證據決定，證據弱就明講「只是假說」或「先查再決定」。

## 一分鐘上手

```bash
# 需要 bun；沒有第三方套件要裝
bun scripts/lite.ts --version            # 版本與各檔案格式版本
bun scripts/lite.ts --selfcheck          # 檔案齊全與雜湊檢查

# 不知道走哪條流程：讓入口判斷（不建立任何狀態）
bun scripts/lite.ts --go --question "要不要把客服改成 AI？"
```

`--go` 會回傳流程名稱與下一步指令。判斷不對時用 `--flow brief|answer|forecast|board|data|map` 指定。

## 六條流程

| 流程 | 適合的問題 | 主要指令 |
|---|---|---|
| **brief** 決策簡報（預設） | 要不要／該選哪個；沒有資料表 | `--intake-template` 先問 → `--brief-template` → `--brief-check` → `--brief-render` |
| **answer** 原因解釋 | 為什麼…（機制、競爭解釋） | `--answer-template` → `--answer-check` → `--answer-render` |
| **forecast** 預測 | 會不會發生、機率、是否過門檻 | `--forecast-template` → `--forecast-seal` → `--forecast-check` → `--forecast-resolve` |
| **board** 指標看板 | 十幾到幾十個總經指標整合 | `--board-template` → `--board-check` → `--board-render` |
| **data** 資料驗證 | 有 CSV，要找規律或驗證想法 | `--start` → `--inventory` → `--ideas-template` … `--ideas-run-csv` → `--ideas-report` |
| **map** 想法地圖 | 把想法攤開比較 | `--map-template` → `--map-check` → `--map-render` |

每條流程的循環都一樣：`--…-template` 給欄位 → 照填成 JSON → `--…-check` 回 `gaps`（必須補）與 `warnings` → `ok: true` 才 `--…-render`。錯誤訊息會說下一步。

## 範例：決策簡報

```bash
bun scripts/lite.ts --intake-template > intake.json   # 先問讀者 2–4 個會翻轉選擇的問題（每題附預設假設）
bun scripts/lite.ts --brief-template > brief.json     # 選項、建議、證據、判斷規則、停損…
# …填寫後：
bun scripts/lite.ts --intake-apply --file intake.json --brief brief.json --out brief2.json
bun scripts/lite.ts --brief-check  --file brief2.json  # 補到 ok:true
bun scripts/lite.ts --brief-sensitivity --file brief2.json   # 哪個數字一翻，建議就變
bun scripts/lite.ts --brief-render --file brief2.json  # 結論卡 + 表格 + 資料限制 + 下一步
```

輸出第一塊是**結論卡**：現在做什麼、若非選不可、什麼條件改做什麼、停損與複查日。

## 每份輸出都有「方向」

不管走哪條流程，結論卡的第一行都是方向，後面才是做法：

```
**方向：偏空（未來 1–3 個月）**——6 個月內再創新低機率約 44%，收復 200 週均線約 18%
**現在做什麼：…**   若非選不可：…   改做條件：…（可量測）   停損：…；複查：…
```

- 方向的詞彙：`偏多`／`偏空`（相對於 target 會不會成立）、`做`／`不做`／`先試`（要不要行動）、`觀望`。
- **觀望不算方向**：選了就必須寫 `lean`（偏哪一邊）和 `watch_for`（什麼可量測的條件出現就改方向）。「維持部位」這種寫法會被擋。
- 方向與機率不能相反（偏多卻機率 ≤0.4 會被擋）；機率明顯偏一邊卻選觀望也會被擋。
- 預測題的 p1 在 0.4–0.6 之間要寫 `lean_note`：哪一邊的尾端風險較大，依據要有數字。
- 簡報（brief）的方向由所選選項決定（維持現狀＝不做、全面採用＝做、試行／混合＝先試）；資料報告由是否有獨立驅動決定（有＝先試，沒有＝不做）；解釋題、指標看板、想法地圖要自己填 `decision.stance`。

方向只是「你要往哪邊走」，信心與證據強弱仍看資料限制那一段；方向不等於保證。

## 它會替你擋掉什麼（程式檢查，不是提示）

- 選項少於 3 個、沒有「維持現狀」、選項其實一樣、建議了做不到的選項。
- 信心與證據不符：只有單一來源或憑記憶的數字，信心不能是「高」；只有支持建議選項的證據才算數。
- 判斷規則與讀者給的數字互相矛盾（規則代入後選到的選項，既不是建議也不是備用）。
- 沒有方向、或把「維持／觀望」當方向；方向與機率相反。
- 預測：定量錨與因素重複計算（p1 比錨更極端卻沒說明）。
- 輸出過長（約 4200 字上限，錯誤訊息會列最長的三段）。

**檢查只確認結構與一致性，不確認內容為真。** 數字、來源、因果判斷仍要靠作者查證，也靠讀者自己判斷。

## 回饋與校準

```bash
python3 scripts/due_check.py [預測題資料夾…]     # 開工先跑：到期的預測題與決策複查，及距離「可校準」還差多少
bun scripts/lite.ts --decision-log --file brief2.json --review-on 2027-04-01
bun scripts/lite.ts --decision-due                # 到期要複查的決策
bun scripts/lite.ts --decision-close --id … --followed yes|no|partly --result better|same|worse|unknown
bun scripts/lite.ts --decision-report             # 按信心統計；已結案 <20 筆只顯示「樣本太少」
```

預測題先 `--forecast-seal` 封存，結果出來後 `--forecast-resolve --file … --outcome 0|1`，再用 `--forecast-score` 比較直覺機率（p0）與查證後機率（p1）的 Brier。

## 目錄

```
SKILL.md        技能說明（給模型讀）
README.md       本檔
REFERENCE.md    資料流程、時間序列、過擬合檢定等細節
CHANGELOG.md    版本紀錄
ARCHITECTURE.md 架構與維護
DISCOVER.md / EMPIRICAL.md / BLINDSPOTS.md / SOURCES.md
scripts/        全部程式（lite.ts 為入口）、MANIFEST.sha256
```

狀態與紀錄檔放在 `scripts/` 下（`.lite_*.json`），可用環境變數指定位置：`LITE_STATE_FILE`、`LITE_DECISION_FILE`。

## 升級

- `--migrate --file old.json [--out new.json]`：舊格式升到目前版本；不覆蓋原檔，必須人補的欄位列在 `todo`。
- 每種檔案各有 `schema_version`，`--version` 可查。

## 目前證據狀態（誠實聲明）

- 全套自動測試通過（開發端 `dev/run_tests.sh`）。這證明程式行為與設計一致，**不證明建議正確**。
- 到目前為止，品質比較（有流程對無流程）多為作者自己出題、自己評分；外部盲評只有少數幾題。
- 預測校準：已結算題數極少，**尚無足夠證據說機率準確**。決策回饋要累積到 20 筆以上才有意義。
- 門檻、信心上限、權重多為起始值，沒有研究依據，請依自己的資料調整。

## 不是什麼

不是投資、法律或醫療建議；不取代專業判斷；不保證預測準確；也不是研究級的因果推論。
