import gzip,json,re,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/'
J={}
for l in gzip.open(D+'jamforelse-main-2137cb87/JAMFORELSE_v54_mot_main.jsonl.gz','rt'):
  r=json.loads(l); J[r['id']]=r
n=collections.Counter(); ex=[]
for l in gzip.open(D+'regelmatris-v54/regler_v54.jsonl.gz','rt'):
  m=json.loads(l)
  if 'Kombinations-ID' not in m['kolumner'] or m['id'] not in J: continue
  r=J[m['id']]
  fa=m['kolumner'].get('Fältavsteg och felkod','')
  exp=set()
  for part in fa.split('. '):
    mm=re.findall(r'fält (\d+) · ERC (\d+)',part)
    for f,e in mm: exp.add((e,f))
  mo=re.search(r'negativ APERAK (\[\[.*?\]\])',r['motivering'])
  got=set(tuple(x) for x in json.loads(mo.group(1).replace("'",'"'))) if mo else None
  key=(r['utfall'], 'neg' if mo else 'pos/annat')
  if got is not None and exp:
    key+=('match' if got==exp else ('extra' if exp<got else 'diff'),)
  n[key]+=1
  if r['utfall']=='OK' and got is not None and exp and got!=exp and len(ex)<8: ex.append((m['id'],fa[:120],got))
for k,v in sorted(n.items()): print(k,v)
for e in ex: print(e)
