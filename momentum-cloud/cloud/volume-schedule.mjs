// Candidate UTC slots are gated against exchange-local close + 60 minutes.
// Distinct cron strings distinguish a delayed invocation from the next DST slot.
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
export function decideVolumeSchedule({eventName,cron='',now=Date.now()/1000,calendar=null,regular=null}={}){
 if(eventName==='workflow_dispatch')return {run:true,market:'ALL',sessionDate:'',scheduledFor:'',reason:'手動啟動全市場分析'};
 if(eventName!=='schedule')return {run:false,reason:'程式更新只驗證，不額外啟動行情抓取'};
 const slot=SCAN_SLOTS[cron];if(!slot)throw Error('Unknown scheduled event');
 const date=sessionLocal(now,slot.market)?.date;if(!date)throw Error('Invalid scheduler time');
 const target=closePlusHour(slot.market,date,{calendar,regular});
 if(target===null)return {run:false,market:slot.market,sessionDate:date,reason:'交易所休市，略過行情抓取'};
 const utc=new Date(target*1000);
 if(utc.getUTCHours()!==slot.hour||utc.getUTCMinutes()!==slot.minute)return {run:false,market:slot.market,sessionDate:date,reason:'非本日收盤後一小時時段（夏令時間／提早收盤）'};
 // Accept a delayed matching slot, never start early or replay another day's close.
 if(now<target||now-target>6*3600)return {run:false,market:slot.market,sessionDate:date,reason:'尚未到排程時點或已超過本輪補執行時限'};
 const calendarVerified=slot.market==='US'||!!calendar?.years?.includes(Number(date.slice(0,4)));
 return {run:true,market:slot.market,sessionDate:date,scheduledFor:utc.toISOString(),calendarVerified,reason:calendarVerified?'已到交易日收盤後一小時':'台股休市表暫未核對，依平日固定時間執行'};
}
export async function loadTWCalendar(fetcher=fetch){
 for(let attempt=0;attempt<2;attempt++)try{const r=await fetcher('https://openapi.twse.com.tw/v1/holidaySchedule/holidaySchedule',{signal:AbortSignal.timeout(6000)});if(r.ok)return parseSessionTWCalendar(await r.json());}catch{}
 return null;
}
export function prioritizeScanTargets(rows,market){return ['TW','US'].includes(market)?[...rows.filter(r=>r.market===market),...rows.filter(r=>r.market!==market)]:[...rows];}
async function main(){
 const eventName=process.env.GITHUB_EVENT_NAME,cron=process.env.SCAN_CRON||'';
 const calendar=eventName==='schedule'&&SCAN_SLOTS[cron]?.market==='TW'?await loadTWCalendar():null;
 const decision=decideVolumeSchedule({eventName,cron,calendar});
 console.log(JSON.stringify(decision));
 if(decision.run&&decision.calendarVerified===false)console.log('::warning::TWSE holiday calendar unavailable for this year; weekday schedule used.');
 if(!process.env.GITHUB_OUTPUT)throw Error('GITHUB_OUTPUT required');
 await appendFile(process.env.GITHUB_OUTPUT,Object.entries({run:String(decision.run),market:decision.market||'',session_date:decision.sessionDate||'',scheduled_for:decision.scheduledFor||''}).map(([k,v])=>`${k}=${v}\n`).join(''));
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname))await main();
