#!/usr/bin/env python3
"""Read-only, pinned public snapshot audit. Does not fetch quotes or publish data."""
import argparse,collections,concurrent.futures,datetime,gzip,hashlib,json,pathlib,re,urllib.request

def counts(values):
    return dict(sorted(collections.Counter(values).items()))

def decode_page(raw, spec, run_id):
    if hashlib.sha256(raw).hexdigest()!=spec['sha256']:
        raise ValueError('Page checksum mismatch: '+spec['path'])
    page=json.loads(raw)
    if page.get('version')!=2 or page.get('runId')!=run_id or page.get('strategyVersion')!='volume-breakout-1.0.0':
        raise ValueError('Page provenance mismatch')
    rows=page.get('results')
    if not isinstance(rows,list) or len(rows)!=spec['count']:
        raise ValueError('Page count mismatch')
    return rows

def audit_rows(manifest,rows,snapshot_sha,manifest_raw):
    if len(rows)!=manifest['processed'] or len(rows)!=sum(p['count'] for p in manifest['pages']):
        raise ValueError('Manifest row count mismatch')
    if len({r['symbol'] for r in rows})!=len(rows):
        raise ValueError('Duplicate identity')
    if any(r.get('market') not in ['US','TW'] for r in rows):
        raise ValueError('Invalid market')
    pending=[r for r in rows if r.get('dataQuality',{}).get('code')=='latest_session_pending']
    pending_times=[r['fetchedAt'] for r in pending]
    cause=lambda r:'unavailable' if r.get('error') else r.get('dataQuality',{}).get('code','unknown')
    record_counts={m:{'valid':sum(r['market']==m and not r.get('error') and r['status']!='insufficient_data' for r in rows),'missing':sum(r['market']==m and not r.get('error') and r['status']=='insufficient_data' for r in rows),'failed':sum(r['market']==m and bool(r.get('error')) for r in rows)} for m in ['TW','US']}
    dq=manifest.get('dataQuality',{})
    if dq.get('latestPending')!=len(pending):raise ValueError('Manifest latestPending mismatch')
    for market,numbers in record_counts.items():
        for key,value in numbers.items():
            if dq.get('markets',{}).get(market,{}).get(key)!=value:raise ValueError('Manifest market count mismatch')
    return {
        'snapshotCommit':snapshot_sha,'manifestSHA256':hashlib.sha256(manifest_raw).hexdigest(),
        'manifestGitBlobSHA1':hashlib.sha1(b'blob '+str(len(manifest_raw)).encode()+b'\0'+manifest_raw).hexdigest(),
        'snapshotRun':manifest['runId'],'sourceCommit':manifest.get('sourceCommit'),
        'startedAt':manifest.get('startedAt'),'completedAt':manifest.get('completedAt'),
        'scheduledMarket':manifest.get('scheduledMarket'),'scheduledFor':manifest.get('scheduledFor'),
        'checksummedPages':len(manifest['pages']),'rows':len(rows),'uniqueSymbols':len({r['symbol'] for r in rows}),
        'markets':counts(r['market'] for r in rows),'marketCounts':record_counts,
        'marketCauses':{m:counts(cause(r) for r in rows if r['market']==m) for m in ['TW','US']},
        'latestPending':len(pending),'pendingMarkets':counts(r['market'] for r in pending),
        'pendingLatestDates':counts(r['dataQuality'].get('latestDate','unknown') for r in pending),
        'confirmedThrough':counts(r['dataQuality'].get('confirmedThrough','unknown') for r in pending),
        'missingFieldSets':counts(','.join(sorted(r['dataQuality'].get('missingFields',[]))) for r in pending),
        'historicalEligible':counts(str(r.get('lastCompleteAssessment',{}).get('eligible')) for r in pending),
        'pendingSourceAgreement':counts(str(len({a['host'] for a in r.get('historyRecovery',{}).get('attempts',[]) if a.get('state')=='latest_session_pending'})) for r in pending),
        'pendingAttempts':counts(a['host']+'/'+a['range']+'/'+a['state'] for r in pending for a in r.get('historyRecovery',{}).get('attempts',[])),
        'pendingFetchedRangeUTC':[datetime.datetime.fromtimestamp(t,datetime.timezone.utc).isoformat() for t in [min(pending_times),max(pending_times)]] if pending_times else [],
        'allStatusCounts':counts(r['status'] for r in rows),'dataQualityCauses':counts(cause(r) for r in rows),
        'manifestDataQuality':dq,'pageReceipts':[{'path':p['path'],'count':p['count'],'sha256':p['sha256'],'verified':True} for p in manifest['pages']],
        'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'limits':['Source-gap diagnoses and attempts are recorded assessment evidence; original historical Yahoo bodies are not present in the snapshot.', 'A later live quote sample cannot prove recovery of all symbols or alter the pinned historical snapshot.']
    }

def fetch_audit(snapshot_sha,out,fetcher=None):
    if not re.fullmatch('[a-f0-9]{40}',snapshot_sha):raise ValueError('A pinned full commit SHA is required')
    base='https://raw.githubusercontent.com/foxicall/martin-luk-app/'+snapshot_sha+'/'
    def fetch(path):
        if fetcher:return fetcher(path)
        req=urllib.request.Request(base+path,headers={'User-Agent':'Momentum-readonly-audit'})
        with urllib.request.urlopen(req,timeout=30) as response:return response.read()
    raw=fetch('volume-latest.json');manifest=json.loads(raw)
    pages=manifest.get('pages')
    if not isinstance(pages,list) or not 0<len(pages)<=80:raise ValueError('Invalid page list')
    if len({p['path'] for p in pages})!=len(pages):raise ValueError('Duplicate page')
    for p in pages:
        if not re.fullmatch('volume-runs/[0-9]+-[0-9]+/page-[0-9]+-[a-f0-9]{20}.json',p['path']) or not re.fullmatch('[a-f0-9]{64}',p['sha256']) or not 1<=p['count']<=250:raise ValueError('Invalid page metadata')
    def read(p):return decode_page(fetch(p['path']),p,manifest['runId'])
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:rows=[r for part in pool.map(read,pages) for r in part]
    report=audit_rows(manifest,rows,snapshot_sha,raw)
    out=pathlib.Path(out);out.mkdir(parents=True,exist_ok=True)
    (out/'volume-latest.pinned.json').write_bytes(raw)
    (out/'snapshot-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    with gzip.open(out/'snapshot-rows.json.gz','wt',encoding='utf8') as f:json.dump(rows,f,ensure_ascii=False)
    (out/'representative-rows.json').write_text(json.dumps([r for r in rows if r['symbol'] in ['AAPL','ASML','NVDA','MSFT','2330.TW']],ensure_ascii=False,indent=2))
    return report

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--snapshot-sha',required=True);p.add_argument('--output',required=True);args=p.parse_args();r=fetch_audit(args.snapshot_sha,args.output)
    print(json.dumps({k:r[k] for k in ['snapshotCommit','manifestSHA256','snapshotRun','checksummedPages','rows','markets','marketCounts','marketCauses','latestPending','pendingLatestDates','confirmedThrough','missingFieldSets','pendingSourceAgreement','pendingFetchedRangeUTC']},ensure_ascii=False,indent=2))
if __name__=='__main__':main()
