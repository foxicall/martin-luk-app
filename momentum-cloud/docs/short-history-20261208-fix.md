# 短歷史回應的有界備援修補

2026-12-08 新排程程式的手動補抓 Run `48061988052` 確認 sourceCommit `95cfa6d8f4cab7d3a60d0ebc177635840975fe07`。資料固定提交 `f04a4dfa09cd7433e3ea1d9eb10ab6e9c3aae497`，31 頁校驗通過。原 4,425 檔缺收盤美股中，4,418 檔完整、3 檔仍缺、4 檔移出最新名錄。

其中 SNTI 的第一份 6mo 回應只留下 1 根，`short_history.retryable=false` 導致 `vbYahoo` 立即返回；同日唯讀查證 1y 來源卻有 251 根並可通過正式解析器。不能把這種短回應當成新上市證明。SCNI、SOS 的最新 12 日欄位也曾缺漏，稍後來源恢復；它們與排程缺陷分開記錄。

本修補只讓 `short_history` 在單次 `vbYahoo` 內走既有最多三個請求：query1 原區間 → query2 原區間 → query2 1y。已完整的 31 根以上資料立即返回；明確要求 1y 時不重複相同 host/range；query2 遭 429 時不追加同 host；較舊的完整回應不能覆蓋較新的短回應。

最終仍短的資料保留 `retryable:false`，避免 runner 末段再倍增重試。未使用 firstTradeDate 推定 IPO，未新增 2y 請求、未改策略門檻、未拼接不同來源價格。

```bash
node --test --test-isolation=none momentum-cloud/cloud/volume-quality.test.mjs
node --test --test-isolation=none momentum-cloud/cloud/volume-*.test.mjs
node --test --test-isolation=none momentum-cloud/tests/*.test.mjs
python -m unittest discover -s momentum-cloud/scripts -p 'test_audit_volume_snapshot.py' -v
node momentum-cloud/scripts/accept-volume-schedule.mjs
```

新回歸覆蓋 1 根 → 251 根、缺失／舊／近期 firstTradeDate、所有回應都很短、31 根立即返回、1y 去重、429、較新交易日優先。另以修改後正式模組唯讀查 SNTI／SCNI／SOS，三者 6mo 已恢復 127 根、12/07 日線完整；該次 live 查證未再遇到截短，所以 fallback 本身由可重現 fixture 驗證。這次取樣不會回寫前一輪公開快照；合併後必須啟動使用新 SHA 的新工作，再固定資料 SHA 驗收。
