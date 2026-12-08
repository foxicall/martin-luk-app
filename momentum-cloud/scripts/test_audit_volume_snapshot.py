import unittest,json,hashlib,tempfile
from audit_volume_snapshot import decode_page,audit_rows,fetch_audit
class AuditTests(unittest.TestCase):
    def fixture(self):
        row={'symbol':'AAPL','market':'US','status':'insufficient_data','fetchedAt':1000,'dataQuality':{'code':'latest_session_pending','latestDate':'2026-12-07','confirmedThrough':'2026-12-04','missingFields':['close','adjclose']},'lastCompleteAssessment':{'eligible':False},'historyRecovery':{'attempts':[{'host':h,'range':'1y','state':'latest_session_pending'} for h in ['query1.finance.yahoo.com','query2.finance.yahoo.com']]},'quote':{'price':999}}
        raw=json.dumps({'version':2,'strategyVersion':'volume-breakout-1.0.0','runId':'1-1','results':[row]}).encode();digest=hashlib.sha256(raw).hexdigest();spec={'path':'volume-runs/1-1/page-0-'+digest[:20]+'.json','sha256':digest,'count':1}
        m={'runId':'1-1','processed':1,'pages':[spec],'dataQuality':{'latestPending':1,'markets':{'TW':{'valid':0,'missing':0,'failed':0},'US':{'valid':0,'missing':1,'failed':0}}}}
        return row,raw,spec,m
    def test_page_integrity(self):
        row,raw,spec,m=self.fixture();self.assertEqual(decode_page(raw,spec,'1-1'),[row]);self.assertRaises(ValueError,decode_page,raw+b' ',spec,'1-1');self.assertRaises(ValueError,decode_page,raw,spec,'2-1')
    def test_manifest_counts(self):
        row,raw,spec,m=self.fixture();m['dataQuality']['latestPending']=0;self.assertRaises(ValueError,audit_rows,m,[row],'a'*40,b'{}')
    def test_missing_close_never_repaired_from_quote(self):
        row,raw,spec,m=self.fixture();r=audit_rows(m,[row],'a'*40,json.dumps(m).encode());self.assertEqual(r['missingFieldSets'],{'adjclose,close':1});self.assertEqual(r['historicalEligible'],{'False':1});self.assertEqual(row['quote']['price'],999)
    def test_duplicate_identity(self):
        row,raw,spec,m=self.fixture();m['processed']=2;m['pages'][0]['count']=2;self.assertRaisesRegex(ValueError,'Duplicate identity',audit_rows,m,[row,row],'a'*40,b'{}')
    def test_pinned_fetch_saves_evidence(self):
        row,raw,spec,m=self.fixture();files={'volume-latest.json':json.dumps(m).encode(),spec['path']:raw}
        with tempfile.TemporaryDirectory() as out:r=fetch_audit('a'*40,out,files.__getitem__)
        self.assertEqual(r['checksummedPages'],1);self.assertEqual(r['pendingSourceAgreement'],{'2':1})
    def test_unpinned_ref_rejected(self):
        self.assertRaises(ValueError,fetch_audit,'main','/tmp/no-output',lambda p:b'{}')
if __name__=='__main__':unittest.main()
