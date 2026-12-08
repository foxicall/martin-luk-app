import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {readScheduleLedger,writeScheduleLedger,recordScheduledCompletion,scheduledAlreadyComplete,SCHEDULE_LEDGER_FILE} from './volume-schedule-ledger.mjs';
const empty=()=>({schema:1,completed:{}}),us={scheduledMarket:'US',scheduledSessionDate:'2026-12-07',scheduledFor:'2026-12-07T22:00:00.000Z',status:'completed',runId:'48009672084-1',completedAt:'2026-12-08T08:00:00Z',sourceCommit:'fixture',total:10,processed:10,remaining:0,valid:4,missing:6,failed:0};
test('completed US session stays deduplicated after TW and manual snapshots replace latest',()=>{
 const first=recordScheduledCompletion(empty(),us),tw={...us,scheduledMarket:'TW',scheduledSessionDate:'2026-12-08',scheduledFor:'2026-12-08T06:30:00.000Z',runId:'48009672085-1'};
 const second=recordScheduledCompletion(first,tw),third=recordScheduledCompletion(second,{...tw,scheduledMarket:'ALL',scheduledFor:null});
 assert.equal(scheduledAlreadyComplete(third,us).runId,us.runId);assert.equal(scheduledAlreadyComplete(first,tw),null);assert.equal(Object.keys(third.completed).length,2);assert.equal(Object.keys(first.completed).length,1);
});
test('completion does not assert complete market data; partial/failed jobs remain retryable',()=>{
 for(const status of ['running','paused','interrupted','failed'])assert.equal(scheduledAlreadyComplete(recordScheduledCompletion(empty(),{...us,status}),us),null);
 assert.throws(()=>recordScheduledCompletion(empty(),{...us,processed:9,remaining:1}),/Incomplete/);
 const ledger=recordScheduledCompletion(empty(),us);assert.equal(ledger.completed['US:2026-12-07'].missing,6);assert.deepEqual(recordScheduledCompletion(ledger,{...us,runId:'48009672084-2'}),ledger);
});
test('same-market same-session completion deduplicates even if a source changes close time',()=>{
 const ledger=recordScheduledCompletion(empty(),us);assert.ok(scheduledAlreadyComplete(ledger,{...us,scheduledFor:'2026-12-07T19:00:00.000Z'}));
 assert.equal(scheduledAlreadyComplete(ledger,{...us,scheduledSessionDate:'2026-12-08',scheduledFor:'2026-12-08T22:00:00.000Z'}),null);
});
test('ledger persists across process reload and corrupt records are never overwritten',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'schedule-ledger-'));try{
  assert.deepEqual(await readScheduleLedger(dir),empty());const ledger=recordScheduledCompletion(empty(),us);await writeScheduleLedger(dir,ledger);assert.ok(scheduledAlreadyComplete(await readScheduleLedger(dir),us));
  await writeFile(join(dir,SCHEDULE_LEDGER_FILE),'{broken');await assert.rejects(readScheduleLedger(dir));assert.equal(await readFile(join(dir,SCHEDULE_LEDGER_FILE),'utf8'),'{broken');
  await assert.rejects(writeScheduleLedger(dir,{schema:1,completed:{bad:{}}}));assert.equal(await readFile(join(dir,SCHEDULE_LEDGER_FILE),'utf8'),'{broken');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('actual runner CLI skips a duplicate before quote fetches or changing the public snapshot',async()=>{
 const {spawnSync}=await import('node:child_process'),dir=await mkdtemp(join(tmpdir(),'schedule-skip-cli-'));
 try{
  const completed={...us,completedAt:'2026-12-08T06:00:00Z'},ledger=recordScheduledCompletion(empty(),completed);
  await writeFile(join(dir,'.momentum-generated'),'public-market-data-only\n');await writeScheduleLedger(dir,ledger);
  const prior=JSON.stringify({...completed,scheduledMarket:'ALL',scheduledFor:null,runId:'1-1'});await writeFile(join(dir,'volume-latest.json'),prior);
  const freeze=join(dir,'clock.mjs');await writeFile(freeze,"Date.now=()=>Date.parse('2026-12-08T07:19:53Z');globalThis.fetch=()=>{throw Error('No quote fetch is allowed for duplicate jobs');};");
  const ledgerBytes=await readFile(join(dir,SCHEDULE_LEDGER_FILE),'utf8');
  const result=spawnSync(process.execPath,['--import',freeze,new URL('./volume-runner.mjs',import.meta.url).pathname],{encoding:'utf8',timeout:15000,env:{...process.env,GITHUB_EVENT_NAME:'schedule',GITHUB_RUN_ID:'48009672084',GITHUB_RUN_ATTEMPT:'2',SCAN_DATA_DIR:dir,SCAN_CRON:'0 22 * * 1-5',SCAN_EVENT_CREATED_AT:'2026-12-08T07:19:44Z',SCAN_MARKET:'US',SCAN_SESSION_DATE:'2026-12-07',SCAN_SCHEDULED_FOR:'2026-12-07T22:00:00.000Z'}});
  assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/already_completed/);assert.equal(await readFile(join(dir,'volume-latest.json'),'utf8'),prior);assert.equal(await readFile(join(dir,SCHEDULE_LEDGER_FILE),'utf8'),ledgerBytes);
 }finally{await rm(dir,{recursive:true,force:true});}
});
