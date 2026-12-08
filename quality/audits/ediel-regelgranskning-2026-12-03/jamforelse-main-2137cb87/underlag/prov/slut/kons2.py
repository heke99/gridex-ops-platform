import gzip,json,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/jamforelse-main-2137cb87/'
rows={json.loads(l)['id']:json.loads(l) for l in gzip.open(D+'JAMFORELSE_v54_mot_main.jsonl.gz','rt')}
M=[json.loads(l) for l in gzip.open(D+'../regelmatris-v54/regler_v54.jsonl.gz','rt')]
print(collections.Counter(m['sakerhet'] for m in M))
sel=[m for m in M if m['sakerhet'] in ('KÄLLA','HÄRLEDD','BESLUT','GRIDEX','LUCKA') or (m['sakerhet']=='PROV' and m.get('provar_regel') not in ('okopplad','',None))]
sid={m['id'] for m in sel}
print('valda',len(sel),len(sid),'saknas i jmf',len(sid-rows.keys()),'extra i jmf',len(rows.keys()-sid))
Mi={m['id']:m for m in M}
bad=[i for i in rows if i in Mi and rows[i]['sakerhet']!=Mi[i]['sakerhet']]
print('sakerhet-diff',len(bad),bad[:3])
print(json.load(open(D+'../regelmatris-v54/regler_v54_meta.json'))['antal'] if __import__('os').path.exists(D+'../regelmatris-v54/regler_v54_meta.json') else 'no meta')
# verdikt/allvarlighet distribution among kluster
import csv
K=list(csv.DictReader(open(D+'KLUSTER.tsv'),delimiter='\t'))
print('kluster rader',len(K), collections.Counter(k['verdikt'] for k in K), collections.Counter((k['verdikt'],k['allvarlighet']) for k in K))
kn=collections.Counter(k['kluster'] for k in K); print('dubbla kluster',[k for k,v in kn.items() if v>1])
# compare kluster antal_rader with jsonl
jc=collections.Counter(r['kluster'] for r in rows.values() if r['kluster'])
jcf=collections.Counter(r['kluster'] for r in rows.values() if r['kluster'] and r['utfall'] in ('FEL','FEL MOT BESLUT','AVVIKELSE MOT GRIDEX-KRAV','SAKNAS I KODEN'))
diff=[(k['kluster'],k['antal_rader'],jc.get(k['kluster']),jcf.get(k['kluster'])) for k in K if str(jcf.get(k['kluster'],0))!=k['antal_rader']]
print('antal-diff',len(diff)); [print(d) for d in diff[:40]]
print('kluster i jsonl ej i tsv', set(jc)-set(kn))
# verdikt consistency between jsonl and tsv
kv={k['kluster']:(k['verdikt'],k['allvarlighet']) for k in K}
vb=collections.Counter()
for r in rows.values():
  if r['kluster'] and r['kluster'] in kv and (r['verdikt'],r['allvarlighet'])!=kv[r['kluster']]: vb[(r['kluster'],r['verdikt'],r['allvarlighet'],kv[r['kluster']])]+=1
print('verdikt-diff',len(vb)); [print(x,n) for x,n in list(vb.items())[:20]]
