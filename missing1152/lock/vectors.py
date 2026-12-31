from datetime import datetime,timezone
from hashlib import sha256
from pathlib import Path
import json
def digest(members):
 return sha256(json.dumps(members,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
def micros(iso):
 return str((datetime.fromisoformat(iso)-datetime(1970,1,1,tzinfo=timezone.utc))//__import__('datetime').timedelta(microseconds=1))
def vector(direction,version):
 p={'environment':'production','direction':direction,'resolution':'quarter_hour','facilityId':'735999000000000006',
    'periodStart':'2027-03-01T00:00:00.000001+01:00','periodEnd':'2027-04-01T00:00:00+02:00',
    'contractVersion':version,'signedVersion':'godkänd-2'}
 for i,s in enumerate(['companyId','gridOwnerId','customerId','meteringPointId','supplyPeriodId','contractId']):
  p[s]='11520000-0000-4000-8000-%012d'%(i+1)
 start,end=map(micros,[p['periodStart'],p['periodEnd']])
 sk=digest(['missing-values/scope/2',p['environment'],p['companyId'],p['facilityId'],p['direction']])
 ck=digest(['missing-values/case/2',sk,p['gridOwnerId'],p['customerId'],start,end])
 token='GX-MV-'+ck[:32].translate(str.maketrans('0123456789abcdef','GHIJKLMNOPABCDEF'))
 basis=digest(['missing-values/basis/2',ck,p['meteringPointId'],p['supplyPeriodId'],p['contractId'],p['contractVersion'],p['signedVersion'],p['resolution']])
 return {'request':p,'expected':{'scopeKey':sk,'caseNumber':token,'bindingSha256':basis,'startMicros':start,'endMicros':end}}
out=json.dumps([vector(d,v) for d in ['consumption','production'] for v in ['v1','v2-Å"\\']],ensure_ascii=False,indent=2)+'\n'
path=Path('vectors.json')
if path.exists():assert out==path.read_text()
else:path.open('x').write(out)
