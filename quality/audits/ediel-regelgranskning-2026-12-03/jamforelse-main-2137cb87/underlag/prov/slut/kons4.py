import gzip,json,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/jamforelse-main-2137cb87/'
rows=[json.loads(l) for l in gzip.open(D+'JAMFORELSE_v54_mot_main.jsonl.gz','rt')]
print('granskare',collections.Counter(r['utfall_granskare'] for r in rows))
print('FMB',collections.Counter((r['omrade'],r['kluster'],r['verdikt'],r['allvarlighet']) for r in rows if r['utfall']=='FEL MOT BESLUT'))
print('AVV',collections.Counter((r['omrade'],r['kluster'],r['verdikt'],r['allvarlighet']) for r in rows if r['utfall']=='AVVIKELSE MOT GRIDEX-KRAV'))
print('LUCKA',[(r['id'],r['kodstalle'][:60]) for r in rows if r['utfall']=='LUCKA'])
g=[r for r in rows if r['omrade']=='G' and r['utfall']=='EJ PRÖVAD']
c=collections.Counter(r['motivering'][:90] for r in g)
for k,v in c.most_common(25): print(v,k)
