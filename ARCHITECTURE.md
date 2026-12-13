# lite.ts 架構與維護指南

## 設計原則
1. **統計核心是純函式**：不碰檔案、不碰狀態，可單獨單元測試。
2. **管線分階段**：篩選 → 擴展 → 去重/截斷 → 確認 → 冗餘；每階段一個檔案、介面固定。
3. **確認策略可替換**：iid 表格（Holm + 安慰劑）與時間序列（maxT + 循環位移）各是一個 `Strategy`，新資料型態只要加一個策略。
4. **CLI 很薄**：`lite.ts` 解析參數、讀寫檔、呼叫引擎，不放統計邏輯。
5. **外部 import 路徑不變**：`ideas_tools.ts` 是門面（facade），重新匯出其他檔案。

## 檔案地圖（ideaphase/ 與 lite2/ 相同）
| 檔案 | 職責 | 依賴 |
|---|---|---|
| `lite.ts` | 入口（224 行）：指令表 `cmds`、`acquire` 鎖、`run`；並重新匯出相容名稱 | `cli_*.ts` |
| `cli_core.ts` | CLI 共用基礎：狀態讀寫/鎖、參數、`die`、LENSES、freshness、calc、快照驗證 | 無（其他 cli_* 都依賴它） |
| `cli_flow.ts` | 流程：start/abort/batch/fingerprint/lenses/gate/metrics/finish/snapshot-check、route | core |
| `cli_evidence.ts` | 證據：commit/capture/fetch/resolve/negative/compute/answer/final/sources | core |
| `cli_audit.ts` | `--audit` 與 `auditReport` | core |
| `cli_explore.ts` | 探索：angle/implication/power/insight/skeleton/probe/next/surprise/agenda | core |
| `cli_ideas.ts` | 想法管理：create/idea/idea-rm/idea-result/ideas/ideas-results-from/ideas-html/inventory | core |
| `cli_ideas_quality.ts` | 想法品質：quality/gap/next/power/screen/budget/diagnose/deep-test/template/round/freeze | core |
| `cli_ledger.ts` | 帳本與校準：ledger-add/report、confidence-adjust、ideas-steer/calib、p-calibrate | core |
| `overfit.ts` | DSR、PSR、最短觀察期、PBO（CSCV）；零依賴，依 Bailey & López de Prado 公式 | 無 |
| `cli_overfit.ts` | `--overfit-dsr`、`--overfit-pbo`（無狀態，讀 CSV） | core、overfit |
| `cli_discover.ts` | 資料驅動探索：ts-discover、ideas-discover、ideas-run-csv、ideas-import | core |
| `ideas_tools.ts` | 門面：重新匯出 | — |
| `stats.ts` | mulberry32、mean、diffStat、permP、tsMaxT、zTwoSided | 無 |
| `data.ts` | parseCsv、compile（規則字串→函式） | 無 |
| `types.ts` | IdeaSpec、Opts、Ctx | 無 |
| `screen.ts` | screenIdea、dedupePassed、capPassed（只用篩選半） | stats, data, depth_ladder |
| `expand.ts` | refineRule、makeChildren（子想法，只用篩選半） | types |
| `confirm.ts` | Strategy（iid/ts）、evaluateAll、decide、deepChecks（只用確認半） | stats, data, depth_ladder |
| `conditional.ts` | 前向條件選擇：把同一結構的副本與相關替身收斂成獨立驅動（分層置換檢定） | stats |
| `redundancy.ts` | 確認者之間的冗餘檢驗 | stats |
| `runcsv.ts` | 編排各階段 | 以上 |
| `depth_ladder.ts` | 深度階梯：劑量反應、門檻穩健、情境一致、混淆調整、beyond_parts | 無 |
| `breadth.ts` | 多形式候選產生（單欄、兩尾、AND/XOR、差、乘積） | 無 |
| `tsengine.ts` | 時間序列特徵衍生（只用當下以前資訊） | 無 |
| `ledger.ts` | 帳本、校準、探索分配（學習層） | 無 |
| `attic/` | 舊版備份（可刪） | — |

## 資料流（`--ideas-discover` / `--ts-discover`）
`CSV → (tsengine 衍生特徵) → breadth 產生候選 → runCsv：篩選(前半) → 擴展 → 去重/截斷 → 確認(後半, 策略) → 冗餘 → 輸出`
鐵則：**篩選半與確認半嚴格分開**；子想法只能由篩選半產生；同一份 csv+target 只能探索一次（E118）。

## 怎麼改（常見需求）
| 需求 | 改哪裡 |
|---|---|
| 新增候選形式 | `breadth.ts`（加 push），並在 `test_breadth.ts` 加一例 |
| 新增深度檢驗 | `depth_ladder.ts`（加一個 rung；注意 children/rival 的語意），`test_depth.ts`/`test_parts.ts` |
| 新資料型態（如面板） | `confirm.ts` 新增一個 `Strategy`；`runcsv.ts` 選策略；加 CLI 指令；加合成基準 |
| 調整資料切分 | `Opts.screenFrac`/`embargo`（runcsv.ts）；A28 量測：50/50 最佳，勿改預設 |
| 調整篩選門檻 | `screen.ts` 的 `screenIdea` |
| 新增 CLI 指令 | 對應群組的 `cli_*.ts` 加 `cmd*`（要 export）+ `lite.ts` 的 `cmds` 表 + SKILL.md + `test_cli_cover.py` 的正常/錯誤路徑 |
| 改統計 | `stats.ts`，**同時**更新 `fixtures/golden_expected.json` 並在報告說明為何行為改變 |

## 測試
- `bash run_tests.sh`：全部一次跑（任何失敗→非 0）。
- `test_golden.py`：固定種子輸出必須與 `fixtures/golden_expected.json` 逐位相同。重構（拆檔/改名/格式化）後必跑，這是「行為不變」的證明。
- `test_core.ts`：統計原語、各階段、策略可替換、冗餘，不經 CLI。
- 其餘為 CLI 行為測試（凍結、防竄改、快照、迴圈、discover、ts-discover）。
- 新增測試檔：記得把新 `.ts` 加進各測試的複製清單（`shutil.copy` 那行）。

## 已知限制（維護者須知）
- 只支援 iid 表格與單一時間序列；面板/多資產未做。
- 基準與測試資料多為合成或半合成；證據等級見各報告。
- CLI 已依群組拆成 `cli_*.ts`（拆分前後 1009 次呼叫的 CLI 輸出逐位相同，見報告 A27）。cli_core 仍偏大（約 550 行），之後若成長可再依「狀態/參數/快照」拆。五個寬鬆指令（--ideas-steer 等）無錯誤路徑，是設計如此。
- 規則字串以 `new Function` + `with` 在本機執行：只對自己的想法/資料使用，不要餵不信任的規則。
- 行為變更的紀律：一次改一個變數，先寫預先登記，再量測；負結果也要記（例如 beyond_parts 當硬過濾失敗）。

## 已移除（A31）
BTC 專用配方流水線：`--ideas-from`、`--ideas-loop`、`--ideas-from-inventory`、`--payoff-results-from`、`--ideas-export`、`--ideas-report`，以及 dir_pipeline.py／idea_loop.py／freeze.py／new_ideas.ts／mockrun.py／contract_test.py。原因：綁死 BTC 探索輸出格式，與領域通用目標衝突；通用路徑 `--ideas-discover`／`--ts-discover`／`--ideas-run-csv` 已取代。備份在 refactor/pre_prune。

- cli_explain.ts（A34）：`--discover-explain`，對 discover 的 independent_cond 做混淆分層掃描＋機制補寫驗證（讀 `<csv>.discover_out.json`，由 `--ideas-discover` 寫出）。測試 test_explain_cli.py。

- A36：conditional.ts 改為 z 排序＋對第一名自適應置換（根因：置換 300 次的解析度低於 Bonferroni 門檻）；Idea 新欄位 impldir（推論方向）；--ideas-run-csv 啟用條件選擇；--inventory 可讀 csv 表頭。

- A37：cli_discover.ts 新增 prepRows（列序檢查＋固定種子重排）；runcsv.ts 超額時改為條件式排序＋排隊（conditional.ts 新增 rankOnly）；cli_ledger.ts 匯出 ledgerAddFromState／domainPrior；cli_flow.ts 的 --start 區分「有資料」與「無資料」題。測試 test_realdata_cli.py。

## A38：cli_forecast.ts
無資料表題目的獨立流程：template/seal/check/resolve/score。aggregate() 是唯一的機率公式（先驗池＋有上限加減項）；checkForecast() 含廣度、深度、封存、證據閘門檢查。score 以 ledgerAddRaw 寫帳本（因素家族方向命中）。與 CSV 想法迴圈完全分離，不共用 state。

## A39：cli_map.ts 與強韌性
cli_map.ts：無資料開放題的地圖檢查（廣：數量／家族／算子／機制相似度；深：機制鏈／反例／觀察點／競爭解釋；驗證：evidence_scope、top3 直接查證；回饋：淘汰、改變結論的證據）。renderMap 強制揭露未查證想法。
強韌性：data.ts parseCsv 對空表丟 liteCode=E106，lite.ts 轉為 LiteError；所有以 --file 讀 JSON 的指令拒絕 null／陣列／壞 JSON（E105）。fuzz_cli.py 納入 run_tests.sh。

## A40
cli_map.ts 加 challenges 檢查（回饋迴圈）；cli_discover.ts prepRows 加 --max-rows 抽樣；cli_core.ts need() 缺參數時附用法；stress_cli.py 併發與大檔測試納入 run_tests.sh。

## A42
cli_flow.ts 加 cmdGo（單一入口，無狀態）；cli_forecast.ts 加 anchorP 與有錨的先驗池／閘門；修正 cli_map.ts 在 A41 引入的 checked_share 字串拼接錯誤（NaN）。

## A43
- cli_discover.prepRows：`--time-col` 分支（排序、不重排、等距抽樣、order_check.mode="time"，E107）。
- cli_map.renderMap：weakened 標籤。test_time_cli.py（4）、test_map_cli.py（34）。

## A45
- cli_brief.ts：決策簡報（template/check/render），E121；cli_flow.cmdGo 預設 brief，--explain-only → map。
- cli_map.ts：evidence_year／explains_period_end 年代檢查、source_type 檢查。test_brief_cli.py（22）、test_map_cli.py（37）。

## A47
cli_board.ts：指標看板。checkBoard（新鮮度、家族覆蓋、衝突覆蓋、情境、預登記追溯、信心天花板）、renderBoard（結論卡、家族表、衝突、情境、缺口、自動資料限制）。cli_flow.ts 新增 MACRO_RE → board 路由與 --flow board。

## A48
cli_style.ts：card／table／section／evidenceMix／autoLimits／nextSteps。cli_report.ts：--ideas-report（讀狀態＋可選 run.json）。brief／answer／map／board 的 render 前置結論卡、後置自動資料限制與下一步；check 與欄位不變。

## A49
cli_style.ts 新增 DECISION_TEMPLATE／decisionProblems／decisionLines；cli_brief.ts 新增 blockers()/mustCheck()（資料價值規則）、cmdDecisionMix；board/answer/map/report 接上決策區塊。測試：test_decision_cli.py。

## A50
cli_intake.ts：--intake-template/check/render（先問再答）；cli_brief.ts 新增可選欄位 intake 與無 intake 警告；cli_flow.ts 簡報路由加入先問步驟。測試：test_intake_cli.py。

## A51
cli_brief.ts：feasible／選項相似度／孤兒選項／why 具體性／early_warning 可量測；測試在 test_brief_cli.py（59 項）。

## A52
cli_brief.ts：evidence.supports、信心上限按支持建議選項的證據計算、volatileClaims（易變事實）、feasible.basis 驗證；測試在 test_brief_cli.py（69 項）。

## A53
版本與升級：selfcheck.ts（獨立、不 import 本地模組；VERSION／BUILD／runSelfcheck）、cli_release.ts（--version／--migrate／--selfcheck）；各 schema 檔有 schema_version（brief 4、answer 2、board 2、intake 1），checkSchema 在 check 時報缺／過新／過舊。--migrate 不覆蓋原檔、不編內容，只補機械可補的欄位並列出 todo。
路由：cli_flow.ts 的 isMacro（≥2 個總經指標才走看板）、FORECAST_LOOSE、DECISION_STRICT。
出貨：release_files.txt（白名單）＋ release.sh（同步→全套測試→組包→MANIFEST.sha256→解壓後煙霧測試），產出 dist/lite-reasoning-v<版本>.zip；包內結構 SKILL.md／REFERENCE.md／scripts/。
回歸集：bench/（good／bad／legacy／route.json），由 test_bench_cli.py 跑；test_skill_doc.py 檢查 SKILL.md 入口在前、體積、指令存在。
