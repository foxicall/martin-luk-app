import test from 'node:test';
import assert from 'node:assert/strict';
import {vbDaily} from '../volume/volume-data.js';
const seconds=t=>Date.parse(t)/1000;
function chart({date,start,end,market='US',regular=true}){
 const time=seconds(date+'T'+start+'Z'),close=seconds(date+'T'+end+'Z');
 return {meta:{symbol:market==='US'?'TIME':'2330.TW',currency:market==='US'?'USD':'TWD',regularMarketPrice:102,regularMarketTime:close,...(regular?{currentTradingPeriod:{regular:{start:time,end:close}}}:{})},timestamp:[time-86400,time],indicators:{quote:[{open:[100,101],high:[102,103],low:[99,100],close:[101,102],volume:[1000,1100]}],adjclose:[{adjclose:[101,102]}]}};
}
function hasCurrent(data,market,at){return vbDaily(data,market,seconds(at)).bars.some(b=>b.date===at.slice(0,10));}
test('US normal closes retain one-hour grace in standard and daylight time',()=>{
 for(const [date,start,end,before,after] of [['2026-12-07','14:30','21:00','21:59','22:00'],['2026-07-06','13:30','20:00','20:59','21:00']]){
  const data=chart({date,start,end});assert.equal(hasCurrent(data,'US',date+'T'+before+'Z'),false);assert.equal(hasCurrent(data,'US',date+'T'+after+'Z'),true);
 }
});
test('13:00 early close is accepted at 14:00 local in both DST regimes',()=>{
 for(const [date,start,end,before,after] of [['2026-11-27','14:30','18:00','18:59','19:00'],['2025-07-03','13:30','17:00','17:59','18:00']])for(const regular of [true,false]){
  const data=chart({date,start,end,regular});assert.equal(hasCurrent(data,'US',date+'T'+before+'Z'),false);assert.equal(hasCurrent(data,'US',date+'T'+after+'Z'),true);
 }
});
test('same-date source-confirmed special close controls the grace period',()=>{
 const date='2026-12-07',data=chart({date,start:'14:30',end:'19:00'}); // source-confirmed 14:00 NY close
 assert.equal(hasCurrent(data,'US',date+'T19:59Z'),false);assert.equal(hasCurrent(data,'US',date+'T20:00Z'),true);
});
test('a different session date cannot supply an early close to the current day',()=>{
 const date='2026-12-07',data=chart({date,start:'14:30',end:'21:00'});data.meta.currentTradingPeriod.regular={start:seconds('2026-12-08T14:30Z'),end:seconds('2026-12-08T18:00Z')};
 assert.equal(hasCurrent(data,'US',date+'T19:00Z'),false);assert.equal(hasCurrent(data,'US',date+'T22:00Z'),true);
});
test('holidays, weekends and in-session bars do not become completed daily signals',()=>{
 for(const date of ['2026-11-26','2026-12-25','2026-12-06']){const data=chart({date,start:'14:30',end:'21:00'});assert.equal(hasCurrent(data,'US',date+'T22:00Z'),false);}
 const d=chart({date:'2026-12-07',start:'14:30',end:'21:00'});assert.equal(hasCurrent(d,'US','2026-12-07T20:00Z'),false);
});
test('Taiwan completion grace remains fifteen minutes and respects its holiday calendar',()=>{
 const date='2026-12-08',data=chart({date,start:'01:00',end:'05:30',market:'TW'});
 assert.equal(hasCurrent(data,'TW',date+'T05:44Z'),false);assert.equal(hasCurrent(data,'TW',date+'T05:45Z'),true);
 data.marketCalendar={years:[2026],closedDates:[date]};assert.equal(hasCurrent(data,'TW',date+'T06:30Z'),false);
});
