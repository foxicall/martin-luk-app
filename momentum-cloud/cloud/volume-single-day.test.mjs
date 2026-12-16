import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {vbHistoryQuality,vbYahoo} from '../volume/volume-data.js';
import {summarizeDataQuality} from '../volume/data-quality.js';
import {scanVolumeQueue} from './volume-runner.mjs';

// Unmodified public Yahoo chart responses for the same completed NYSE day.
const fixture=(suffix,symbol='GE')=>JSON.parse(readFileSync(new URL('./fixtures/'+symbol+'-20261215'+suffix+'.json',import.meta.url)));
const history=fixture(''),single=fixture('-single');
const now=Date.parse('2026-12-16T12:56:00Z')/1000;
const isDay=url=>url.searchParams.has('period1');
async function replay(oneDay,{primary=history,backup=primary,force=false,at=now}={}){
 const urls=[];
 const chart=await vbYahoo('GE',{force,now:()=>at,fetcher:async raw=>{
  const url=new URL(raw);urls.push(url);
  const result=isDay(url)?oneDay:url.hostname.startsWith('query1.')?primary:backup;
  return result instanceof Response?result:Response.json(result);
 }});
 return {chart,urls,quality:vbHistoryQuality(chart,'US',at)};
}

test('GE single-day evidence restores the scanner and 21EMA before bulk deferral',async t=>{
 const urls=[],checkpoints=[];
 t.mock.method(Date,'now',()=>now*1000);
 t.mock.method(globalThis,'fetch',async raw=>{
  const url=new URL(raw);urls.push(url);return Response.json(isDay(url)?single:history);
 });
 const job=await scanVolumeQueue([{symbol:'GE',market:'US'}],{
  pauseMs:0,onCheckpoint:async(rows,state,progress)=>checkpoints.push(progress)
 });
 const row=job.results[0],summary=summarizeDataQuality(job.results),close=single.chart.result[0].indicators.quote[0].close[0];
 assert.equal(job.status,'completed');assert.equal(urls.length,2);
 assert.equal(urls[0].searchParams.get('range'),'6mo');assert.equal(urls[1].hostname,urls[0].hostname);
 assert.equal(urls[1].searchParams.get('interval'),'1d');assert.equal(urls[1].searchParams.get('period1'),'1797292800');
 assert.equal(urls[1].searchParams.get('period2'),'1797379200');
 assert.equal(row.historyRecovery.repair.method,'yahoo-single-day');assert.equal(row.historyRecovery.repair.date,'2026-12-15');
 assert.equal(row.holdingDaily.recovery.method,'yahoo-single-day');
 assert.equal(row.holdingDaily.recovery.openOutsideRange,false);
 assert.equal(row.dataQuality.complete,true);assert.equal(row.metrics.date,'2026-12-15');assert.equal(row.metrics.rawClose,close);
 assert.equal(row.holdingDaily.confirmed,true);assert.equal(row.holdingDaily.reference,false);
 assert.equal(row.holdingDaily.close,single.chart.result[0].indicators.adjclose[0].adjclose[0]);
 assert.notEqual(row.holdingDaily.close,row.quote.price,'do not source the close from the rounded quote');
 assert.ok(Math.abs(row.holdingDaily.ema21-331.84398)<0.00001);assert.equal(row.metrics.ema21,row.holdingDaily.ema21);
 assert.deepEqual([summary.valid,summary.recovered,summary.latestPending],[1,1,0]);
 assert.deepEqual([checkpoints.at(-1).deferredLatest,checkpoints.at(-1).total],[0,0]);
 assert.equal(history.chart.result[0].indicators.quote[0].close.at(-1),null);
});

test('AWI keeps verified holding prices even when a longer fallback still has nulls and the open exceeds the high',async t=>{
 const urls=[],full=fixture('','AWI'),day=fixture('-single','AWI');
 // Use a shorter prefix window first, so later multi-month responses have
 // strictly more valid bars but no completed closing price for the target.
 const first=structuredClone(full),row=first.chart.result[0];
 for(const values of [row.timestamp,...Object.values(row.indicators.quote[0]),row.indicators.adjclose[0].adjclose])values.splice(0,16);
 t.mock.method(Date,'now',()=>now*1000);
 t.mock.method(globalThis,'fetch',async raw=>{
  const url=new URL(raw);urls.push(url);
  return Response.json(isDay(url)?day:urls.length===1?first:full);
 });
 const job=await scanVolumeQueue([{symbol:'AWI',market:'US'}],{pauseMs:0});
 const result=job.results[0];
 assert.equal(urls.filter(isDay).length,1);assert.ok(urls.length>2);
 assert.equal(result.holdingDaily.confirmed,true);assert.equal(result.holdingDaily.date,'2026-12-15');
 assert.equal(result.holdingDaily.close,day.chart.result[0].indicators.adjclose[0].adjclose[0]);
 assert.ok(Number.isFinite(result.holdingDaily.ema21));
 assert.equal(result.holdingDaily.recovery.method,'yahoo-single-day');assert.equal(result.historyRecovery.repair.openOutsideRange,true);
 assert.equal(result.holdingDaily.recovery.openOutsideRange,true);
 assert.equal(result.dataQuality.complete,false);assert.equal(result.status,'insufficient_data');
 assert.equal(result.technicalBreakout,false);assert.equal(result.eligible,false);
 assert.equal(summarizeDataQuality(job.results).recovered,0);
});

test('inconsistent or incomplete daily evidence never promotes a close or multiplies single-day requests',async()=>{
 for(const change of [
  d=>d.meta.symbol='MSFT',d=>d.meta.currency='TWD',d=>d.timestamp[0]-=86400,
  d=>d.indicators.quote[0].volume[0]++,d=>d.indicators.quote[0].open[0]+=1,
  d=>d.indicators.adjclose[0].adjclose[0]=null,d=>d.indicators.quote[0].close[0]=null,
  d=>d.indicators.adjclose[0].adjclose[0]/=2,d=>d.meta.chartPreviousClose++,
  d=>d.events={dividends:{fake:{date:1797345000,amount:0.5}}}
 ]){
  const invalid=structuredClone(single);change(invalid.chart.result[0]);
  const {quality,chart,urls}=await replay(invalid);
  assert.equal(quality.code,'latest_session_pending');assert.equal(quality.confirmedThrough,'2026-12-14');
  assert.equal(chart._historyRecovery.recovered,false);assert.equal(urls.filter(isDay).length,1);assert.equal(urls.length,4);
  assert.equal(chart.indicators.quote[0].close.at(-1),null);
 }
});

test('a failed exact-day request preserves the usual whole-history fallback and forced revalidation',async()=>{
 const full=structuredClone(history),r=full.chart.result[0],i=r.timestamp.length-1;
 r.indicators.quote[0].close[i]=329.12;r.indicators.adjclose[0].adjclose[i]=329.12;
 const {chart,quality,urls}=await replay(new Response('busy',{status:429}),{backup:full,force:true});
 assert.equal(quality.complete,true);assert.equal(chart.indicators.quote[0].close.at(-1),329.12);
 assert.equal(urls.length,3);assert.ok(urls.every(url=>url.searchParams.has('_')));
 assert.equal(urls[2].hostname,'query2.finance.yahoo.com');assert.equal(chart._historyRecovery.repair,undefined);
});

test('a rate limit on the backup host also blocks its expanded window after exact-day lookup',async()=>{
 const {chart,urls}=await replay(new Response('busy',{status:429}),{primary:new Response('unavailable',{status:503}),backup:history});
 assert.equal(urls.length,3);assert.ok(isDay(urls[2]));assert.equal(urls[2].hostname,'query2.finance.yahoo.com');
 assert.equal(chart._historyRecovery.recovered,false);
});

test('the single-session path cannot promote an open or newly closed session during the publication grace',async()=>{
 for(const iso of ['2026-12-15T20:59:00Z','2026-12-15T21:59:00Z']){
  const active=structuredClone(history),at=Date.parse(iso)/1000;
  active.chart.result[0].meta.regularMarketTime=Math.min(at,1797368403);
  const {quality,urls}=await replay(single,{primary:active,at});
  assert.equal(quality.latestDate,'2026-12-14');assert.equal(urls.filter(isDay).length,0);
 }
});
