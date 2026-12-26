"""Filer som db01-filerna låser vid exakt innehåll och som ändrats sedan basen. pins(bas) -> {gammal hash: ny hash}"""
import subprocess,hashlib,re,pathlib
FILES=['.github/workflows/ediel-db01-current-native.yml','__tests__/ediel-db01-current-write-api-observation.test.ts','__tests__/ediel-db01-native-source-basis.test.ts','scripts/ediel-db01-current-native.config.ts','scripts/helpers/ediel-db01-reader-catalog.py']
g=lambda *a:subprocess.run(['git',*a],capture_output=True,check=True).stdout
def pins(bas):
    txt=''.join(pathlib.Path(f).read_text() for f in FILES); r={}
    for f in g('diff','--name-only','--diff-filter=M',bas,'HEAD').decode().split('\n'):
        if not f or f=='supabase/schema.sql' or f in FILES: continue
        a,b=g('show',bas+':'+f),g('show','HEAD:'+f)
        for x,y in ((g('rev-parse',bas+':'+f).decode().strip(),g('rev-parse','HEAD:'+f).decode().strip()),(hashlib.sha256(a).hexdigest(),hashlib.sha256(b).hexdigest())):
            if x in txt: r[x]=(y,f)
    return r
if __name__=='__main__':
    import sys
    for x,(y,f) in pins(sys.argv[1]).items(): print(x[:12],'->',y[:12],f)
