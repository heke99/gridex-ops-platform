import gzip,json,collections,re
WT='<WT>/'
src=open(WT+'lib/ediel/prodat/prodat26AFieldMatrix.ts').read()
codes=['Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09','Z10','Z13','Z14','Z15','Z18']
M={}
for m in re.finditer(r"fieldNumber:'([^']+)'.*?requirements:\[([^\]]+)\]",src):
  req=re.findall(r"'(.)'",m.group(2)); M[m.group(1)]=dict(zip(codes,req))
P=[json.loads(l) for l in gzip.open('<JMF>/omrade_D.jsonl.gz','rt',encoding='utf-8')]
big={'Fält för Z13 och Z14','Fält för Z15 och Z18','Fält vid energidelning'}
def kv(p,*names):
  for n in names:
    if n in p['kolumner']: return p['kolumner'][n]
  return ''
def fieldkey(p):
  f=p['falt']
  if f=='X':
    path=kv(p,'Fysisk väg','Fysisk fältväg')
    return 'END_USER_GROUP' if 'UD' in path else 'INSTALLATION_GROUP' if 'IT' in path else 'X?'+path
  return f
