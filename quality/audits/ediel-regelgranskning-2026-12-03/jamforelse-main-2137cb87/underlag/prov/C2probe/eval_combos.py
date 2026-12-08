import gzip,json,re,collections,sys
R={}
for l in gzip.open('omrade_C2.jsonl.gz','rt'):
    r=json.loads(l)
    if r['flik']=='Z06 el fältkombinationer': R[r['id']]=r
O={x['id']:x for x in json.load(open('C2probe/combos_out.json'))}
res={}
for id,r in R.items():
    k=r['kolumner']; o=O[id]; fa=k.get('Fältavsteg och felkod',''); facit=k['Källfacit för fälten']; vill=k.get('Villkor','')
    errs=set()
    for p in o.get('plan',[]):
        for e in p[1]: errs.add((e[0],e[1]))
    neg=any(p[0]=='negative' for p in o.get('plan',[]))
    pos=any(p[0]=='positive' for p in o.get('plan',[]))
    problems=[]
    exp=[]
    for part in re.split(r'\n|(?<=\.) (?=[0-9]{3}_)',fa):
        m=re.match(r'([0-9A-ZÅÄÖ_]+) · fält ([^·]+) · ([^·]+)',part.strip())
        if m: exp.append((m.group(1),m.group(2).strip(),m.group(3).strip()))
    for code,f,erc in exp:
        if erc.startswith('ERC'):
            want=(erc.split()[1],f)
            if want not in errs: problems.append(f'saknar ERC {want[0]} på {f}')
        elif 'OFÖRENLIGA' in code:
            fs=re.findall(r'\d{3}',f)
            if not any(e[1] in fs for e in errs): problems.append(f'ingen avvisning på {"/".join(fs)} trots oförenlig kombination')
        elif 'ingen avvisning' in erc:
            if any(e[1]==f for e in errs): problems.append(f'avvisar {f} trots ingen avvisning')
    if facit=='OTILLÅTEN':
        if not neg: problems.append('accepteras trots otillåten kombination')
    elif facit.startswith('FÖRENLIG') or 'AVVISAS INTE' in facit:
        bad=[e for e in errs if e[1] in ('217','242','254')]
        if bad or not pos: problems.append(f'avvisas trots förenlig: {sorted(errs)} app={o.get("app")}')
    elif facit=='VILLKORLIGT_FÖRENLIG':
        if 'Ingen 41 för utelämnad 217' in vill and ('41','217') in errs: problems.append('ERC41 på utelämnad 217 i G')
        if 'Börjar användas 2026-10-01' in vill: problems.append('L654Q:s startdatum 2026-10-01 kontrolleras inte i koden (produktlistan är odaterad)') if False else None
    res[id]=(problems,o,facit,exp)
c=collections.Counter()
for id,(p,o,f,e) in res.items(): c[(f, 'OK' if not p else p[0][:60], o.get('app'))]+=1
for k,v in sorted(c.items(),key=lambda x:-x[1]): print(v,k)
json.dump({id:{'problems':p,'app':o.get('app'),'errs':[e for pl in o.get('plan',[]) for e in pl[1]],'facit':f} for id,(p,o,f,e) in res.items()},open('C2probe/combos_eval.json','w'),ensure_ascii=False)
