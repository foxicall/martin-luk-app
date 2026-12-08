// Public, durable completion records. Never infer completion from quote freshness.
import {readFile,writeFile,rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {sessionLocal} from '../volume/market-session.js';
export const SCHEDULE_LEDGER_FILE='volume-schedule-ledger.json';
export function scheduleKey(plan){
 if(!plan||!['TW','US'].includes(plan.scheduledMarket))return null;
 const date=plan.scheduledSessionDate,stamp=plan.scheduledFor;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!Number.isFinite(Date.parse(stamp))||sessionLocal(Date.parse(stamp)/1000,plan.scheduledMarket)?.date!==date)throw Error('Invalid scheduled session identity');
 return plan.scheduledMarket+':'+date;
}
export function validateScheduleLedger(value){
 if(value?.schema!==1||!value.completed||Array.isArray(value.completed)||typeof value.completed!=='object'||Object.keys(value.completed).length>256)throw Error('Invalid schedule completion ledger; refusing to overwrite it');
 for(const [key,entry] of Object.entries(value.completed)){
  if(scheduleKey(entry)!==key||entry.status!=='completed'||!/^\d+-\d+$/.test(entry.runId)||!Number.isFinite(Date.parse(entry.completedAt))||!Number.isInteger(entry.total)||entry.total<1||entry.processed!==entry.total||entry.remaining!==0)throw Error('Invalid schedule completion record');
 }
 return value;
}
export async function readScheduleLedger(directory){
 try{return validateScheduleLedger(JSON.parse(await readFile(resolve(directory,SCHEDULE_LEDGER_FILE),'utf8')));}catch(e){if(e.code==='ENOENT')return {schema:1,completed:{}};throw e;}
}
export function scheduledAlreadyComplete(ledger,plan){const key=scheduleKey(plan);return key?validateScheduleLedger(ledger).completed[key]||null:null;}
export function recordScheduledCompletion(ledger,manifest){
 validateScheduleLedger(ledger);if(manifest?.status!=='completed')return ledger;
 const key=scheduleKey(manifest);if(!key||ledger.completed[key])return ledger;
 if(manifest.total<1||manifest.processed!==manifest.total||manifest.remaining!==0)throw Error('Incomplete scan cannot be recorded as completed');
 const record={scheduledMarket:manifest.scheduledMarket,scheduledSessionDate:manifest.scheduledSessionDate,scheduledFor:manifest.scheduledFor,status:'completed',runId:manifest.runId,completedAt:manifest.completedAt||manifest.updatedAt,sourceCommit:manifest.sourceCommit||null,total:manifest.total,processed:manifest.processed,remaining:manifest.remaining,valid:manifest.valid,missing:manifest.missing,failed:manifest.failed};
 const completed=Object.fromEntries([...Object.entries(ledger.completed),[key,record]].sort((a,b)=>Date.parse(b[1].completedAt)-Date.parse(a[1].completedAt)).slice(0,256));
 return validateScheduleLedger({schema:1,completed});
}
export async function writeScheduleLedger(directory,ledger){
 validateScheduleLedger(ledger);const file=resolve(directory,SCHEDULE_LEDGER_FILE),temporary=file+'.tmp';
 await writeFile(temporary,JSON.stringify(ledger));await rename(temporary,file);
}
