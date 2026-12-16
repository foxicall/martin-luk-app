import {marketSession,sessionLocal,sessionTradingDay} from './market-session.js';

// Yahoo sometimes omits the last daily close in a multi-month chart while the
// exact same trading day is available as a complete single-day OHLCV record.
const singleDayFields=['open','high','low','close','volume'];
const singleDayPrice=value=>Number.isFinite(value)&&value>0;
function singleDayTarget(data,quality,market,now){
 const meta=data?.meta,date=quality?.latestDate;
 if(meta?.dataGranularity!=='1d'||!meta.exchangeName||!date||!quality.retryable||
    quality.missingDates?.length!==1||quality.missingDates[0]!==date||
    !quality.missingFields?.length||!quality.missingFields.every(f=>f==='close'||f==='adjclose'))return null;
 const options={regular:meta.currentTradingPeriod?.regular,calendar:data.marketCalendar};
 const session=marketSession(market,now,options);
 if(!session||!sessionTradingDay(date,market,options.calendar))return null;
 // Midnight UTC is before both markets open. During a live session the
 // previous completed day is the only eligible target, never today's quote.
 const midnight=Date.parse(date+'T00:00:00Z')/1000;
 const expected=session.phase==='regular'?marketSession(market,Date.parse(session.date+'T00:00:00Z')/1000,options).expectedDate:session.expectedDate;
 if(date!==expected||session.phase==='post'&&sessionLocal(now,market).minute<session.closeMinute+(market==='US'?60:15))return null;
 const index=quality.availableBars-1,times=data.timestamp;
 if(index<1||!Number.isFinite(times[index])||sessionLocal(times[index],market)?.date!==date||
    !Number.isFinite(times[index-1])||times[index-1]>=times[index]||
    sessionLocal(times[index-1],market)?.date>=date||times[index]-times[index-1]>14*86400||
    times.slice(index+1).some(t=>!Number.isFinite(t)||sessionLocal(t,market).date<=date))return null;
 const old=data.indicators?.quote?.[0],adj=data.indicators?.adjclose?.[0]?.adjclose;
 if(!singleDayFields.every(k=>Array.isArray(old?.[k])&&old[k].length===times.length)||!Array.isArray(adj)||adj.length!==times.length)return null;
 if(![old.open[index],old.high[index],old.low[index],old.volume[index],old.close[index-1],adj[index-1]].every(singleDayPrice))return null;
 if(old.close[index]!==null&&adj[index]!==null)return null;
 const trade=sessionLocal(meta.regularMarketTime,market);
 const closeMinute=marketSession(market,midnight+23*3600,options)?.closeMinute;
 if(!trade||trade.date<date||trade.date===date&&trade.minute<closeMinute)return null;
 return {date,index,midnight,closeMinute};
}

function matchYahooDay(data,day,target,market,now){
 const {date,index,closeMinute}=target,meta=day?.meta,base=data.meta;
 if(meta?.dataGranularity!=='1d'||!['symbol','currency','exchangeName','exchangeTimezoneName','instrumentType'].every(k=>meta[k]===base[k])||
    meta.exchangeTimezoneName!==(market==='US'?'America/New_York':'Asia/Taipei')||
    !Array.isArray(day.timestamp)||day.timestamp.length!==1)return 'identity';
 const t=day.timestamp[0],stamp=sessionLocal(t,market);
 if(!Number.isFinite(t)||t>now||stamp?.date!==date||
    (t!==data.timestamp[index]&&(stamp.minute<closeMinute||stamp.minute>closeMinute+5)))return 'session';
 const q=day.indicators?.quote?.[0],a=day.indicators?.adjclose?.[0]?.adjclose;
 if(!singleDayFields.every(k=>Array.isArray(q?.[k])&&q[k].length===1&&singleDayPrice(q[k][0]))||
    !Array.isArray(a)||a.length!==1||!singleDayPrice(a[0]))return 'missing_fields';
 const old=data.indicators.quote[0],adj=data.indicators.adjclose[0].adjclose;
 // Verify both published closes. A matching but out-of-range OPEN is left
 // intact for the entry scanner to reject. It is not an input to close-only EMA.
 if(!singleDayFields.every(k=>old[k][index]===null||old[k][index]===q[k][0])||
    adj[index]!==null&&adj[index]!==a[0]||q.low[0]>q.close[0]||
    q.high[0]<q.close[0])return 'conflicting_bar';
 // Do not guess how to rebase across corporate actions or different histories.
 const prior=old.close[index-1],factor=adj[index-1]/prior,ratio=a[0]/q.close[0];
 if(!singleDayPrice(meta.chartPreviousClose)||Math.abs(meta.chartPreviousClose-prior)>Math.max(0.00501,prior*1e-6)||
    Math.abs(factor-ratio)>Math.max(factor,ratio)*1e-5)return 'adjustment_basis';
 for(const source of [data,day])for(const events of Object.values(source.events||{})){
  if(Object.values(events).some(event=>sessionLocal(event?.date,market)?.date===date))return 'corporate_action';
 }
 return null;
}

export async function recoverYahooDay({data,market,quality,host,fetcher,force,now}){
 if(!['query1.finance.yahoo.com','query2.finance.yahoo.com'].includes(host))return null;
 const target=singleDayTarget(data,quality,market,now());
 if(!target)return null;
 const {date,index,midnight}=target;
 const attempt={host,range:'1d',latestDate:date,method:'yahoo-single-day'};
 const failed=(state,detail={})=>({attempt:{...attempt,state,...detail},repaired:null,repair:null});
 try{
  const url='https://'+host+'/v8/finance/chart/'+encodeURIComponent(data.meta.symbol)+
   '?interval=1d&period1='+midnight+'&period2='+(midnight+86400)+
   '&includePrePost=false&events=div%2Csplits&includeAdjustedClose=true'+(force?'&_='+Math.floor(now()):'');
  const response=await fetcher(url,{headers:{'User-Agent':'Mozilla/5.0',...(force?{'Cache-Control':'no-cache','Pragma':'no-cache'}:{})},signal:AbortSignal.timeout(4000)});
  if(!response.ok)return failed('http_error',{status:response.status});
  const {chart}=await response.json(),day=chart?.result?.[0],received=now();
  if(chart?.error||chart?.result?.length!==1||!day)return failed('invalid_response');
  const mismatch=matchYahooDay(data,day,target,market,received);
  if(mismatch)return failed('day_rejected',{reason:mismatch});
  // Replace the complete row, never a price inferred from regularMarketPrice.
  // Keep the long chart's daily session key. The single-day source sometimes
  // timestamps that same row at the close instead of the open.
  const repaired=structuredClone(data);
  for(const k of singleDayFields)repaired.indicators.quote[0][k][index]=day.indicators.quote[0][k][0];
  repaired.indicators.adjclose[0].adjclose[index]=day.indicators.adjclose[0].adjclose[0];
  const bar=day.indicators.quote[0];
  const repair={method:attempt.method,host,date,barTime:day.timestamp[0],checkedAt:received,
   openOutsideRange:bar.open[0]<bar.low[0]||bar.open[0]>bar.high[0]};
  return {attempt:{...attempt,state:'day_verified'},repaired,repair};
 }catch(error){
  return failed(['TimeoutError','AbortError'].includes(error?.name)?'timeout':'invalid_response');
 }
}
