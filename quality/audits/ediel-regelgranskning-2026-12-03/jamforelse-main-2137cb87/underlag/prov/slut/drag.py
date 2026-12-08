import gzip,json,random,collections
D='/home/user/gridex-ops-platform/quality/audits/ediel-regelgranskning-2026-12-03/jamforelse-main-2137cb87/'
rows=[json.loads(l) for l in gzip.open(D+'JAMFORELSE_v54_mot_main.jsonl.gz','rt')]
M={}
for l in gzip.open(D+'../regelmatris-v54/regler_v54.jsonl.gz','rt'):
  m=json.loads(l); M[m['id']]=m
rng=random.Random(20261206)
def strat(pool,n,cap=None):
  by=collections.defaultdict(list)
  for r in pool: by[r['omrade']].append(r)
  for o in by: rng.shuffle(by[o])
  out=[]; areas=sorted(by)
  i=0
  while len(out)<n:
    progressed=False
    for o in areas:
      if len(out)>=n: break
      if i<len(by[o]): out.append(by[o][i]); progressed=True
    i+=1
    if not progressed: break
  return out
S={}
S['OK']=strat([r for r in rows if r['utfall']=='OK'],60)
S['FEL']=strat([r for r in rows if r['utfall'] in('FEL','FEL MOT BESLUT')],60)
sak=[r for r in rows if r['utfall']=='SAKNAS I KODEN']
g27=[r for r in sak if r['kluster']=='27A-GLOBAL']; rng.shuffle(g27)
S['SAKNAS']=g27[:10]+strat([r for r in sak if r['kluster']!='27A-GLOBAL'],20)
S['EJ']=strat([r for r in rows if r['utfall']=='EJ PRÖVAD'],20)
S['UTANFOR']=strat([r for r in rows if r['utfall']=='UTANFÖR-ANM'],20)
with open('urval.jsonl','w') as f:
  for k,v in S.items():
    for r in v:
      m=M[r['id']]
      f.write(json.dumps({'grupp':k,'id':r['id'],'omrade':r['omrade'],'utfall':r['utfall'],'kluster':r['kluster'],'kodstalle':r['kodstalle'],'test':r['test'],'motivering':r['motivering'],'fp_skal':r.get('fp_skal',''),
       'sakerhet':m['sakerhet'],'meddelande':m['meddelande'],'variant':m['variant'],'falt':m['falt'],'riktning':m['riktning'],'giltig':str(m['giltig_fran'])+'..'+str(m['giltig_till']),'regel':m['regel'],'forvantat':m['forvantat_beteende'],'testfall':m['testfall'],'kalla':str(m['kalla_dokument'])+' '+str(m['kalla_sida']),'citat':(m['kalla_citat'] or '')[:300],'provar':m.get('provar_regel')},ensure_ascii=False)+'\n')
for k,v in S.items(): print(k,len(v),collections.Counter(r['omrade'] for r in v))
