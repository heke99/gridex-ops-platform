import re
SRC='<WT>/lib/ediel/rulebook/utiltsFieldMatrix.ts'
CODES=['E30','E31','E66','E72','E73','E74','S01','S02','S03','S04','S05','S06','S07']
def load():
  M={}  # (code,field)-> list of (req, semantic, line)
  for i,l in enumerate(open(SRC,encoding='utf-8'),1):
    m=re.search(r"fieldNo: '([^']+)', semanticKey: '([^']+)'.*?scope: '(\w+)', requirements: (all\('(\w)'\)|\{([^}]*)\})",l)
    if not m: continue
    f,sem,scope=m.group(1),m.group(2),m.group(3)
    if m.group(5): reqs={c:m.group(5) for c in CODES}
    else: reqs=dict(re.findall(r"(\w+): '(\w)'",m.group(6)))
    for c,r in reqs.items(): M.setdefault((c,f),[]).append((r,sem,scope,i))
  return M
if __name__=='__main__':
  M=load(); print(len(M)); print(M[('E66','520')])
