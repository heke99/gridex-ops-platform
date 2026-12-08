import gzip,json,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/jamforelse-main-2137cb87/'
rows=[json.loads(l) for l in gzip.open(D+'JAMFORELSE_v54_mot_main.jsonl.gz','rt')]
for k in ['27A-GLOBAL','F-313','G-Z04L-24H','F-VILLKOR','F-311-BPI','G-PROVREGISTER']:
  rr=[r for r in rows if r['kluster']==k and r['allvarlighet']=='']
  print(k,collections.Counter((r['utfall'],r['utfall_granskare']) for r in rr))
  for r in rr[:2]: print('  ',r['id'],r['utfall'],'|',r.get('fp_skal','')[:200])
# rows with FEL-like outcome but no kluster
fel=('FEL','FEL MOT BESLUT','AVVIKELSE MOT GRIDEX-KRAV','SAKNAS I KODEN')
nk=[r for r in rows if r['utfall'] in fel and not r['kluster']]
print('FEL-utfall utan kluster',len(nk),collections.Counter(r['utfall'] for r in nk))
# FEL rows in FP clusters
import csv
K=list(csv.DictReader(open(D+'KLUSTER.tsv'),delimiter='\t'))
fp={k['kluster'] for k in K if k['verdikt'].startswith('FALSKT') or k['verdikt'].startswith('MATRIS')}
x=[r for r in rows if r['kluster'] in fp and r['utfall'] in fel]
print('FEL-utfall i FP-kluster',len(x),collections.Counter((r['kluster'],r['utfall']) for r in x))
print('utfall i FP-kluster',collections.Counter(r['utfall'] for r in rows if r['kluster'] in fp))
print('fp_skal rader',sum(1 for r in rows if r.get('fp_skal')), collections.Counter((r['utfall_granskare'],r['utfall']) for r in rows if r.get('fp_skal')))
print('utfall!=granskare',collections.Counter((r['utfall_granskare'],r['utfall']) for r in rows if r['utfall']!=r['utfall_granskare']))
# sum of FEL-like = 1882+12+11+14735
print('FEL-lika tot',sum(1 for r in rows if r['utfall'] in fel), 'i kluster',sum(1 for r in rows if r['utfall'] in fel and r['kluster']))
