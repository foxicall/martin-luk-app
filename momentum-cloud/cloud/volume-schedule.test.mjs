import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {decideVolumeSchedule,SCAN_SLOTS,prioritizeScanTargets,loadTWCalendar} from './volume-schedule.mjs';
const decide=(time,cron,extra={})=>decideVolumeSchedule({eventName:'schedule',now:Date.parse(time)/1000,cron,...extra});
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
 assert.equal(decide('2026-12-04T13:00:00Z','30 6 * * 1-5').run,false);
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
});
