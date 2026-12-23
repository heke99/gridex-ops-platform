#!/usr/bin/env python3
"""Omkörbar omnumrering av våra migreringar. Kör i worktree-roten:
   python3 -I numrera.py [--torr] [--main origin/main] [--dag 20261231]
Vår migrering = finns i arbetsträdet men inte i main. 20261222HHMMSS -> <dag>HHMMSS (samma ordning, samma ändelse).
Redan körda i ops-dev (KORDA) och filer som redan ligger på <dag> rörs inte. Avbryter vid krock eller om main gått förbi <dag>.
Därefter uppdateras referenser (hela namnet alltid; bart nummer bara där det är entydigt) och manifestet."""
import re,sys,os,subprocess,json,hashlib
A=sys.argv[1:]; dry='--torr' in A
opt=lambda k,d:A[A.index(k)+1] if k in A else d
main=opt('--main','origin/main'); dag=opt('--dag','20261231'); TAK='20270101000000'
KORDA={'20261219360000','20261219400000','20261219809000'}
D='supabase/migrations/'; M='scripts/migration-history-manifest.additions.json'
R=re.compile(r'^(\d{14})_(.+)\.sql$')
git=lambda *a:subprocess.run(['git','-c','core.quotePath=false',*a],capture_output=True,text=True,check=True).stdout
imain={os.path.basename(p) for p in git('ls-tree','--name-only',main,D).split('\n')}
mainpre={m[1] for n in imain if (m:=R.match(n))}
senast=max(p for p in mainpre if p<TAK)
filer=sorted(n for n in os.listdir(D) if R.match(n))
vara=[n for n in filer if n not in imain]
fel=[]; karta={}
if senast[:8]>=dag: fel.append(f'main har {senast}: välj ett senare --dag (under {TAK})')
if dag+'999999'>=TAK: fel.append(f'--dag {dag} når Ediels reservation {TAK}')
for n in vara:
    p,rest=R.match(n).groups()
    if p in KORDA or p[:8]==dag: continue
    if p>=TAK: fel.append(f'{n} ligger i Ediels reservation'); continue
    karta[n]=f'{dag}{p[8:]}_{rest}.sql'
upptagna={n[:14] for n in filer if n not in karta}|mainpre
sett={}
for g,n in karta.items():
    if n[:14] in upptagna: fel.append(f'KROCK {g} -> {n}: numret är upptaget')
    if n[:14] in sett: fel.append(f'KROCK {g} och {sett[n[:14]]} -> {n[:14]}')
    sett[n[:14]]=g
if [karta.get(n,n) for n in vara if n[:14] not in KORDA]!=sorted(karta.get(n,n) for n in vara if n[:14] not in KORDA):
    print('OBS: ordningen mellan nya och redan omnumrerade filer ändras; kör omspelet.')
if fel: print('\n'.join(fel)); sys.exit(1)
print(f'{len(karta)} av {len(vara)} filer byter nummer; main:s högsta är {senast}')
for g,n in karta.items(): print(f'  {g} -> {n[:14]}') if dry else os.rename(D+g,D+n)
if dry: sys.exit(0)
# Även filer från en tidigare körning: nyss inslagna grenar pekar fortfarande på de gamla numren.
ref=dict(karta)
for n in os.listdir(D):
    if R.match(n) and n not in imain and n[:8]==dag:
        for gammal in ('20261222','20261224'):
            g=gammal+n[8:]
            if gammal!=dag and g not in ref and g not in imain: ref[g]=n
stam={g[:-4]:n[:-4] for g,n in ref.items()}
# Ett bart nummer är tvetydigt när main har en egen fil med samma nummer.
bar={g[:14]:n[:14] for g,n in ref.items() if g[:14] not in mainpre}
tve={g[:14] for g in ref if g[:14] in mainpre}
ROD=re.compile(r'^(lib/(ediel|time|inbound-mail)/|docs/(ediel|openapi)/|quality/audits/ediel-masterplan-v2/|\.github/|supabase/schema\.sql|node_modules/)')
P=re.compile(r'(?<!\d)(\d{14})(_[A-Za-z0-9_]+)?(?!\d)')
andrade=0
if ref:
    # Bara filer som skiljer sig från main: main:s egna filer kan inte peka på våra migreringar.
    traff=(git('diff','--name-only','--diff-filter=d',main)+git('ls-files','-o','--exclude-standard')).split('\n')
    for f in traff:
        if not f or ROD.match(f) or not os.path.isfile(f): continue
        b=open(f,'rb').read()
        if b'20261' not in b: continue
        try: s=b.decode()
        except UnicodeDecodeError: continue
        def byt(m):
            p,r=m[1],m[2] or ''
            hel=p+r
            if hel in stam: return stam[hel]
            if p in bar and (not r or not any(n.startswith(hel+'.') for n in imain)): return bar[p]+r
            if p in tve and (hel+'.sql') not in imain:
                kand=[v for k,v in stam.items() if r and k.startswith(hel)]
                if len(kand)==1: return kand[0][:14]+r
                rad=s.count('\n',0,m.start())+1
                print(f'TVETYDIGT {f}:{rad} {hel}: finns i både main och hos oss, läs och byt för hand')
            return m[0]
        t=P.sub(byt,s)
        if t!=s: open(f,'w',encoding='utf-8',newline='').write(t); andrade+=1
raw=open(M,encoding='utf-8').read(); d=json.loads(raw); fl=d['files']
for g in ref: fl.pop(g,None)
for n in sorted(x for x in os.listdir(D) if R.match(x) and x not in imain and x[:14] not in KORDA):
    h=hashlib.sha256(open(D+n,'rb').read()).hexdigest()
    if fl.get(n)!=h: fl[n]=h
for n in [n for n in fl if not os.path.exists(D+n)]: print('Manifestrad utan fil:',n)
open(M,'w',encoding='utf-8').write(json.dumps(d,indent=2,ensure_ascii=False)+('\n' if raw.endswith('\n') else ''))
print(f'{andrade} filer med referenser uppdaterade; manifestet uppdaterat. Kvarvarande mönster att läsa:')
print(subprocess.run(['git','grep','-nE',r"20261222([^0-9]|$)",'--','*.ts','*.mjs','*.cjs','*.sh'],capture_output=True,text=True).stdout[:3000])
