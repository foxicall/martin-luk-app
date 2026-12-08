import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {decideVolumeSchedule,SCAN_SLOTS,prioritizeScanTargets,loadTWCalendar,latestCronOccurrence,MAX_SCHEDULE_DELAY_SECONDS} from './volume-schedule.mjs';
const decide=(time,cron,extra={})=>decideVolumeSchedule({eventName:'schedule',now:Date.parse(time)/1000,eventCreatedAt:time,cron,...extra});
test('Taiwan starts at 14:30 local, never before, and skips official holidays and weekends',()=>{
 const calendar={years:[2026],closedDates:['2026-02-17']};
 assert.equal(decide('2026-12-04T06:29:00Z','30 6 * * 1-5',{calendar}).run,false);
 const due=decide('2026-12-04T06:30:00Z','30 6 * * 1-5',{calendar});assert.equal(due.run,true);assert.equal(due.scheduledFor,'2026-12-04T06:30:00.000Z');assert.equal(due.calendarVerified,true);
 for(const date of ['2026-02-17','2026-12-05'])assert.equal(decide(date+'T06:30:00Z','30 6 * * 1-5',{calendar}).run,false);
 assert.equal(decide('2026-12-04T06:30:00Z','30 6 * * 1-5').calendarVerified,false);
});
test('US standard and daylight times use exactly one correct 17:00 New York slot',()=>{
 for(const [date,hour] of [['2026-03-06',22],['2026-03-09',21],['2026-10-30',21],['2026-11-02',22],['2026-12-04',22]])for(const candidate of [18,19,21,22]){
  const r=decide(`${date}T${candidate}:00:00Z`,`0 ${candidate} * * 1-5`);assert.equal(r.run,candidate===hour,`${date} slot ${candidate}`);
 }
});
test('US early closes run at 14:00 local, full holidays do not fetch',()=>{
 for(const date of ['2026-11-27','2026-12-24'])for(const hour of [18,19,21,22])assert.equal(decide(`${date}T${hour}:00:00Z`,`0 ${hour} * * 1-5`).run,hour===19);
 for(const date of ['2026-11-26','2026-12-25','2026-07-03','2026-12-05'])for(const hour of [18,19,21,22])assert.equal(decide(`${date}T${hour}:00:00Z`,`0 ${hour} * * 1-5`).run,false);
});
test('delayed correct slots still run; the other DST slot cannot double-scan',()=>{
 assert.equal(decide('2026-07-07T22:20:00Z','0 21 * * 1-5').run,true);
 assert.equal(decide('2026-07-07T22:20:00Z','0 22 * * 1-5').run,false);
 assert.equal(decide('2026-12-05T00:20:00Z','0 22 * * 1-5').sessionDate,'2026-12-04');
 assert.equal(decide('2026-12-05T00:20:00Z','0 22 * * 1-5').run,true);
 assert.equal(decide('2026-12-05T00:31:00Z','30 6 * * 1-5',{eventCreatedAt:'2026-12-04T06:30:00Z'}).run,false);
});
test('manual remains available; pushes only validate; unknown schedule fails closed',()=>{
 assert.equal(decideVolumeSchedule({eventName:'workflow_dispatch'}).run,true);assert.equal(decideVolumeSchedule({eventName:'push'}).run,false);assert.throws(()=>decide('2026-12-04T22:00Z','old schedule'));
});
test('triggering market goes first without removing or mutating any stocks',()=>{
 const rows=[{symbol:'2330.TW',market:'TW'},{symbol:'ASML',market:'US'},{symbol:'6488.TWO',market:'TW'}];
 assert.deepEqual(prioritizeScanTargets(rows,'US').map(r=>r.symbol),['ASML','2330.TW','6488.TWO']);assert.equal(rows[0].symbol,'2330.TW');assert.equal(prioritizeScanTargets(rows,'ALL').length,3);
});
test('official holiday download retries failures and reports unavailable instead of inventing closures',async()=>{
 let calls=0;const rows=[{Date:'1150217',Name:'春節',Description:'休市'}];const c=await loadTWCalendar(async()=>++calls===1?new Response('',{status:503}):Response.json(rows));assert.equal(c.closedDates[0],'2026-02-17');assert.equal(calls,2);assert.equal(await loadTWCalendar(async()=>{throw Error('offline')}),null);
});
test('workflow candidate crons and gate outputs stay connected to the runner',async()=>{
 const yaml=await readFile(new URL('../../.github/workflows/momentum-background.yml',import.meta.url),'utf8');
 const crons=[...yaml.matchAll(/cron: '([^']+)'/g)].map(m=>m[1]);assert.deepEqual(crons,Object.keys(SCAN_SLOTS));assert.match(yaml,/SCAN_CRON: \$\{\{ github.event.schedule \}\}/);assert.match(yaml,/SCAN_MARKET: \$\{\{ steps.schedule.outputs.market \}\}/);assert.equal((yaml.match(/if: steps.schedule.outputs.run == 'true'/g)||[]).length,2);
 assert.match(yaml,/jobs:\n  plan:/);assert.match(yaml,/scan:\n    needs: plan/);assert.doesNotMatch(yaml,/\nconcurrency:/);assert.match(yaml,/    concurrency:\n      group: momentum-full-market-scan/);
 assert.match(yaml,/getWorkflowRun/);assert.match(yaml,/core.setOutput\('created_at', run.created_at\)/);assert.equal((yaml.match(/SCAN_EVENT_CREATED_AT: \$\{\{ needs.plan.outputs.event_created_at \}\}/g)||[]).length,2);
 assert.equal((yaml.match(/run: node momentum-cloud\/cloud\/volume-schedule.mjs/g)||[]).length,2);
});

const incident=JSON.parse(await readFile(new URL('./fixtures/schedule/run-48009672084.json',import.meta.url),'utf8'));
test('actual Run 48009672084 keeps Dec 7 close after New York midnight and a 9h19 delay',()=>{
 const r=decide(incident.executionTime,incident.cron,{eventCreatedAt:incident.eventCreatedAt});
 assert.equal(r.run,true);assert.equal(r.sessionDate,incident.expectedSessionDate);assert.equal(r.scheduledFor,incident.expectedScheduledFor);assert.equal(r.reasonCode,'ready');assert.ok(r.delaySeconds>9*3600&&r.delaySeconds<10*3600);
 assert.equal(incident.originalDecision.run,false);assert.equal(incident.scanStepConclusion,'skipped');
});
test('reruns and queue delays reuse the immutable anchor and never roll into a newer close',()=>{
 const early=decide('2026-12-08T08:00:00Z',incident.cron,{eventCreatedAt:incident.eventCreatedAt});
 const later=decide('2026-12-09T07:00:00Z',incident.cron,{eventCreatedAt:incident.eventCreatedAt});
 assert.equal(early.run,true);assert.equal(later.run,false);assert.equal(later.reasonCode,'expired');assert.equal(later.sessionDate,early.sessionDate);assert.equal(later.scheduledFor,early.scheduledFor);
});
test('Friday US and Taiwan slots survive exchange-local midnight without becoming weekend events',()=>{
 const us=decide('2026-12-05T07:20:00Z','0 22 * * 1-5');assert.equal(us.run,true);assert.equal(us.sessionDate,'2026-12-04');
 const tw=decide('2026-12-04T17:10:00Z','30 6 * * 1-5');assert.equal(tw.run,true);assert.equal(tw.sessionDate,'2026-12-04');
});
test('summer overnight event retains EDT target and rejects the inactive EST cron',()=>{
 const r=decide('2026-07-08T05:20:00Z','0 21 * * 1-5');assert.equal(r.run,true);assert.equal(r.scheduledFor,'2026-07-07T21:00:00.000Z');
 assert.equal(decide('2026-07-08T05:20:00Z','0 22 * * 1-5').reasonCode,'inactive_slot');
});
test('holiday events never fall back to the previous open session; early-close overnight targets remain exact',()=>{
 assert.equal(decide('2026-11-27T07:20:00Z','0 22 * * 1-5').reasonCode,'holiday');
 const r=decide('2026-11-28T06:20:00Z','0 19 * * 1-5');assert.equal(r.run,true);assert.equal(r.scheduledFor,'2026-11-27T19:00:00.000Z');
 assert.equal(decide('2026-11-28T06:20:00Z','0 22 * * 1-5').reasonCode,'inactive_slot');
});
test('18 hour boundary is explicit, invalid or future anchors fail closed',()=>{
 const options={eventCreatedAt:'2026-12-07T22:00:00Z'};
 assert.equal(MAX_SCHEDULE_DELAY_SECONDS,18*3600);
 assert.equal(decide('2026-12-08T16:00:00Z','0 22 * * 1-5',options).run,true);
 assert.equal(decide('2026-12-08T16:00:01Z','0 22 * * 1-5',options).reasonCode,'expired');
 for(const eventCreatedAt of [undefined,'invalid','2026-12-08T07:19:44',Date.parse(incident.eventCreatedAt),Infinity,'2026-12-10T22:00:00Z'])assert.throws(()=>decide(incident.executionTime,incident.cron,{eventCreatedAt}));
 assert.equal(latestCronOccurrence(incident.cron,Date.parse(incident.eventCreatedAt)/1000),Date.parse(incident.expectedScheduledFor)/1000);
});
test('read-only pull-request CI includes the volume schedule and runner regression suites',async()=>{
 const yaml=await readFile(new URL('../../.github/workflows/momentum-cloud-checks.yml',import.meta.url),'utf8');assert.match(yaml,/pull_request:/);assert.match(yaml,/contents: read/);assert.match(yaml,/momentum-cloud\/cloud\/volume-\*.test.mjs/);assert.doesNotMatch(yaml,/run: node momentum-cloud\/cloud\/volume-runner.mjs/);
});

test('event anchors require an explicit timezone and equivalent offsets resolve the same slot',()=>{
 const common={eventName:'schedule',cron:'0 22 * * 1-5',now:Date.parse('2026-12-08T07:19:53Z')/1000};
 assert.throws(()=>decideVolumeSchedule({...common,eventCreatedAt:'2026-12-08T07:19:44'}),/eventCreatedAt/);
 assert.equal(decideVolumeSchedule({...common,eventCreatedAt:'2026-12-08T15:19:44+08:00'}).scheduledFor,'2026-12-07T22:00:00.000Z');
});
