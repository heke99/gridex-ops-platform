import gzip,json,re,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/'
J={}
for l in gzip.open(D+'jamforelse-main-2137cb87/JAMFORELSE_v54_mot_main.jsonl.gz','rt'):
  r=json.loads(l); J[r['id']]=r
c=collections.Counter(); ex=[]
for l in gzip.open(D+'regelmatris-v54/regler_v54.jsonl.gz','rt'):
  m=json.loads(l)
  if 'Kombinations-ID' not in m['kolumner'] or m['id'] not in J: continue
  r=J[m['id']]
  if r['utfall']!='OK': continue
  fa=m['kolumner'].get('Fältavsteg och felkod','')
  lines=[x for x in fa.split('\n') if x.strip()]
  exp=set(); ok=True
  for ln in lines:
    mm=re.match(r'\S+ · fält (\[[^\]]*\]|\d+) · (ERC (\d+)|ingen avvisning)',ln)
    if not mm: ok=False;break
    if mm.group(3):
      fs=re.findall(r'\d+',mm.group(1))
      exp.add((mm.group(3),tuple(fs)))
  mo=re.search(r'negativ APERAK (\[\[.*?\]\])',r['motivering'])
  if not ok or not mo: continue
  got=[tuple(x) for x in json.loads(mo.group(1).replace("'",'"'))]
  # each got code must be in some expected (erc, field in fields)
  bad=[g for g in got if not any(g[0]==e and g[1] in fs for e,fs in exp)]
  miss=[e for e in exp if not any(g[0]==e[0] and g[1] in e[1] for g in got)]
  k=('extra' if bad else '')+('miss' if miss else '') or 'match'
  c[k]+=1
  if k!='match' and len(ex)<6: ex.append((m['id'],lines,got))
print(c)
for e in ex: print(e)
