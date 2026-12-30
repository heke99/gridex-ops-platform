#!/usr/bin/env python3
"""Läser bara. Bygger importgraf från Nextjs ingångar + skript/prov och listar filer och exporter utan användare.
Körs: python3 -I dodkod.py <repots rot>"""
import os,re,sys,json,collections
R=os.path.abspath(sys.argv[1]);SKIP={'node_modules','.git','.next','quality','docs','.agent-memory','.agents'}
filer=[]
for d,ds,fs in os.walk(R):
    ds[:]=[x for x in ds if x not in SKIP]
    filer+=[os.path.relpath(os.path.join(d,f),R) for f in fs if re.search(r'\.(tsx?|jsx?|mjs|cjs|mts)$',f) and not f.endswith('.d.ts')]
S=set(filer);txt={f:open(os.path.join(R,f),encoding='utf8',errors='replace').read() for f in filer}
def los(f,s):
    if s.startswith('@/'):b=s[2:]
    elif s.startswith('.'):b=os.path.normpath(os.path.join(os.path.dirname(f),s))
    else:return None
    for e in ['','.ts','.tsx','.js','.jsx','.mjs','.cjs','.mts','/index.ts','/index.tsx','/index.js']:
        if b+e in S:return b+e
    b2=re.sub(r'\.js$','',b)
    for e in ['.ts','.tsx']:
        if b2+e in S:return b2+e
IMP=re.compile(r'''(?:from|import|require|importActual(?:<[^(]*>)?|mock|importOriginal)\s*\(?\s*['"`]([^'"`]+)['"`]''')
g={f:{x for s in IMP.findall(t) if (x:=los(f,s))} for f,t in txt.items()}
prov=lambda f:bool(re.search(r'(^|/)(__tests__|__mocks__|tests?|e2e)/|\.(test|spec)\.|^scripts/|\.config\.',f))
inn=re.compile(r'^(src/)?app/.*/?(page|layout|route|loading|error|not-found|template|default|global-error|icon|opengraph-image|sitemap|robots|manifest|forbidden|unauthorized)\.(tsx?|jsx?)$|^(middleware|proxy|instrumentation|instrumentation-client|next\.config)\.')
def na(start):
    s=set(start);k=list(s)
    while k:
        for y in g[k.pop()]:
            if y not in s:s.add(y);k.append(y)
    return s
start=[f for f in filer if inn.search(f)];drift=na(start);allt=na(start+[f for f in filer if prov(f)])
data=''.join(open(os.path.join(d,f),errors='replace').read() for d,ds,fs in os.walk(os.path.join(R,'.github')) for f in fs)+open(R+'/package.json').read()+(open(R+'/vercel.json').read() if os.path.exists(R+'/vercel.json') else '')
kvar=[f for f in filer if not prov(f) and f not in drift]
text_ref=collections.defaultdict(list)
for f in kvar:
    n=re.sub(r'\.\w+$','',f)
    for h,t in txt.items():
        if h!=f and (n in t or f in t):text_ref[f].append(h)
ut={'filer':len(filer),'produktfiler':sum(not prov(f) for f in filer),'nas_fran_appen':len(drift),
 'ingen_alls':sorted(f for f in kvar if f not in allt and not text_ref[f] and f not in data),
 'bara_prov':sorted(f for f in kvar if f in allt or text_ref[f] or f in data)}
ORD=re.compile(r'[A-Za-z_$][\w$]*');ord_i={f:collections.Counter(ORD.findall(t)) for f,t in txt.items()}
tot=collections.Counter();totp=collections.Counter()
for f,c in ord_i.items():
    for w in c:tot[w]+=1; totp[w]+=(not prov(f))
EXP=re.compile(r'^export\s+(?:async\s+)?(?:function\*?|const|let|class|enum)\s+([\w$]+)',re.M)
oanv=[]; NX={'GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS','metadata','generateMetadata','dynamic','revalidate','runtime','maxDuration','fetchCache','viewport','config','generateStaticParams','register','onRequestError','preferredRegion','dynamicParams','alt','size','contentType','proxy','middleware'}
for f in sorted(drift):
    for n in EXP.findall(txt[f]):
        if n in NX:continue
        if tot[n]==1:oanv.append([f,n,'ingen annan fil','används i egen fil' if ord_i[f][n]>1 else 'inte heller i egen fil'])
        elif totp[n]==1:oanv.append([f,n,'bara prov','används i egen fil' if ord_i[f][n]>1 else 'inte heller i egen fil'])
ut['exporter']=oanv
json.dump(ut,open('dodkod.json','w'),ensure_ascii=False,indent=0)
print({k:(v if isinstance(v,int) else len(v)) for k,v in ut.items()});print(collections.Counter((a[2],a[3]) for a in oanv))
