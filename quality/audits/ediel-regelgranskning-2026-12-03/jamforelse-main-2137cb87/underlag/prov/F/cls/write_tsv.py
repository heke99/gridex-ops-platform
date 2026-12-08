import json,gzip,collections,re
J='<JMF>/'
O=json.load(open(J+'F/cls/out.json'))
P=[json.loads(l) for l in gzip.open(J+'omrade_F.jsonl.gz','rt',encoding='utf-8')]
BY={p['id']:p for p in P}
assert len(P)==len(O)==len(set(p['id'] for p in P))
def clean(s,n=None):
  s=re.sub(r'[\t\r\n]+',' ',str(s)).strip()
  assert '/tmp' not in s
  if n and len(s)>n: s=s[:n-1].rstrip()+'…'
  return s
rows=[];cnt=collections.Counter();bysak=collections.Counter()
for p in P:
  u,k,t,m=O[p['id']]
  sak=p['sakerhet']
  if u=='FEL':
    base=BY[p['provar_regel']]['sakerhet'] if sak=='PROV' and p['provar_regel'] in BY else sak
    if base=='GRIDEX': u='AVVIKELSE MOT GRIDEX-KRAV'
    elif base=='BESLUT': u='FEL MOT BESLUT'
    elif base=='LUCKA': u='LUCKA'
    elif base=='PROV': u='EJ PRÖVAD'; m='Okopplat prov är aldrig ensam grund för FEL. '+m
  cnt[u]+=1; bysak[(sak,u)]+=1
  rows.append('\t'.join([p['id'],sak,u,clean(k,250),clean(t,200),clean(m,300)]))
with open(J+'ut_F.tsv','w',encoding='utf-8') as f:
  f.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n'); f.write('\n'.join(rows)+'\n')
print(cnt,sum(cnt.values())); print(sorted(bysak.items()))
