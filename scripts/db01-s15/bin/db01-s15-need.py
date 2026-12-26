import re,subprocess,json,textwrap,hashlib,sys
P='/tmp/claude-0/s/331777612719/scratchpad/'
sha=lambda x:hashlib.sha256(x.encode()).hexdigest()
src=textwrap.dedent(open('.github/workflows/ediel-db01-current-native.yml').read().split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0])
ns={}; exec('import re\n'+re.search(r'^def blocks\(.*?(?=^\S)',src,re.S|re.M)[0],ns); B=ns['blocks']
g=lambda r:subprocess.check_output(['git','show',r+':supabase/schema.sql'],text=True)
o,n=B(g('622c87bec')),B(open('supabase/schema.sql').read()); base=B(open(P+'base56.sql').read())
rep={tuple(x['identity']):x['sha256'] for x in json.load(open(P+'sim14/art/current-write-api-catalog-before.json'))['objects']}
schemas={k[0] for k in rep}
D=subprocess.check_output(['python3','-I',P+'bin/db01delta14.py','622c87bec'],text=True)
G=[eval(l.split(' ',1)[1]) for l in D.split('\n') if l.startswith(('ny (','ändrad ('))]; W=[eval(re.match(r'\s+(\(.*\)) (EJ GUARD|GUARD)$',l)[1]) for l in D.split('\n') if re.match(r'\s+\(.*GUARD$',l)]
inst=sorted({k for k in G+W if k[1]=='FUNCTION'}); print('installeras',len(inst))
tabs={k[0]+'.'+k[2]:k for k in n if k[1]=='TABLE'}; fns={}
for k in n:
    if k[1]=='FUNCTION': fns.setdefault(k[0]+'.'+k[2].split('(')[0],[]).append(k)
T,Fn={},{}
for k in inst:
    for m in set(re.findall(r'\b(?:public|gridex_\w+)\.\w+',n[k])):
        if m in tabs: T.setdefault(m,set()).add(k[2].split('(')[0])
        for f in fns.get(m,[]):
            if f not in inst: Fn.setdefault(f,set()).add(k[2].split('(')[0])
def st(k):
    if k in rep: return 'lika' if rep[k]==sha(n[k]) else 'ANNAN'
    if k[0] in schemas: return 'SAKNAS'
    return 'ej observerat schema; BASE '+('lika' if base.get(k)==n[k] else 'annan' if k in base else 'SAKNAS')
for t,u in sorted(T.items()):
    s=st(tabs[t]); 
    if s!='lika':
        print('TABELL',t,s,sorted(u))
        a=base.get(tabs[t]) or ''; cols=lambda x:set(re.findall(r'^    (\w+) ',x,re.M))-{'CONSTRAINT'}
        miss=cols(n[tabs[t]])-cols(a); print('     kolumner utöver BASE som nämns:',{c for c in miss if any(re.search(r'\b'+c+r'\b',n[k]) for k in inst)})
for f,u in sorted(Fn.items()):
    s=st(f)
    if s!='lika': print('FUNKTION',f,s,sorted(u))
for k in G:
    if k[1]!='FUNCTION' : print('objekt',k,st(k))
for k in inst: print('mål',k[0],k[2],'| i replay:',st(k))
