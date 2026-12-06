import gzip,json,sys,collections
sys.path.insert(0,'F'); from codematrix import load
M=load()
P=[json.loads(l) for l in gzip.open('omrade_F.jsonl.gz','rt',encoding='utf-8')]
F=[p for p in P if p['typ']=='fält' and p['meddelande'].startswith('UTILTS ') and p['meddelande'] not in ('UTILTS ERR',)]
out=collections.Counter()
for p in F:
  code=p['meddelande'].split()[1]; f=p['falt']; k=p['kolumner']
  rdo=k.get('R/D/O i undertypen') or 'X'
  if rdo in ('–','-',None,'None'): rdo='X'
  c=M.get((code,f))
  creqs=sorted(set(x[0] for x in c)) if c else None
  flag='OK' if creqs and rdo in creqs else 'DIFF'
  out[flag]+=1
  if flag=='DIFF': print(p['id'],code,f,'matris',rdo,'kod',c and [(x[0],x[1]) for x in c], '|',k.get('Benämning'))
print(out)
