# 12 月 8 日跨日排程與美股日線缺漏：診斷、修正及驗收

## 結論與證據界線

12 月 4 日提交 `19674577ee2fe22f1f467a482c897fe9244d92b5` 的排程有跨紐約午夜缺陷。Run [48009672084](https://github.com/foxicall/martin-luk-app/actions/runs/48009672084) 的 workflow 雖顯示 success，實際抓取及發布步驟都是 skipped；不能把 37 項測試通過當作行情更新成功。

- 工作建立時間：2026-12-08 07:19:44 UTC（紐約 12/08 02:19）。
- Gate 執行時間：07:19:53 UTC；cron 為 `0 22 * * 1-5`。
- 最近匹配時點是 **12/07 22:00 UTC／紐約 17:00**，已延遲 9 小時 19 分。
- 舊碼以執行當地日期 12/08 計算尚未到來的 12/08 22:00，因而跳過。即使只改日期，原有 6 小時上限仍會拒絕這次工作。
- 舊測試只涵蓋 UTC 跨日而紐約尚未跨日的 00:20 情境，沒有覆蓋本案。

## 4,425 筆缺漏不是這次跳過所產生

固定快照分支 SHA：`e55d330a7f8a4c204e65c629c069b7908703f014`。

`volume-latest.json` SHA256：`dc8fc504f6c32ad35a456ff508b8a526a843689219ea579924a7c31bd88a838c`。

該快照來自另一個手動 Run [47967507301](https://github.com/foxicall/martin-luk-app/actions/runs/47967507301)，12/08 02:02–02:24 UTC 已完成，早於 07:19 的跳過。31 頁 SHA256、7,546 個唯一代號及 manifest 統計均已核對。

| 日線狀態 | 台股 | 美股 |
| --- | ---: | ---: |
| 完整 | 1,974 | 1,043 |
| 最新收盤待齊 | 0 | 4,425 |
| 其他欄位缺漏 | 7 | 18 |
| 歷史不足 | 2 | 36 |
| 報價過期 | 5 | 24 |
| 日線時序異常 | 0 | 12 |

4,425 筆皆為 12/07 的 `close`、`adjclose` 缺漏，已確認歷史只到 12/04；兩個 Yahoo host、三次來源／區間嘗試均留下 `latest_session_pending` 診斷。舊歷史的 `eligible` 全為 false。既有管線因兩來源一致缺末筆且歷史可用，將這批資料延至下一輪重取（`recovery.deferredLatest=4425`）；排程跳過失去了該輪重試機會，但沒有製造這批缺值。

12/08 12:13–12:15 UTC 限量抽查 AAPL、ASML、NVDA，兩個 host 共六個公開回應已含 12/07 close／adjclose，解析為完整。**這只證明三檔在後續取樣時恢復，不能代表全部 4,425 檔恢復。** 歷史快照保存的是診斷與嘗試紀錄，沒有當時完整 Yahoo HTTP body；不能宣稱已獨立重放當時來源回應。

機器可讀證據見 [evidence/20261208](evidence/20261208)。

## 程式修正

1. `volume-schedule.mjs` 分開固定 `eventCreatedAt` 與實際 `now`。依原 run 的 `created_at` 回推最近 UTC 工作日 cron，再以該市場日期驗證收盤＋一小時。延遲補執行窗明訂 18 小時；過期明確回報，不把 rerun 改派成新交易日。保留 DST、休市、提前收盤與無效候選時段排除。
2. Workflow 拆成唯讀 `plan` 與有發布權限的 `scan`。只有有效計畫進入 scan concurrency；排隊後及 runner 內都核對相同錨點。
3. `volume-schedule-ledger.json` 持久記錄已完成的市場／交易日。完成紀錄與最終快照在同一 Git 提交發布；另一市場或手動快照覆蓋 latest 後仍能拒絕重複工作。中斷及失敗不記為完成；相同排程跨 UTC 午夜可續跑，缺資料的種子會重新抓取。完成掃描並不表示行情全部完整。
4. 另修正提前收盤解析器：US 不再硬編碼 17:00，而依當日 `closeMinute + 60` 接受完整日線；TW 保留原本 +15 分鐘判定。此為端到端提前收盤問題，不是上述 4,425 筆的根因。
5. 新增唯讀快照稽核腳本、事故 fixture、離線驗收腳本及 PR CI。未用 quote 補造缺失日 K、未放寬交易策略、未修改持股資料。

## Codex 驗收指令

在此修正分支／PR 的 repository 根目錄執行，需 Node 24、Python 3；前四條完全離線，不觸發掃描或寫入遠端：

```bash
node --test --test-isolation=none momentum-cloud/cloud/volume-*.test.mjs
node --test --test-isolation=none momentum-cloud/tests/*.test.mjs
python -m unittest discover -s momentum-cloud/scripts -p 'test_audit_volume_snapshot.py' -v
node momentum-cloud/scripts/accept-volume-schedule.mjs
```

離線回放必須輸出：`run:true`、`sessionDate:2026-12-07`、`scheduledFor:2026-12-07T22:00:00.000Z`、延遲約 33,593 秒，且 `duplicateCompletedSessionBlocked:true`、`liveScanExecuted:false`、`sourceDataRepaired:false`。過期 rerun 必須仍指向原時點並回報 `expired`。

以下僅下載固定 SHA 的公開快照與驗證雜湊，不抓 Yahoo、不發布新快照：

```bash
python momentum-cloud/scripts/audit_volume_snapshot.py \
  --snapshot-sha e55d330a7f8a4c204e65c629c069b7908703f014 \
  --output /tmp/momentum-pinned-audit
```

預期：31 頁、7,546 檔、US latestPending=4,425；缺欄位集合 `adjclose,close`、latestDate=12/07、confirmedThrough=12/04。

給 Codex 的驗收要求：**先核對 PR SHA，再跑上述指令；不得使用 workflow success 取代 scan step、manifest runId/sourceCommit/updatedAt 和 ledger 的核對。不得將三檔抽樣推論成 4,425 檔已補齊。**

## 合併後的線上驗收與限制

- 目前只完成程式／fixture／快照查核，不代表新排程已在線上完整執行，也不代表 4,425 檔已修復。
- 合併後應看使用新 SHA 的新 scheduled run：plan session、scan step 實際執行、最新 manifest 的 runId/sourceCommit/updatedAt 及同時發布的 ledger。直接 rerun 舊 48009672084 仍使用舊 SHA，不能驗收新碼。
- GitHub `created_at` 是工作建立時間，不是官方提供的 nominal `scheduled_at`。若平台延誤超過整個 cron 週期，僅靠這個欄位不能唯一還原原始時點；本案的最近時點推導有完整時間與 cron 證據。18 小時為有限補執行政策，不保證 GitHub 準時。
- TW 官方休市表無法取得時仍依既有平日備援並記 warning；US 採既有交易日曆規則，未公告的臨時休市不能由此自動推定。
- scan concurrency 序列化發布及 ledger 去重；GitHub 本身仍可能排隊或取消被替換的 pending job，不能視為保證每輪一定啟動的外部任務佇列。
