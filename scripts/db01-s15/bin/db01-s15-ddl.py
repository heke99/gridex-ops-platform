import re,glob,os,sys
sys.path.insert(0,'.')
W=open('.github/workflows/ediel-db01-current-native.yml').read()
T=sys.argv[1:]
def stm(sql):
    tok=re.compile(r"--[^\n]*|/\*.*?\*/|'(?:[^']|'')*'|(\$(?:[A-Za-z_]\w*)?\$).*?\1|;",re.S); cur='';f=0
    for m in tok.finditer(sql):
        cur+=sql[f:m.start()]; f=m.end()
        if m[0].startswith(('--','/*')): continue
        cur+=m[0]
        if m[0]==';': yield cur.strip(); cur=''
for t in T:
    print('##',t)
    for p in sorted(glob.glob('supabase/migrations/2*.sql')):
        s=open(p).read()
        if t.split('.')[1] not in s: continue
        for x in stm(s):
            y=x.replace('public.','')
            if re.match(r'(CREATE (UNLOGGED )?TABLE|ALTER TABLE|CREATE (UNIQUE )?INDEX|CREATE TRIGGER|CREATE CONSTRAINT|GRANT|REVOKE|CREATE POLICY|DROP)',x,re.I) and re.search(r'(?<![\w.])'+re.escape(t.replace('public.',''))+r'\b',y): print('  ',os.path.basename(p)[:60],'I WF' if os.path.basename(p) in W else '-','|',re.sub(r'\s+',' ',x)[:130])
        for m in re.finditer(r"ALTER TABLE "+re.escape(t),s):
            if not any(m[0] in x[:200] for x in stm(s)): print('   DO',os.path.basename(p)[:60])
