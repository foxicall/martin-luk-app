# Daily evidence pipeline

## Exact-day recovery, 2026-12-16

`daily-evidence-20261216-single-day` adds at most one exact-day Yahoo request per history lookup. The first sweep can use it when the last completed daily bar is missing only its close or adjusted close. A successful lookup normally takes two requests in total. Failed verification keeps the existing alternate host and expanded-window checks, with up to four requests in total. A 429 prevents another request to that host.

Both responses must agree on exchange, symbol, currency, local session, open, high, low, volume and any available closing fields. The exact-day record must contain a valid raw and adjusted close. The previous close, adjustment factors and corporate actions are checked before replacing the entire terminal row. The long chart keeps its original daily timestamp. The source's single-day timestamp and request time are recorded in `historyRecovery.repair`. Quote metadata never supplies a missing price.

The scanner and the 21EMA holding check validate the result independently. For example, both captured AWI responses show an open above the reported high. The verified closing prices still support a holding check. The scanner rejects that invalid OHLC bar and the row does not count toward `dataQuality.recovered`. Among responses for the same completed date, a longer history with a missing close cannot replace the confirmed price series.

The old scan [49766090003](https://github.com/foxicall/martin-luk-app/actions/runs/49766090003) at data commit `98df7689275076740dc9be0573254d0e0487da95` deferred 5,361 US symbols, including GE. These counts describe that run only. The two unmodified GE fixtures in `cloud/fixtures` capture Yahoo's six-month chart and its one-session response for 2026-12-15. The exact-day request uses `interval=1d&period1=1797292800&period2=1797379200` with adjusted close enabled. The long chart is missing both closing fields while the other response supplies both as 329.1499938964844.

Run `node --test --test-isolation=none momentum-cloud/cloud/volume-single-day.test.mjs` to exercise the scanner and its deferral logic using these captures. Inspect `dataQuality.recovered` and `dataQuality.latestPending` on a subsequent full scan built from the new commit to measure actual coverage.

## Historical baseline, 2026-11-26

Data version: `daily-evidence-20261126`. Synchronized from the active PWA 6.0.21 modules: volume-data, volume-breakout (strategy unchanged), holding-daily and data-quality.

The 2026-11-26 cloud snapshot had 5,184 rows whose missing fields were only close and adjusted close. Real A/AAPL/MSFT Yahoo responses show a missing 2026-11-25 terminal close, while 2026-11-24 is complete. Request variants do not restore the missing source values. Captured response fixtures are in `cloud/fixtures`.

Preserve the latest assessment as insufficient_data. Add a separate, strictly historical, ineligible analysis from the contiguous complete prefix. Only a single terminal close/adjusted-close gap with a verified prior analysis is classified as latest_session_pending. Internal holes, invalid OHLC, inadequate history and stale data remain other missing-data reasons. Counts separately show current completeness, available dated history and unusable data; historical availability is not recovery of the latest fields.

The first sweep still checks both Yahoo hosts and an expanded range. When two hosts confirm the same terminal publication delay and a valid historical analysis exists, skip the redundant second bulk pass for that symbol. Other recoverable gaps retain their forced retry. The next scheduled/manual run always requests fresh data again. `recovery.deferredLatest` records these deferrals; `recovered` never includes them. No schedule, strategy rule, user portfolio or access policy changed.

Run `node --test momentum-cloud/cloud/volume-*.test.mjs`. Native Node test isolation is used in Actions. Tests never use real user holdings or publish synthetic results.
