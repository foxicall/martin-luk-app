// Candidate UTC slots are gated against exchange-local close + 60 minutes.
// The immutable workflow created_at anchors the nominal cron slot. Job start time
// only measures delay, so queues and reruns cannot move an event to another day.
import {appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {marketSession,sessionLocal,sessionTradingDay,parseSessionTWCalendar} from '../volume/market-session.js';
export const VOLUME_SCHEDULE='交易日收盤後 1 小時：台股 14:30（台北）；美股 17:00（紐約，提早收盤日 14:00）。自動切換夏令時間；GitHub 排程可能延後';
export const SCAN_SLOTS=Object.freeze({'30 6 * * 1-5':{market:'TW',hour:6,minute:30},'0 18 * * 1-5':{market:'US',hour:18,minute:0},'0 19 * * 1-5':{market:'US',hour:19,minute:0},'0 21 * * 1-5':{market:'US',hour:21,minute:0},'0 22 * * 1-5':{market:'US',hour:22,minute:0}});
export function closePlusHour(market,date,{calendar=null,regular=null}={}){
 if(!sessionTradingDay(date,market,calendar))return null;
 const noon=Date.parse(date+'T12:00:00Z')/1000,local=sessionLocal(noon,market);
 const post=marketSession(market,noon+(market==='US'?11*3600:0),{calendar,regular});
 return noon+(post.closeMinute+60-local.minute)*60;
}
export const MAX_SCHEDULE_DELAY_SECONDS=18*3600;
function eventSeconds(value){
 const seconds=typeof value==='number'?value:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value)/1000:NaN;
 if(!Number.isFinite(seconds)||seconds<=0||seconds>1e11)throw Error('Schedule requires a valid immutable eventCreatedAt (ISO timestamp or epoch seconds)');
 return seconds;
}
export function latestCronOccurrence(cron,eventCreatedAt){
 const slot=SCAN_SLOTS[cron];if(!slot)throw Error('Unknown scheduled event');
 const anchor=eventSeconds(eventCreatedAt),day=new Date(anchor*1000);day.setUTCHours(0,0,0,0);
 // Resolve the most recent weekday cron occurrence first. Do not search for an
 // earlier trading day after a holiday: a holiday event must remain a skip.
 for(let days=0;days<8;days++){
  const date=new Date(day.getTime()-days*86400000),weekday=date.getUTCDay();
  const candidate=date.getTime()/1000+slot.hour*3600+slot.minute*60;
  if(weekday>=1&&weekday<=5&&candidate<=anchor)return candidate;
 }
 throw Error('Cannot resolve nominal cron occurrence');
}
export function decideVolumeSchedule({eventName,cron='',eventCreatedAt,now=Date.now()/1000,calendar=null,regular=null}={}){
 if(eventName==='workflow_dispatch')return {run:true,market:'ALL',sessionDate:'',scheduledFor:'',reasonCode:'manual',reason:'手動啟動全市場分析'};
 if(eventName!=='schedule')return {run:false,reasonCode:'source_change',reason:'程式更新只驗證，不額外啟動行情抓取'};
 const slot=SCAN_SLOTS[cron];if(!slot)throw Error('Unknown scheduled event');
 const anchor=eventSeconds(eventCreatedAt);
 if(!Number.isFinite(now)||now<=0||now>1e11||anchor>now)throw Error('Invalid execution time or future event anchor');
 const nominal=latestCronOccurrence(cron,anchor),date=sessionLocal(nominal,slot.market)?.date;
 const base={market:slot.market,sessionDate:date,scheduledFor:new Date(nominal*1000).toISOString(),eventCreatedAt:new Date(anchor*1000).toISOString(),delaySeconds:now-nominal};
 const target=closePlusHour(slot.market,date,{calendar,regular});
 if(target===null)return {...base,run:false,reasonCode:'holiday',reason:'交易所休市，略過行情抓取'};
 if(target!==nominal)return {...base,run:false,reasonCode:'inactive_slot',expectedScheduledFor:new Date(target*1000).toISOString(),reason:'非本交易日收盤後一小時時段（夏令時間／提早收盤）'};
 if(now<target)return {...base,run:false,reasonCode:'not_due',reason:'尚未到本輪排程時點'};
 if(now-target>MAX_SCHEDULE_DELAY_SECONDS)return {...base,run:false,reasonCode:'expired',reason:'本輪已超過 18 小時補執行時限，不改派其他交易日'};
 const calendarVerified=slot.market==='US'||!!calendar?.years?.includes(Number(date.slice(0,4)));
 return {...base,run:true,calendarVerified,reasonCode:'ready',reason:calendarVerified?'已到交易日收盤後一小時':'台股休市表暫未核對，依平日固定時間執行'};
}
export async function loadTWCalendar(fetcher=fetch){
 for(let attempt=0;attempt<2;attempt++)try{const r=await fetcher('https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule',{signal:AbortSignal.timeout(6000)});if(r.ok)return parseSessionTWCalendar(await r.json());}catch{}
 return null;
}
export function prioritizeScanTargets(rows,market){return ['TW','US'].includes(market)?[...rows.filter(r=>r.market===market),...rows.filter(r=>r.market!==market)]:[...rows];}
async function main(){
 const eventName=process.env.GITHUB_EVENT_NAME,cron=process.env.SCAN_CRON||'',eventCreatedAt=process.env.SCAN_EVENT_CREATED_AT;
 const calendar=eventName==='schedule'&&SCAN_SLOTS[cron]?.market==='TW'?await loadTWCalendar():null;
 const decision=decideVolumeSchedule({eventName,cron,eventCreatedAt,calendar});
 console.log(JSON.stringify(decision));
 if(decision.run&&decision.calendarVerified===false)console.log('::warning::TWSE holiday calendar unavailable for this year; weekday schedule used.');
 if(!process.env.GITHUB_OUTPUT)throw Error('GITHUB_OUTPUT required');
 await appendFile(process.env.GITHUB_OUTPUT,Object.entries({run:String(decision.run),market:decision.market||'',session_date:decision.sessionDate||'',scheduled_for:decision.scheduledFor||'',event_created_at:decision.eventCreatedAt||eventCreatedAt||'',reason_code:decision.reasonCode||''}).map(([k,v])=>`${k}=${v}\n`).join(''));
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname))await main();
