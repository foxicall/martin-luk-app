# Exchange close + one hour

The existing cloud scanner now starts on trading days at:

| Market | Exchange-local target | UTC | Taipei |
| --- | --- | --- | --- |
| Taiwan | 14:30 Asia/Taipei | 06:30 | 14:30 |
| US regular close | 17:00 America/New_York | 21:00 EDT / 22:00 EST | Following day 05:00 / 06:00 |
| US 13:00 early close | 14:00 America/New_York | 18:00 EDT / 19:00 EST | Following day 02:00 / 03:00 |

The five cron entries are candidate slots, not five market scans. `volume-schedule.mjs` checks the market-local date and close time, skips weekends and known exchange holidays, and accepts only the matching UTC slot. IANA time zones handle DST changes. A delayed matching invocation may run within six hours; an alternate DST slot cannot duplicate it. GitHub scheduling and runner queues are best-effort, so these are target start times, not guaranteed wall-clock execution or completion times.

US holidays and early closes use the existing market-session calendar rules. Taiwan checks the TWSE holidaySchedule API, retrying once; if the current year's calendar cannot be verified, the job logs a warning and uses the weekday schedule so a calendar outage alone does not suppress the quote refresh. Unannounced closures require the source calendar rules to be updated.

Each invocation still scans the entire existing US/Taiwan universe. It prioritizes the market that just closed. The generated manifest records `scheduledMarket`, `scheduledSessionDate`, and `scheduledFor`; a paused Taiwan job cannot seed stale results into the later US job. Manual `workflow_dispatch` remains available. Source pushes run verification only, preventing an extra off-schedule full-market fetch after a code change.

Validation: cloud regression suite including DST boundary weeks, early closes, holidays, a delayed Friday invocation arriving on Saturday UTC, before-target/expired slots, unavailable calendars, workflow wiring and resume separation. No private device state, holdings or watchlists enter this service.
