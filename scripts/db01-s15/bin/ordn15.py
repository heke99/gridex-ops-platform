exec(open('/tmp/claude-0/s/331777612719/scratchpad/bin/kol15.py').read())
import json,hashlib
w=subprocess.check_output(['git','show','622c87bec:.github/workflows/ediel-db01-current-native.yml'],text=True)
seg=w.split('def current_guard_replacements():',1)[1].split('def apply_current_guard_donors',1)[0]
early=[eval(m) for m in re.findall(r"\('[\w]+', ?'FUNCTION', ?'[^']+'\)",seg)]; early=list(dict.fromkeys(early))
rep={tuple(x['identity']):x['sha256'] for x in json.load(open(P+'sim14/art/current-write-api-catalog-before.json'))['objects']}
sha=lambda x:hashlib.sha256(x.encode()).hexdigest()
schemas={k[0] for k in rep}
same=[k for k in inst if (rep.get(k)==sha(n[k])) or (k[0] not in schemas and base.get(k)==n[k])]
mine=[k for k in inst if k not in same and k not in early]
again=[k for k in inst if k in early]
fn=lambda k:k[0]+'.'+k[2].split('(')[0]
sql=lambda k:'LANGUAGE sql' in n[k]
calls=lambda k:set(re.findall(r'\b(?:public|gridex_\w+)\.\w+(?=\s*\()',n[k].split('AS $',1)[1]))
byname={}
for k in early+mine: byname.setdefault(fn(k),[]).append(k)
def deps(k): return [d for c in sorted(calls(k)) for d in byname.get(c,[]) if d!=k]
pre=[]
def need(k):
    for d in deps(k):
        if d in mine and d not in pre:
            if sql(d): need(d)
            if d not in pre: pre.append(d)
for k in early:
    if sql(k): need(k)
rest=[];seen=set(pre)
def visit(k,st=()):
    if k in seen or k in st or k not in mine: return
    for d in deps(k): visit(d,st+(k,))
    if k not in seen: seen.add(k); rest.append(k)
for k in mine: visit(k)
if __name__=='__main__':
    print('same',len(same),[k[2] for k in same]); print('igen',len(again),[k[2].split('(')[0] for k in again])
    print('PRE',len(pre)); [print(' ',k,'sql' if sql(k) else '') for k in pre]
    print('REST',len(rest)); [print(' ',k,'sql' if sql(k) else '', 'NY' if k not in o else 'ändrad' if o[k]!=n[k] else 'ny i omf', 'BASE' if k in base else '') for k in rest]
    order=pre+early+rest; pos={k:i for i,k in enumerate(order)}
    for k in order:
        if sql(k):
            for d in deps(k):
                if pos[d]>pos[k] and d not in base: print('ORDNING',k[2],'->',d[2])
# Funktioner som redan står i listan men nu anropar en senare i listan. SQL-funktioner prövas när de skapas, så den anropade måste flyttas före.
_order=pre+early+rest; _pos={k:i for i,k in enumerate(_order)}
flytt=[(d,k) for k in again if sql(k) and k in o for d in deps(k) if _pos[d]>_pos[k] and d not in base and d[2].split('(')[0] not in o[k].split('AS $',1)[1]]
