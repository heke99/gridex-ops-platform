import gzip,json,csv,collections,sys
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/jamforelse-main-2137cb87/'
rows=[json.loads(l) for l in gzip.open(D+'JAMFORELSE_v54_mot_main.jsonl.gz','rt')]
print('rader',len(rows))
ids=collections.Counter(r['id'] for r in rows); print('unika id',len(ids),'dubbletter',[k for k,v in ids.items() if v>1][:5])
keys=collections.Counter(tuple(sorted(r.keys())) for r in rows); print(keys)
U=collections.Counter(r['utfall'] for r in rows); print(U)
po=collections.defaultdict(collections.Counter)
for r in rows: po[r['omrade']][r['utfall']]+=1
for o in sorted(po): print(o,dict(po[o]),sum(po[o].values()))
# EJ PRÖVAD per sakerhet
ej=collections.defaultdict(collections.Counter)
for r in rows:
  if r['utfall']=='EJ PRÖVAD': ej[r['omrade']][r['sakerhet']]+=1
for o in sorted(ej): print('EJ',o,dict(ej[o]))
print('sakerhet tot',collections.Counter(r['sakerhet'] for r in rows))
# empty/blank utfall
print('tomt utfall',sum(1 for r in rows if not r['utfall']))
# matrix ids
M=[json.loads(l) for l in gzip.open(D+'../regelmatris-v54/regler_v54.jsonl.gz','rt')]
print('matris rader',len(M), 'keys', list(M[0].keys())[:40])
