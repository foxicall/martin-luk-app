import test from 'node:test';
import assert from 'node:assert/strict';
import {vbYahoo,vbHistoryQuality} from '../volume/volume-data.js';
import {summarizeDataQuality,dataDiagnosis} from '../volume/data-quality.js';
const now=Date.parse('2026-11-19T03:00Z')/1000;
function chart(count=64){
 const ts=[];for(let t=Date.parse('2025-08-01T13:30Z')/1000;t<=Date.parse('2026-11-18T14:30Z')/1000;t+=86400)if(![0,6].includes(new Date(t*1000).getUTCDay()))ts.push(t);
 const times=ts.slice(-count);return {meta:{symbol:'AAPL',currency:'USD',regularMarketPrice:100,regularMarketTime:Date.parse('2026-11-18T21:00Z')/1000},timestamp:times,indicators:{quote:[{open:times.map(()=>100),high:times.map(()=>101),low:times.map(()=>99),close:times.map(()=>100),volume:times.map(()=>10000)}],adjclose:[{adjclose:times.map(()=>100)}]}};
}
async function fetchSequence(rows,options={}){let calls=0;const urls=[];const data=await vbYahoo('AAPL',{...options,now:()=>now,fetcher:async url=>{urls.push(url);const r=rows[calls++];assert(r,'unexpected retry');return r instanceof Response?r:Response.json({chart:{result:[r]}});}});return {data,calls,urls};}
const broken=()=>{const d=chart();d.indicators.adjclose[0].adjclose[d.timestamp.length-1]=null;return d;};
test('HTTP 200 incomplete adjusted close recovers from a complete second host, without splicing prices',async()=>{
 const first=broken(),second=chart();second.indicators.adjclose[0].adjclose.fill(50);
 const {data,calls,urls}=await fetchSequence([first,second]);assert.equal(calls,2);assert.match(urls[0],/includeAdjustedClose=true/);assert.match(urls[1],/query2/);assert.equal(data.indicators.adjclose[0].adjclose[0],50);assert(data._historyRecovery.recovered);assert(vbHistoryQuality(data,'US',now).complete);assert.equal(first.indicators.adjclose[0].adjclose.at(-1),null);
});
test('complete primary response at the 31-bar threshold avoids redundant requests',async()=>{const r=await fetchSequence([chart(31)]);assert.equal(r.calls,1);assert(vbHistoryQuality(r.data,'US',now).complete);});
test('all incomplete responses remain insufficient after bounded 1y fallback',async()=>{const r=await fetchSequence([broken(),broken(),broken()]);assert.equal(r.calls,3);assert.match(r.urls[2],/range=1y/);assert.equal(vbHistoryQuality(r.data,'US',now).complete,false);assert.equal(r.data._historyRecovery.recovered,false);});
test('older complete chart cannot replace a more recent incomplete session',async()=>{const old=chart();old.meta.regularMarketTime-=86400;for(const values of Object.values(old.indicators.quote[0]))values.pop();old.timestamp.pop();old.indicators.adjclose[0].adjclose.pop();const r=await fetchSequence([broken(),old,broken()]);assert.equal(r.data.meta.regularMarketTime,chart().meta.regularMarketTime);assert.equal(vbHistoryQuality(r.data,'US',now).complete,false);});
test('truncated 6mo windows recover 251 daily bars from 1y regardless of firstTradeDate metadata',async()=>{
 for(const firstTradeDate of [undefined,Date.parse('2021-09-24T13:30Z')/1000,now-86400]){
  const short=chart(1);if(firstTradeDate!==undefined)short.meta.firstTradeDate=firstTradeDate;
  const full=chart(251),r=await fetchSequence([short,short,full]);
  assert.equal(r.calls,3);assert.deepEqual(r.urls.map(url=>new URL(url).searchParams.get('range')),['6mo','6mo','1y']);
  assert.equal(new URL(r.urls[2]).hostname,'query2.finance.yahoo.com');assert.equal(r.data.timestamp.length,251);
  assert(vbHistoryQuality(r.data,'US',now).complete);assert(r.data._historyRecovery.recovered);assert.equal(short.timestamp.length,1);
 }
});
test('short primary history can recover from the second host without an expanded request',async()=>{
 const r=await fetchSequence([chart(1),chart(31)]);assert.equal(r.calls,2);assert(vbHistoryQuality(r.data,'US',now).complete);assert(r.data._historyRecovery.recovered);
});
test('all short windows exhaust at most three attempts, retain the best body and do not enter batch repair',async()=>{
 const r=await fetchSequence([chart(1),chart(15),chart(10)]),q=vbHistoryQuality(r.data,'US',now);
 assert.equal(r.calls,3);assert.equal(q.code,'short_history');assert.equal(q.availableBars,15);assert.equal(q.retryable,false);assert.equal(q.complete,false);assert.equal(r.data._historyRecovery.recovered,false);
});
test('an explicitly requested 1y short window is not fetched twice from the backup host',async()=>{
 const r=await fetchSequence([chart(15),chart(15)],{range:'1y'});assert.equal(r.calls,2);assert(r.urls.every(url=>new URL(url).searchParams.get('range')==='1y'));
});
test('an older complete chart cannot replace a newer short history during recovery',async()=>{
 const old=chart();old.meta.regularMarketTime-=86400;old.timestamp.pop();for(const values of Object.values(old.indicators.quote[0]))values.pop();old.indicators.adjclose[0].adjclose.pop();
 const r=await fetchSequence([chart(1),old,chart(15)]),q=vbHistoryQuality(r.data,'US',now);
 assert.equal(r.calls,3);assert.equal(r.data.meta.regularMarketTime,chart().meta.regularMarketTime);assert.equal(q.code,'short_history');assert.equal(q.availableBars,15);
});
test('stale data cannot become current and does not trigger short-history expansion',async()=>{const old=chart();old.meta.regularMarketTime-=20*86400;const r=await fetchSequence([old]);assert.equal(r.calls,1);assert.equal(vbHistoryQuality(old,'US',now).code,'stale_quote');});
test('rate-limited backup host is not called again for expanded history',async()=>{const r=await fetchSequence([broken(),new Response('rate limit',{status:429})]);assert.equal(r.calls,2);assert.equal(r.data._historyRecovery.recovered,false);});
test('short-history recovery also respects the backup host rate limit',async()=>{const r=await fetchSequence([chart(1),new Response('rate limit',{status:429})]);assert.equal(r.calls,2);assert.equal(vbHistoryQuality(r.data,'US',now).code,'short_history');});
test('invalid quote metadata is rejected and does not poison best-response selection',async()=>{const bad=chart();bad.meta.regularMarketTime=null;const r=await fetchSequence([bad,chart()]);assert.equal(r.calls,2);assert(vbHistoryQuality(r.data,'US',now).complete);});
test('diagnosis counts are exclusive, partition by market, and network errors remain failures',()=>{
 const rows=[{market:'US',status:'consolidation',historyRecovery:{recovered:true}},{market:'US',status:'insufficient_data',availableBars:128,missing:['還原 OHLC 或 adjclose 缺漏']},{market:'TW',status:'insufficient_data',availableBars:15,missing:['需 30 根基底']},{market:'US',error:'outage',status:'insufficient_data'}];
 const r=summarizeDataQuality(rows);assert.deepEqual([r.total,r.valid,r.missing,r.failed,r.retryable,r.recovered],[4,1,2,1,2,1]);assert.equal(r.causes.reduce((n,c)=>n+c.count,0),3);assert.equal(r.markets.TW.missing,1);assert.equal(dataDiagnosis(rows[0]),null);
});
