// Offline acceptance only: no live quote request, Git write, or scan dispatch.
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {decideVolumeSchedule} from '../cloud/volume-schedule.mjs';
import {checkRunnerSchedule} from '../cloud/volume-runner.mjs';
import {recordScheduledCompletion,scheduledAlreadyComplete} from '../cloud/volume-schedule-ledger.mjs';
const fixture=JSON.parse(await readFile(new URL('../cloud/fixtures/schedule/run-48009672084.json',import.meta.url),'utf8'));
const now=Date.parse(fixture.executionTime)/1000,decision=decideVolumeSchedule({eventName:fixture.eventName,cron:fixture.cron,eventCreatedAt:fixture.eventCreatedAt,now});
assert.equal(decision.run,true);assert.equal(decision.sessionDate,fixture.expectedSessionDate);assert.equal(decision.scheduledFor,fixture.expectedScheduledFor);assert.ok(decision.delaySeconds>9*3600);
const env={GITHUB_EVENT_NAME:'schedule',SCAN_CRON:fixture.cron,SCAN_EVENT_CREATED_AT:fixture.eventCreatedAt,SCAN_MARKET:decision.market,SCAN_SESSION_DATE:decision.sessionDate,SCAN_SCHEDULED_FOR:decision.scheduledFor};
assert.equal(checkRunnerSchedule(env,{now}).run,true);
const expired=checkRunnerSchedule(env,{now:Date.parse('2026-12-09T07:19:53Z')/1000});assert.equal(expired.run,false);assert.equal(expired.reasonCode,'expired');assert.equal(expired.scheduledFor,decision.scheduledFor);
const completion={scheduledMarket:decision.market,scheduledSessionDate:decision.sessionDate,scheduledFor:decision.scheduledFor,status:'completed',runId:'48009672084-2',completedAt:'2026-12-08T08:00:00Z',total:1,processed:1,remaining:0,valid:0,missing:1,failed:0};
const ledger=recordScheduledCompletion({schema:1,completed:{}},completion);assert.ok(scheduledAlreadyComplete(ledger,completion));
console.log(JSON.stringify({mode:'offline-fixture-replay',runId:fixture.runId,observedOriginalDecision:fixture.originalDecision,patchedDecision:decision,expiredRerun:{run:expired.run,reasonCode:expired.reasonCode,scheduledFor:expired.scheduledFor},duplicateCompletedSessionBlocked:true,liveScanExecuted:false,sourceDataRepaired:false},null,2));
