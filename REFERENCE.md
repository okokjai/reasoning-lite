# REFERENCE（完整參考；舊版 SKILL.md 全文）

> 這份是各流程的完整欄位與檢查規則，按需查閱。入口與日常用法在 SKILL.md。

# reasoning-lite v3（Lite，TypeScript 狀態機）

推理交給模型原生思考；本協議只做「先承諾、抓原頁、程式稽核、誠實終止」。狀態機是 `scripts/lite.ts`（`bun scripts/lite.ts ...` 或 `npx tsx scripts/lite.ts ...`）。狀態檔 `scripts/.lite_state.json`，事件日誌 `scripts/.lite_events.jsonl`（只追加）。

## 核心：廣 → 深 → 分析 → 驗證 → 回饋（任何題目都先做，沒有資料也適用）
`--start` 對非 closed 題目會附上 `think` 引導。答案之前先做一張想法地圖：
1. **廣**：≥8 個不同家族的想法（`--create` 的算子：逆向、類比、拿掉限制、換尺度、換立場、事前驗屍、重定義目標、組合、缺席訊號、二階效應、資料缺口）。不要只列同一類。
2. **深**：每個想法寫機制鏈（≥3 個箭頭）、反例、可觀察的推論、競爭解釋。只有結論沒有機制的想法不算。
3. **分析**：找最弱的環節與互相矛盾處，淘汰並說明原因。
4. **驗證**：有資料→走下面的資料驗證流程；沒資料但可查證→走 open 路線抓原頁；兩者都沒有→答案裡明講「只是假說」。
5. **回饋**：驗證後 `--ideas-run-csv --domain <領域>` 自動寫入帳本；下次同領域 `--ideas-next --domain <領域>` 會顯示形式先驗（≥10 筆才採用，只排優先順序，不降門檻）。
`--idea`／`--ideas-quality` 不需要 CSV，可直接用來檢查想法地圖的廣度與深度。

## 成本紀律
- 只讀本檔，不預載其他文件；成本紀律限制的是檢索與工具次數，不限制你對想法做廣度與深度的思考。
- 開放題目標動作數 ≤ 10：登記草稿 1、search 1、fetch 2–3、capture 2–3、報告 1、audit 1–2、finish 1。
- 程式報錯就照錯誤訊息補做，不要改狀態檔，不要繞過守衛。

## Step 0 分流
`bun scripts/lite.ts --start --question "<題目>"`，輸出 route。已有未完成的任務時 `--start` 會報 E03，確定要覆蓋才加 `--force`：
- **closed**（可計算）：用 `--compute --label L --method m1 --expr "..."` 算一遍，再用另一個方法（另一個 method 名、不同算法）算一遍，最後 `--answer --label L`。兩個結果不一致（E65）就找出錯在哪，不可挑一個。表達式只能含數字與 `+ - * / ^ ( )`。open 路由的 `--compute`，算式裡 3 位以上的數字必須能追溯到已抓取的引文、反向查詢、日期、題目或先前的計算（可差 ÷100、÷1000、×100、×1000、1−x/100、100−x 的換算），否則 E69；確實是自己的假設時加 `--assume "原因"`，該標籤的結果不能當報告數字的來源。
- **medium**：直接答 + 結論卡（置信度、最弱主張、翻轉條件、盲點、決策含義），寫成報告後 `--audit --report 報告.md` 檢查結論卡（medium 只查結論卡，不查來源），再 `--finish` 得 DIRECT_ANSWER。
- **open**：走 Step 1–4。分流是關鍵字猜測，不準時用 `--start --question "..." --force --route closed|medium|open` 覆蓋（會記入事件日誌），並在結論卡註明。

## Step 1 先承諾（任何檢索之前）
寫 `registry.json`，然後 `--commit --file registry.json`。程式檢查並鎖定證偽條件：
- ≥2 個假設，每個有 `falsify_if`；至少 1 個 `is_rival_explanation: true`（對方的解釋，不只是反向結論）。
- 3–5 條主張，`class` 為 C3 事實／C4 因果預測／C5 價值判斷；至少 1 條 `key: true`（最薄弱、最影響結論）。
- `unlisted_failure_mode`：這題特有、清單沒列的失敗方式；沒有就寫「經檢查無」並註明範圍。
- **時效（commit 時宣告並鎖定）**：每條 `key` 主張必須寫 `max_age_days`（來源最多幾天前，>0），或寫 `time_sensitive:false`（不隨時間變）。題目含「目前／最新／價格／政策／牛熊…」等字時，至少一條 key 主張要有 `max_age_days`。抓頁時用 `--date YYYY-MM-DD` 給來源發布日；沒給或過期，`--finish` 最高只給 SUPPORTED_BUT_UNCERTAIN。
- 登記冊裡**不可預填**證據欄位（tier、source、domain、quote、date、fetched、negative_*）或假設的 `status`／`flip_if`，否則 commit 會 E12；它們一律由 `--capture`／`--negative`／`--resolve` 在證據抓完後寫入。

## Step 2 抓原始頁（預算 3 次）
- 搜尋只用來找 URL（最多 1 次）；事實必須來自 fetch 回來的頁面本文。搜尋只回標題時，下一步必須 fetch 最可能的 Tier1/2 頁。
- 把頁面本文存成檔，`--capture --claim C1 --url <網址> --tier <1-4> --pageFile <檔> --quote "<≤40 字逐字引文>"`。引文長度 8–40 字，必須是存檔頁面的逐字子字串，否則 E24／E25；稽核時會再用存檔頁面重驗一次。網址只收 http／https。
- **建議改用 `--fetch --claim C1 --url <網址> --quote "<≤40 字>" [--date YYYY-MM-DD]`**：由程式自己抓頁面（HTML 轉純文字、空白合併後比對引文），tier 由 `tiers.json` 白名單決定（未列＝Tier 3；社群／使用者生成站＝Tier 4），你不能自報。只收 text／html／xml／json、≤2 MB、重導 ≤5 次、逾時 15 秒；內網／本機位址擋下（E91）。PDF 等抓不了的，用上面的 `--capture`（呼叫者自附，tier 只能被白名單往下壓、不能往上抬）。
- **只有 `--fetch` 抓的主張能讓 `--finish` 給 SUPPORTED**；全部或部分靠 `--capture` 自附頁面，最高只給 SUPPORTED_BUT_UNCERTAIN（g.programFetch）。
- `tiers.json` 在 `--commit` 時記雜湊，之後被改動 E82；檔案不是有效 JSON 或 tier 不在 1–4 為 E83。可用 `LITE_TIERS_FILE` 指向別的檔。
- Tier1：監管、央行、國際組織原文、原始論文。Tier2：權威媒體或學術機構頁。Tier3：廠商、行銷頁，只能當線索，不能單獨支撐 key 主張。Tier4：論壇、社群。
- 至少需要 2 個「不同根網域」的 Tier1/2 頁（同一網域的多個頁面只算 1 個）。
- 分配：1 個核實 key 主張，1 個找反證。證據抓完後，對每個假設 `--resolve --hyp H1 --status selected|rejected [--flip "出現什麼就改判"]`；每個假設都要 `--resolve`（selected 或 rejected，g.resolved），選中的假設必須有 flip_if（g.flip）。`falsify_if` 在 commit 後被鎖，改動會 E80。
- 反證用 `--negative --claim C1 --query "..." --finding "..."` 記錄（兩者不可空白）；找不到要寫「未找到」，不可當成證明。

## Step 3 寫報告（結構固定）
1. 一句話結論。
2. 分層論述（2–3 層），每層寫成立的前提與邊界。
3. **競爭解釋** 放在正文，不放附錄，並說明取捨。
4. 1–2 個可遷移的概括。
5. 結論卡：置信度、**最弱主張**及其狀態、翻轉條件、盲點、決策含義（五項缺一，稽核 g.card 會 FAIL）。
每句事實標 [檢索]／[推斷]／[記憶]；[記憶] 不得寫得像有來源。報告裡超過 2 位的數字必須出現在某條 capture 的引文、反向查詢結果、`--date`、題目本身或非假設的 `--compute` 結果裡（主張自己的文字不算來源）；否則要在**該數字後面緊接**標記，例如 `88.5[推斷]`（標記只豁免它前面那一個數字，同一行其他數字照查）。有標記的數字要在報告寫一行「未驗證數字 N」（N＝實際標記個數），且 `--finish` 最高只給 SUPPORTED_BUT_UNCERTAIN。

## Step 4 稽核與終止
`bun scripts/lite.ts --audit --report 報告.md`。FAIL 就補（再 capture／negative／改報告），再 audit。通過後 `--finish`：
- SUPPORTED：稽核通過，且所有 key 主張都抓到 Tier1/2 頁面、不是單一來源。
- SUPPORTED_BUT_UNCERTAIN：稽核通過，但有 key 主張是單一來源或沒抓到 Tier1/2，或時效未過關（沒給日期／超過 max_age_days）。結論卡必須如實標註。
- UNVERIFIED_REPORT：稽核未過。不要把報告說成已驗證。
- 其他：COMPUTED_AGREED（封閉題雙算一致）、DIRECT_ANSWER（medium 結論卡通過）、ABORTED（`--abort`）。

## registry.json 格式
```json
{"hypotheses":[{"id":"H1","text":"","falsify_if":"","is_rival_explanation":false}],
 "claims":[{"id":"C1","text":"","class":"C3","key":true,"max_age_days":30,"single_source":false}],
 "unlisted_failure_mode":""}
```
capture／fetch／negative 會補上 tier、source、domain、quote、fetched 等欄位，不必手寫。

## 其他命令
`--status` 看狀態；`--sources --report 報告.md` 列出報告裡每個超過 2 位的數字出自哪裡（引文、反向查詢、date、compute，或 tagged／UNSOURCED），可當審計件；`--abort --reason "..."` 放棄任務（終止狀態 ABORTED）；連續 3 次命令失敗時程式會提醒，先讀錯誤再修，不要重試同一個命令；`--metrics` 從事件日誌算錯誤碼次數與終止狀態分佈；`--gate --messages m.json` 判斷使用者是否明確點名本 skill（共用 3.3.4 的 `router-heuristics.ts`，其正則寫死為 claude-reasoning，改名時要同步改）。

## 探針用：關閉單一守衛
環境變數 `LITE_GATES_OFF=g.quote,g.tier2x`。可關的守衛：g.programFetch、g.provenance、g.unverified、g.noPrefill、g.resolved、g.fresh、g.card、g.lock、g.routeOpen、g.commitShape、g.order、g.budget、g.quote、g.numbers、g.tier2x、g.key、g.negative、g.flip、g.weakest、g.rival、g.dualCompute。正式使用不要設。測試用 `LITE_NOW=YYYY-MM-DD` 可固定「現在」。

## 新增錯誤碼
E04 狀態檔損毀（不會被 --start 靜默覆蓋，需移開或 --force）；E28 `--date` 不是有效的 YYYY-MM-DD 或在未來；E66 `--answer` 只用於 closed 路由；E67 `--route` 必須是 closed|medium|open；E29 `--negative` 的 query／finding 不可空白；E68 兩種算法的算式相同（不算獨立，g.dualCompute）；E69 `--compute` 的算式含無法追溯的數字（或 `--assume` 沒寫原因）；E82 `tiers.json` 在 commit 後被改動；E83 `tiers.json` 無效；E91 `--fetch` 被擋（內網位址、不支援的內容型態、超過 2 MB）；E92 `--fetch` 失敗（無法解析網域、逾時、HTTP 非 2xx、重導過多）；E90 狀態被另一個 lite.ts 行程鎖住（5 秒後放棄，30 秒的舊鎖自動清除；`LITE_LOCK_WAIT_MS` 可調）。審計後再 capture／negative／resolve／compute，會作廢審計，必須重跑 `--audit` 才能 `--finish`（否則 E50）。

## 創意算子（任何領域通用）
`bun lite.ts --create` 列出 11 個與領域無關的想法算子（逆向、類比、拿掉限制、換尺度、換立場、事前驗屍、重定義目標、組合、缺席訊號、二階效應、資料缺口）。用 `--idea --lens <算子>` 記錄想法時，理由／預期／驗證文字必須真的用到該算子（否則 E103）；`--ideas` 顯示算子覆蓋率。算子只幫忙「想得更廣」，不保證想法正確：正確性仍須預先登記＋真實資料檢驗。

## 強制家族覆蓋
記錄想法時用 `--family <名稱>` 標家族；凍結時加 `--ideas-freeze --min-families N`，家族數不足 N 或單一家族占比超過 40% 會被拒絕（E109）。家族名稱自訂，適用任何領域。

## 迴圈：廣 → 深 → 分析 → 驗證 → 回饋
1. 廣：`--idea --family` 標家族，`--ideas-freeze --min-families N`。
2. 深：每個想法帶 `--mechanism "A→B→C"`（至少兩個箭頭）、`--condition`（適用條件）、`--counter`（反例）；`--ideas-freeze --deep` 檢查。
3. 驗證：外部檢定後 `--ideas-results-from`。
4. 分析：失敗想法用 `--idea-diagnose --id Dx --cause weak|wrong_sign|low_power|unstable|data_gap --next "下一輪怎麼改"`。
5. 回饋：`--ideas-round` 封存本回合（雜湊），下一回合新想法必須 `--parent` 指向已診斷的想法；舊回合想法不可改、不可刪（E101/E111）。
補充（迴圈強化）：`--deep --strict` 另要求 `--implication`（機制預測的另一個可觀察現象）；`--idea-diagnose --auto --rho --half1 --half2 --sign` 依結果自動判斷失敗原因；`--ideas-budget --horizons N` 顯示跨回合累計校正預算（想法數不因換回合歸零）。
補充（根因修補）：①檢定力閘門：想法記 `--effect`（預期 |ρ|）與 `--nsub`（條件子集樣本數），`--ideas-power --n --h --alpha` 算最小可偵測 ρ，`--ideas-freeze --power-gate --power-n N --h H` 拒絕不可檢定的想法（E114）；②兩階段：`--idea-screen` 記錄獨立樣本篩選（不耗預算），`--ideas-budget --stage confirm` 只給通過篩選的 ≤3 個想法（E115）。
補充（p 值校準）：`--ideas-calib --file placebo.json --kind <類型>` 記錄同類型隨機安慰劑特徵的 p 值（≥100 個）；`--p-calibrate --p X` 輸出校準後 p；確認階段 `--ideas-budget --stage confirm` 沒有校準或安慰劑數 < 1/α 會被拒絕（E116）。原始 p 值未經校準不可信。
補充（一鍵引導與基準）：`--ideas-next` 依目前狀態告訴你下一步（廣／深／凍結／驗證／分析／回饋／確認）與指令；`--ideas-budget --stage confirm --max-confirm N` 可宣告理由後提高確認名額（α 隨之縮小）。bench/ 內有合成領域基準（gen.py 隱藏真相、run_bench.py、rules.json），可用來在「有標準答案」的題目上檢查流程的辨別力與假陽性。

## 廣度與深度的客觀量尺（想法品質閘門）
- 每個想法記 `--form`（single/threshold/interaction/ratio/change/lag/regime/nonlinear/cross/event/other）、`--vars`（主變數）、`--impl-var`（推論用的另一個變數）、`--counter-var`（反例用的另一個變數）、`--rival`＋`--rival-var`（競爭解釋與可量測的混淆變數）。
- `--inventory a,b,c` 登記可用變數；`--ideas-gap` 列出未用變數與未用形式；`--ideas-quality` 給深度分（0–5）、形式分布、資料盤點覆蓋率、冗餘想法對；`--ideas-freeze --quality` 在深度均分 <4、單想法 <3、形式 <4 種、單一形式 >50%、覆蓋率 <50% 或有冗餘時拒絕（E117）。
- 深度不只是欄位填滿：驗證階段用資料檢查「推論是否成立」與「分層控制混淆變數後效果是否還在」，以 `--idea-deep-test --id Dx --impl 0|1 --rival 0|1` 記錄；兩者皆 1 才算「深度確認」，否則為「效果即使成立，機制敘述未獲資料支持」。

## 一條指令驗證任何表格資料（通用驗證器，ideas_tools.ts）
1. `--ideas-template` 印出想法 JSON 範本；`--ideas-import --file ideas.json` 一次匯入多個想法（走與 `--idea` 相同的檢查）。想法帶 `rule`（JS 條件式，欄位名即變數，如 `tickets>=2 && wait>=18`）與 `sign`（+1/-1 預期方向）。
2. `--ideas-freeze ... --quality` 凍結後，`--ideas-run-csv --csv data.csv --target <欄> [--max-confirm N --perms 20000 --placebos 600 --seed S]` 自動做：前半篩選（符號、|phi|≥0.03、前後半同號）→ 後半確認（≤max-confirm 個、α=0.05/k、精確排列檢定、安慰劑校準）→ 對確認者做深度檢查（`implvar` 推論、`rivalvar` 分層），並把狀態寫回想法。
3. 適用於列序隨機的表格資料（客戶、訂單、實驗）；時間序列請用原本的視窗＋循環位移流程。規則以本機 JS 執行，只對自己信任的想法檔使用。

## 結果學習層（帳本、信心校準、名額建議）
- 記錄想法時可加 `--confidence p`（你認為它會被確認的機率，事先寫）。
- 驗證完成後 `--ledger-add --domain <領域> --trial <批次>` 把結果寫入帳本（`LITE_LEDGER_FILE` 可改路徑；同領域同想法同批次不重複）。
- `--ledger-report [--domain d]`：各領域／形式／家族的確認率（Beta 後驗）、篩選通過後確認比例、信心的 Brier 分數與可靠度分箱、與常數基準的比較。
- `--confidence-adjust --p 0.5`：用帳本中信心相近的歷史紀錄校準你的信心（需 >= 20 筆含信心紀錄）。
- `--ideas-steer --n 8 [--domain d]`：UCB1 建議下一批各形式的名額（沒試過的形式至少 1 個，樣本小時只是建議）。
- 注意：不同領域確認率差異很大（本次帳本：BTC 0/25，合成流失 19/72），只在同領域內有資料時才採用本領域後驗。

## Holm 確認與真實資料壓力測試
- `--ideas-run-csv` 的確認階段改用 Holm step-down（對校準後 p 排序，逐一比 0.05/(剩餘數)），並自動提高 placebo 數量以支撐最小 alpha；deep test 只附在已確認者。
- realbench/（12 個真實資料集）：空假設 120 次僅 1 次誤確認；植入效應 precision≈0.99、recall≈0.49；真實目標以 10 次重切分檢查穩定性（無外部真值）。
- 限制：候選規則為自動生成、植入結果為半合成、篩選階段寬鬆（87/120 空跑通過）。

## 深度階梯（depth_ladder.ts）
`--ideas-run-csv` 對每個通過篩選的想法自動跑「若為真還應成立的後果」，不需手填變數：
劑量反應（分位單調）、門檻穩健（±10 分位點）、情境一致（其他欄位分層同向 ≥80%）、混淆調整（逐欄分層後保留 ≥50%）。
輸出 per[id].ladder（分數、rival=最能解釋掉它的欄位）、children_suggested（效應在某情境放大 ≥1.3 倍→條件化子想法，只用篩選半資料產生）、depth_tier（deep/mid/shallow，確認者）。
rival 有值＝疑似替身，不要當成因果。子想法需另外加入 --idea 再驗證（Holm 會變嚴）。
另修正：Holm 比較改用未四捨五入的 p（原 5 位四捨五入使大量假設時確認歸零）。

## 廣度引擎與冗餘檢驗（breadth.ts）
`bun lite.ts --ideas-discover --csv 資料.csv --target 目標欄 [--forms single,tail,and,xor,diff,product --screen-budget 5 --cap-top 60]`
自動產生約 1000+ 個多形式候選（單欄、兩尾 U 形、交互 AND/XOR、標準化差、乘積），方向由篩選半資料決定（sign=0），
篩選門檻依候選數自動調整（預期空跑通過數 ≤ screen-budget），近似重複（|φ|≥0.9）合併，確認階段用 Holm。
輸出 independent（扣掉被其他想法解釋掉的冗餘想法）、redundant、depth_tier、rival。
同一份 csv+target 只能探索一次（E118）；重跑＝偷看，需 --force --reason。
限制：只限 iid 表格；找到的是穩定關聯，不是因果。

## 時間序列模式（tsengine.ts）與交互真偽
`bun lite.ts --ts-discover --csv 序列.csv --target 前瞻結果欄 --h 結果視窗列數 [--skip 欄1,欄2 --windows 3,7,14,30 --shifts 1000]`
只用「當下以前」資訊衍生 變化/trailing z/波動 特徵（每個數值欄 ×視窗），再產生多形式候選；
篩選＝時間前半、確認＝時間後半（樣本外），確認用 Westfall-Young maxT：把結果序列循環位移（保留自相關與波動叢聚）取候選最大統計量為虛無分布，FWER 0.05。
同一份序列只能探索一次（E118）。確認 ≠ 因果；單一歷史路徑；功效很低時「找不到」不等於「不存在」（合成基準：0.3σ/天漂移只找回約一半）。
深度階梯新增 beyond_parts：交互/兩尾若成分單獨就解釋得一樣好 → 標記 rival 並提出更簡單的子想法。這是『標註』，不要拿來硬過濾（實測硬過濾會丟掉 10/107 真偵測、相關占比只 +2.5pt）。

## 擴展迴圈（expand）
`--ideas-discover` 預設開啟（`--no-expand` 關閉）：篩選半資料上為每個存活想法自動產生子想法——更簡單的成分（beyond_parts 失敗時）、效應放大的條件化版本、門檻 ±10 分位點細化——與父想法在同一次 Holm 確認中一起檢定（子想法只依賴篩選半資料，不偷看確認半）。
實測（真實資料 127 次植入）：找回 81.9%→85.8%、相關占比 70.6%→73.6%、誤判 0；空假設 3/66（4.5%，先前 2/66）。

## 架構與維護
執行期檔案在本目錄；原始碼的唯一真相在 `dev/`（含全部測試、黃金基準、`run_tests.sh`、`sync_to_skill.sh`）。
改動流程：改 dev/ → `bash run_tests.sh` 全過 → `bash sync_to_skill.sh` 同步到技能目錄。詳見 ARCHITECTURE.md。


## 策略層過擬合檢驗（DSR／PBO）
引擎的 Holm／maxT 處理「特徵與目標有沒有關係」；「試了很多策略後挑最好那個」是另一種過擬合，用這兩個指令（無狀態，輸入是每欄一個策略的每期報酬 CSV）：
`bun lite.ts --overfit-dsr --csv 報酬.csv [--col 欄 --trials N --sr-var v]`：Deflated Sharpe Ratio。多欄時 N=欄數、夏普變異由欄間估計；單欄必須給 `--trials`（真實試過的數量，含失敗者）。dsr>0.95 才算在 N 次嘗試後仍顯著；`psr_vs_0_naive` 是不校正的版本，兩者差距就是被「挑選」騙掉的部分。
`bun lite.ts --overfit-pbo --csv 報酬.csv [--slices 12]`：CSCV 的 PBO。純噪音約 0.5；植入真策略時接近 0。單一資料集變異大，0.2–0.5 別過度解讀。
實測（test_overfit.ts）：50 個噪音策略挑最好，naive 誤報 192/200，DSR 只有 1/200；真實 SR 0.20/期、T=1000 檢出 98%，但 0.12/期只有 26%（DSR 偏保守，不會提高檢出力）。


## 獨立驅動收斂與篩選預算（A32）
`--ideas-discover` 現在預設做兩件事：①`--screen-budget` 預設 20（原 5）：篩選半資料放寬門檻，確認階段的 Holm 不變，所以誤報不升（空假設 66 次誤確認 5→3 次、20→2 次）；②前向條件選擇：確認者依效應排序，每輪在已選規則的分層內做置換檢定，只有通過 Bonferroni 才當新的獨立驅動，其餘標為「被已選規則解釋」。輸出 `independent_cond`（真正的獨立驅動）與 `explained_by_selected`。`--no-conditional` 關閉。
量測（12 個真實資料集、植入單一結構、44 組）：獨立集合 4.5 條 → 1.1 條，且全為真結構；偵測 35→37/44（篩選預算 5→20）。注意：只做 iid 表格；`--ts-discover` 未套用（時序需要自相關穩健的條件檢定，尚未做）。

## A34 探索結果補機制：`--discover-explain`
`--ideas-discover` 找到的 independent_cond 規則只有統計證據，沒有機制。接著：
1. `--discover-explain --csv <f> --target <t>` → 對每條規則自動做描述性混淆掃描（以其他變數分層後效果還剩多少）、列出與規則最相關的候選推論變數，並寫出補寫模板 `<csv>.explain_template.json`。
2. LLM 填模板：機制（≥3 個箭頭）、可量測條件、反例變數、**推論變數＋方向**（規則成立時它應較高/較低）、競爭解釋＋混淆變數。推論變數與反例變數都不可已在規則內。
3. `--discover-explain … --import <填好的json>` → 每條規則分級：`mechanism_supported`（深度規則過、推論方向與資料一致且 |d|≥0.2、混淆變數分層後效果保留 ≥50%）、`mechanism_unsupported`（寫得完整但資料不支持——方向寫反、推論無差、競爭解釋未排除）、`statistical_only`（缺機制或深度不足）。
這是同一份資料上的描述性檢查，不是新確認；因果仍需新資料。`--start` 遇到「想法/假設/驅動因素」類題目（或加 `--ideas`）會顯示想法迴圈流程，不再給「直接答＋結論卡」。
模擬量測（25 組種子，真機制 x→m→y）：正確說法放行 11/13，錯推論變數與錯方向 0/13 放行；規則為 x∧m 這類含推論變數的合取式時無法補寫（已知限制）。

## A36 閉環修補（想法深度與正確性）
- **推論方向必須宣告**：想法加 `--impl-dir higher|lower`（規則成立時推論變數應較高或較低；import JSON 欄位 `impldir`）。舊版把推論方向寫死成「同向」，方向為「較低」的正確機制會被判 NOT held；`--ideas-quality` 對有 `--impl-var` 卻沒宣告方向者回報 fails。
- **`--ideas-run-csv` 預設做條件選擇**（`--no-conditional` 關閉）：輸出 `independent_cond`（真正獨立的驅動）與各規則的 `explained_by`；與中介變數相關的代理規則（如「人均登入少」）會被標為被解釋。
- **條件選擇的置換解析度修補**：舊版每候選置換 300 次，最小 p≈0.0033，候選 >16 時 Bonferroni 門檻低於此值，第二個以後的真結構永遠選不進；現改為解析式 z 排序＋對第一名做足夠次數置換。
- `--inventory` 可直接給 csv 路徑（讀表頭，`--target` 排除目標欄）。
- `children_suggested` 是在同一份資料上做子群探索的結果，包含雜訊欄位的子群，需新資料才能確認。

## A37 真實資料修補（列序、名額、回饋）
- **列序檢查與重排**：`--ideas-discover` / `--ideas-run-csv` 預設先檢查前後半各欄均值差（t>4.5 視為非隨機，輸出 `order_check`），再以固定種子重排後才分前後半。真實資料常按某欄排序（例：Fair 外遇資料，未重排時真訊號在前半消失）。時間序列請用 `--ts-discover`；iid 指令要保留列序用 `--keep-order`。
- **名額超額不再整批封鎖**：通過篩選數 > `--max-confirm` 時，先在篩選半資料上依「給定已選者後仍最強」排序（避免名額被代理規則占滿），確認前 K 個，其餘 `queued`（未確認、不算被否定、不寫入帳本）。要舊行為用 `--block-over-max`。
- **回饋層接上**：`--ideas-run-csv --domain <領域>` 自動寫入帳本；`--ideas-next --domain <領域>` 顯示該領域的形式先驗（≥10 筆才採用，只排優先順序，不降任何檢定門檻）。
- 無資料的題目：`--start` 會附上「廣深地圖」引導（`think`），不再把沒有 CSV 的問題導向 CSV 流程。

## A38：沒有資料表的題目（預測／判斷／決策）——`--forecast-*`

沒有 CSV 的題目不要硬導去 CSV 流程。預測或判斷題（會不會、機率、是否）用下面的流程；其他無資料開放題用 `--start` 給的廣深地圖。

1. `--forecast-template` 取得 JSON 範本。先寫 question、resolution（裁決來源與日期、字面陷阱）、**p0（直覺機率）**，再 `--forecast-seal --file f.json` 封存。封存後改 p0 或題目會被檢查擋下。
2. 找基準率（同類事件參照類與為何適用），再列 ≥6 個因素、≥4 個家族、正反各 ≥2。每個因素要有機制鏈（≥3 箭頭、≥4 不同節點）、反例、可查的觀察點。
3. 能查就查：查到的標 `checked` 並寫來源日期數字；沒查的維持 `unchecked`，公式只算半權重。
4. `--forecast-check --file f.json`：補到 ok:true。公式 = logit(基準率與 p0 等權平均) + 有上限（±1.2）的因素加減項。p1 離公式 >0.10 要寫 override_reason；**已查證因素 <50% 時 p1 離 p0 不得超過 0.08**（未查證的地圖不能單獨把你從直覺推開）。
5. 結果出來：`--forecast-resolve --file f.json --outcome 0|1`（地圖沒通過檢查不能結算，防事後補寫）。多題 `--forecast-score --files a.json,b.json --domain <領域>` 給 Brier（對 p0、基準率、公式、p1、硬幣），並把各因素家族「方向是否猜對」寫進帳本。
6. 答案必須同時給 p0、基準率、最終機率、最弱環節。n<20 的 Brier 差異不具統計意義，只用來看哪一步沒用。

實測限制（A38）：兩組各 8 題運動賽事，未查證時地圖沒有比直覺準。這個流程的價值預期來自第 3 步的查證，這一步尚未量測。

另：`--ideas-discover` 在 <1000 列時會輸出 `small_n_warning`；想法的 `--expect` 現在接受是非型說法（例：「該事件在期限前發生」）。

## A39：沒有資料的開放題——可檢查的廣深地圖 `--map-*`（取代純提示文字）

適用：解釋、比較、方案、決策這類沒有資料表、也不是機率預測的題目（預測題用 `--forecast-*`）。單一事實查詢和閒聊不需要。
1. `--map-template`：範本與 11 種想法產生算子。先寫 question 與 scope（這個答案支持什麼決定）。
2. **廣**：≥8 個想法、≥5 個家族、≥4 種算子。機器會比對各想法機制文字，相似度 >0.5 視為同一想法換名字。第一個想法優先質疑題目前提是否成立。
3. **深**：每個想法有機制鏈（≥3 箭頭、≥4 不同節點）、反例、可查觀察點、競爭解釋（必須是同一現象的另一個原因，與自己的主張或反例太像會被擋）。
4. **分析**：至少一組互相衝突或放大的想法（tensions）、淘汰至少一個（eliminated）、最弱環節、什麼證據會改變結論。
5. **驗證**：能查的去查。標 `checked` 必須附 evidence 和 `evidence_scope`：`direct`（直接檢驗該主張）或 `indirect`（只是背景，不算查證機制）。信心最高的 3 個想法至少 1 個 direct 查證，否則要寫 `verification_blocked` 說明為何不能查。信心最高的想法未查證時，整體信心不得 >0.75。
6. `--map-check --file m.json` 補到 ok:true，`--map-render --file m.json` 產出答案骨架：依信心排序、標明「已查證（直接）／背景佐證（間接）／假說，未查證」、強制列出最強反對意見與需要揭露的未查證想法。答案要照這個骨架寫，不能把假說說成結論。
限制：機器檢查結構與一致性，不能判斷想法內容好不好；競爭解釋的品質仍要靠你自我挑戰。

## 生產級檢查
- `python3 dev/fuzz_cli.py`：對每個指令跑無參數、垃圾參數、不存在檔案、壞 JSON、`null`/陣列 JSON、空 CSV，任何內部崩潰或逾時都算失敗（A39：621 次，0 崩潰）。
- `bash dev/run_tests.sh`：全套測試，必須輸出 ALL PASS。
- 壞輸入一律回 `ERROR Exxx: 說明`，不得出現 `INTERNAL`。
- 舊指令索引（未在上文逐一說明者）：`--agenda --angle --batch --final --fingerprint --idea-result --idea-rm --ideas-html --insight --lenses --probe --skeleton --snapshot-check --surprise`，用法見各指令的錯誤訊息與 `dev/ARCHITECTURE.md`。

## A40：地圖的挑戰回合、壓力測試、錯誤訊息
- `--map-check` 新增 `challenges`：信心最高的 2 個想法都要被挑戰一次（新角度的反對論點，不得重複 rival/counter）。結果 weakened 就必須下調信心至少 0.05；refuted 就必須把該想法改成 refuted。下調後排名會變，新的前 2 名也要被挑戰，直到穩定。
- 大 CSV：`--ideas-discover`／`--ideas-run-csv` 超過 50000 列時以固定種子抽樣（`--max-rows` 可調），輸出 `order_check.subsampled`。20 萬列約 160 秒。
- `python3 dev/stress_cli.py`：8 個並行讀、6 個並行寫同一 state 不得損毀或遺失寫入；20 萬列 CSV 與 400 想法地圖必須在時限內完成。
- 缺參數時錯誤訊息會附上該指令的用法；找不到 CSV 會顯示路徑；沒有狀態會提示 `--start`。

## A41：輕量因果欄位（地圖）
- 每個想法標 `causal_level`：`association`（只有相關）｜`mechanism`（有機制與推論支持，至少一項 checked）｜`intervention`（有介入或準實驗證據，必須 checked 且 direct）。
- 挑戰回合時，反駁請從新角度提出（因果倒置、第三變數、選樣偏差、時間順序），但不強制欄位：A41 試做顯示 confounder／reverse／identification 三欄沒有擋下任何真問題，已撤掉。
- 結論若出現因果用語（導致、造成、引起、使得…），而信心最高的想法只有 `association`，`--map-check` 會擋下：改成「與……有關」，或補到更高的證據強度。
- `--map-render` 會在每個想法前標示【僅相關／有機制支持／介入證據】。
- 這是結構檢查，不是因果推論：不會替你找混淆變數，也不判斷識別策略是否可行。

## A42：單一入口、定量錨、查證實驗
- **不知道走哪條流程時先跑 `--go --question "…"`**：不建立狀態，回傳 data（有 CSV）／forecast（機率、會不會、門檻）／map（沒有資料的開放題）及下一步指令。判斷不對就用 `--flow data|forecast|map` 指定。
- **預測題的定量錨（anchor）**：門檻類題目（價格、利率、指數是否高於某值）查到目前水準後，在 forecast JSON 加 `anchor`：`lognormal{current,threshold,direction,vol_annual,days}`、`normal{current,threshold,direction,sd}` 或 `market{p}`（市場隱含機率），並附 `source` 與 `as_of`。有錨時先驗 = 0.7·logit(錨) + 0.15·logit(基準率) + 0.15·logit(p0)（權重在結果出來前決定，未經驗證）；p1 離錨 >0.10 要寫 override_reason；證據閘門改以錨為準，不再限制 p1 離 p0 的距離。錨的波動率是你估的，不是事實。
- **為什麼要有錨**：fc4 發現，已查證因素 ≥50% 時 |p1−p0| ≤0.20 的閘門，會擋住「證據非常確定時合理的大幅調整」（例：BTC 約 4.6 萬、門檻 10 萬，p0 0.5 應調到 0.03）。
- 實驗進度：fc4 的 8 題已封存，7 題要等 2027-01-15 結算（見 fc4/README.md）。

## A43：資料路徑時間順序、地圖標籤誠實度
- `--ideas-discover`／`--ideas-run-csv` 加 `--time-col <欄>`：依該欄排序、不重排；前半篩選、後半（較晚期）確認，所以確認回答「規律在較晚時期是否仍成立」。超過 `--max-rows` 時依時間序等距抽樣。欄位不存在 → E107。資料有時間欄、且效果可能衰退時用；沒有時間意義的表格維持預設（固定種子重排）。
- 合成資料（效果只在前 40% 時間）：`--time-col` 確認 0/10，全程存在的效果仍確認 9/10（預設重排 10/10）。代價是約少一成檢定力。
- `--map-render`：被挑戰標為 weakened 的想法，標籤加「，挑戰後已削弱」，避免標籤（例如「有機制支持」）與自己承認的缺口互相矛盾。

## A45：決策簡報（`--brief-*`）——沒有資料表的題目，預設交付「可決策、可執行」的簡報
- 為什麼：A44 的受控對照發現，原本的地圖流程交出的是研究報告（長、想法清單、沒有行動），讀者不知道怎麼決定。skill 的目標是「深度推理之後讓人能決策與執行」。
- 路由：`--go --question "…"` 沒有資料表、不是機率題 → 預設 `brief`；只要原因分析加 `--explain-only`（走 `--map-*`）。純解釋題也轉成決策含義：沒說決策者就替讀者假設一個，寫在 `decision_maker`（`assumed:true`＋`assumption_note`），輸出會標明「我替你假設」。
- 流程：`--brief-template` → 填 → `--brief-check --file b.json`（補到 ok:true）→ `--brief-render --file b.json`。
- 必備（機器會擋）：
  - ≥3 個選項，必含「維持現狀」（kind=do_nothing）；
  - 建議＋信心（高／中／低，不用小數）；信心「高」需 ≥1 筆強證據（research／official）且沒有缺關鍵資料；沒有證據信心只能是低；
  - ≥2 條判斷規則：可量測條件→選項；每條門檻標依據 `evidence`（要對上證據 id）／`heuristic`／`assumption`；規則不能全導向同一個選項；起始門檻在輸出自動標「非研究結論」；
  - 先查什麼（怎麼查、多久、結果如何翻轉建議）；信心非高或缺關鍵資料時第一步必須是 check；
  - 執行步驟、可逆性、停損；風險與預警（怎麼察覺）；≥2 條反對意見與回應（全部標「部分成立」會警示）；
  - 證據：來源類型（research／official／encyclopedia／news／vendor／opinion／memory）、年份、適用範圍；`year_of_fact`＞`explains_period_end` 會擋（證據事實晚於它要解釋的時期）；
  - ≥3 條關鍵主張，basis 是證據 id 或 `from_memory`；憑記憶的主張在輸出中標「憑知識、未查證」，不丟掉也不假裝查過。
- 機器查不到的：門檻合不合理、規則之間是否一致、證據內容是否真的支持主張（這些仍靠人審）。
- `--map-*` 補兩項檢查：`evidence_year` 與 `explains_period_end` 並填時查年代；`source_type` 為 vendor／opinion／memory 時不能標 `evidence_scope: direct`。

## A46：決策簡報加嚴與「解釋題」流程（--answer-*）
- 路由 `--go --question "…"`：有 CSV→資料流程；機率題→`--forecast-*`；「為什麼/原因」且不含決策詞→`--answer-*`；其餘（要不要、該不該、怎麼規劃…）→`--brief-*`；`--deep`→舊想法地圖；`--explain-only` 只要原因分析。
- 簡報規則改為結構化：每條 {if, metric, measure, op, value, basis, then_option}，同指標區間矛盾會擋、空檔會警告；必有 `rules_default`。**規則由上而下，第一條成立者優先**；不同指標導向不同選項的規則會警告順序（例外規則要排前面）。
- 字數上限：欄位各有上限，整份輸出簡報 ≤3500 字、解釋 ≤3600 字；沒有依據的門檻自動標「起始門檻／假設，非研究結論」；憑記憶的主張單獨列出「憑知識、未查證」。
- 解釋題（--answer-*）：3–6 個依信心排序的解釋，各有機制鏈、反例、可查點、競爭解釋、證據強度標籤（僅相關／有機制支持／介入證據），結論句不得用「導致」除非最高信心解釋有介入證據；必須寫「對你的含義」（至少 2 個情境）。
- 經驗教訓：查證要看原文——A46 自查時發現兩處措辭與來源有出入（把「雙標水法精度 5%」寫成攝取誤差、把推論寫成論文結論），修正後才定稿。

## A47：指標看板（--board-*）——總經／景氣／多因素整合
- 何時用：要整合十幾到幾十個指標（CPI、PPI、失業、初領、M2、利差…）再得出機率與決策。`--go` 看到「宏觀、總經、經濟數據、衰退、景氣循環、多項指標」會導向這裡；指標少於 8 個請改用 `--forecast-*` 或 `--brief-*`。
- 流程：①取數前先寫 `prereg`（p0、上調／下調條件各 ≥1 條）與 `required_families`（≥3 個家族），sha256 留底，之後不能增刪家族來挑故事；②取數：每個指標記數值、資料所屬期間（asof）、頻率、來源與來源類型；搜尋結果常混舊年份版本，要核對；③寫 conflicts 與 ≥3 個互斥情境；④`--board-check` 補到 ok:true；⑤`--board-render` 取得看板；⑥再用 `--forecast-*` 封存機率、`--brief-*` 寫成決策。
- 機械檢查：過舊指標自動排除且不能被情境引用（日 45／週 21／月 75／季 150／事件 120 天）；每個預登記家族要有 ≥2 個新鮮指標，否則要在 `insufficient_ack` 承認；**家族內部同時有支持與反對的指標、與整體多數方向相反的家族，都必須在 conflicts 被解釋**；情境機率總和 1、每個情境有支持／反對的指標與推翻條件；`final.p1` 必須等於情境加權（或寫明理由）；p1 相對 p0 的移動必須追溯到預登記條件；信心由證據組成決定（官方／研究占比、缺漏數量）。
- 限制：數據多半經新聞轉述，不是資料庫；各情境內的條件機率是判斷；不是個人化投資建議。取數成本高（試跑約 30 次搜尋與讀頁）。

## A48：所有人讀輸出統一成「看板風格」
- 版面：**結論卡**（最前面，看完這一塊就能停）→ 表格（證據、規則、先查、風險、想法結果）→ 衝突／反對意見 → **資料限制（自動產生）**→ **下一步**。共用函式在 `cli_style.ts`。
- 套用範圍：`--brief-render`、`--answer-render`、`--map-render`、`--board-render`，以及新增的 `--ideas-report [--file run.json]`（資料路徑；run.json 是 `--ideas-run-csv` 的輸出，沒給也能報告，只是少了獨立驅動與安慰劑校準）。
- 沒改的：各指令的檢查、欄位、JSON 輸出、封存與結算；判斷用的 JSON（check、forecast、ledger 等）維持機器可讀，不加版面。
- 「資料限制」由欄位自動算出（證據強弱組成、憑記憶主張數、缺少的資料、起始門檻、同時檢定數、資料列數過少…），不靠人寫，所以不能漏報。

## A49：資料價值規則與共用決策區塊
- 簡報的 `recommendation.blocking_data` 每項要標 `flips_choice`（查到後會不會翻轉選擇）與 `cost`（低|中|高）；`flips_choice=false` 必須寫 `if_not_checked`。只有「會翻轉且成本非高」才強制第一步先查；第一步若是行動，要寫 `plan.steps[0].no_regret`（為什麼不論查到什麼都不浪費）。`recommendation.fallback_option` 必填（若現在非選不可選哪個）。
- 所有流程的結論卡第一塊是同一個決策區塊：現在做什麼／若非選不可／改做條件／停損與複查。簡報與資料報告由欄位自動推導；看板必填 `decision`、解釋題必填（`--explain-only` 例外）、想法地圖可選。`switch_if.when` 與 `stop_loss` 必須可量測（含數字或比較）。
- `--decision-mix --files a.json,b.json,…`：看多份簡報的建議類型與第一步是否過度集中（>70% 提醒，只是提醒）。

## A50：先問再答（intake）
- 關鍵資料只有讀者知道、答案會翻轉選擇、查起來不貴時，簡報前先問：`--intake-template` → `--intake-check` → `--intake-render` 給讀者。每題要是具體問句、寫兩種答案各導向哪個選擇（若 X 則…，若 Y 則…）、附不回答時的預設假設；2–4 題。
- 讀者回答後把 `answers` 填回同一個檔；簡報的 `intake`（answered／assumed）會顯示在結論卡與「讀者提供的資料與假設」表。讀者不回答就用預設假設並標明。
- 沒有 intake、卻有「會翻轉且便宜」的缺資料時，`--brief-check` 會警告。

## A51：選項差異、可行性、具體性
- 每個選項必填 `feasible`（可行|條件可行|不可行、basis=證據 id 或 from_memory、條件可行要寫 condition）：建議與 fallback 不能是「不可行」；建議的可行性憑記憶時警告（資格、規則、價格請先查證）。
- 選項不能互相太像（名稱／優缺點相似度）、不能複製貼上相同的優點或缺點；沒有任何規則會選到、也不是建議／預設的選項警告為可能湊數（可用 `dominated_by` 說明）。
- `recommendation.why` 必須引用證據 id、讀者回答或決定中的具體事實；`risks[].early_warning` 必須可量測（有數字或比較）。
- 已知限制：用不同措辭重寫同一個選項（例如三種買組屋的變體）檢查不到；證據與建議的關聯（證據是否真的支持建議的關鍵主張）檢查不到。

## A52：證據與建議的關聯、易變事實
- 每筆證據必填 `supports`（它支持或針對哪些選項的 id）。信心上限只算「支持建議選項」的證據：信心「中」需要至少 1 筆支持建議選項的強證據或 2 個不同來源；「高」需要 2 筆來源不同且支持建議選項的強證據。證據都不是針對建議選項時，信心只能是「低」。
- 憑記憶、含數字的主張（價格、利率、規則、日期）自動標為易變事實：結論卡與資料限制會列出；信心「高」時擋。能查就查。
- `options[].feasible.basis` 必須是 `from_memory` 或證據 id。
