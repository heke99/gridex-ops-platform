import sys; sys.dont_write_bytecode=True
import re,json,hashlib,subprocess,textwrap,pathlib
PP='/tmp/claude-0/s/331777612719/scratchpad/'; sha=lambda x:hashlib.sha256(x.encode()).hexdigest(); F='FUNCTION'
PRE='e6f151b9d55b381fb6ffbdce09ee238441c97fa17e6d1518f99d42bca866f64a'; NORM=('public',F,'gridex_normalize_org_number(text)')
src=textwrap.dedent(pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text().split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0])
ns={}; exec('import re\n'+re.search(r'^def blocks\(.*?(?=^\S)',src,re.S|re.M)[0],ns)
body=lambda d:re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',d,re.S)
g=lambda r:subprocess.check_output(['git','show',r+':supabase/schema.sql'],text=True)
o,base=ns['blocks'](g('6ebb98524f')),ns['blocks'](open(PP+'base56.sql').read())
dj=lambda v:sha(json.dumps(v,sort_keys=True,separators=(',',':')))
norm=lambda t:re.sub(r'\bpublic\.','',t)
def split(a):
    out=[];d=0;c=''
    for ch in a:
        d+=(ch=='(')-(ch==')')
        if ch==',' and d==0: out.append(c.strip()); c=''
        else: c+=ch
    return out+([c.strip()] if c.strip() else [])
OWN={}
def row(cat,k,own=None):
    own=own or OWN.get(k,'postgres')
    t=cat[k]; m=re.match(r'CREATE FUNCTION [\w.]+\((.*?)\) RETURNS (.*?)\n    LANGUAGE (\w+)(.*?)\n    AS \$',t,re.S); args=split(m[1]); at=m[4]
    df=[a.split(' DEFAULT ',1)[1] for a in args if ' DEFAULT ' in a]; cfg=[]
    for s in re.findall(r"^    SET (.*)$",at,re.M):
        a,b=s.split(' TO ',1); cfg.append(a.strip('"')+'='+('""' if b.strip()=="''" else b.strip().replace("'",'')))
    q='{'+','.join(('"'+c.replace('"','\\"')+'"' if re.search(r'[ ,{}"\\]',c) else c) for c in cfg)+'}' if cfg else 'NULL'
    a=[a for a in cat if a[0]==k[0] and a[1]=='ACL' and a[2].startswith('FUNCTION '+k[2].split('(')[0]+'(')]; txt=cat[a[0]] if len(a)==1 else ''
    g=re.findall(r'GRANT ALL ON FUNCTION .* TO (\w+);',txt)
    # Utan REVOKE FROM PUBLIC står PUBLIC kvar först (standardrättigheten); prövat i PostgreSQL med samma historik.
    x='{'+('' if 'FROM PUBLIC' in txt else f'=X/{own},')+f'{own}=X/{own}'+''.join(f',{r}=X/{own}' for r in g)+'}' if txt else 'NULL'
    return {'kind':'f','name':k[2].split('(')[0],'owner':own,'schema':k[0],'strict':'STRICT' in at,'language':m[3],'parallel':'s' if 'PARALLEL SAFE' in at else 'u','acl_sha256':sha(x),
      'volatility':'i' if 'IMMUTABLE' in at else 's' if 'STABLE' in at else 'v','body_sha256':sha(body(t)[2]),'return_type':norm(m[2]),'config_sha256':sha(q),'default_count':len(df),
      'defaults_sha256':sha(', '.join(df)) if df else sha('NULL'),'security_definer':'SECURITY DEFINER' in at,'identity_arguments':', '.join(norm(a.split(' DEFAULT ',1)[0]) for a in args),
      'input_argument_types':norm(k[2].split('(',1)[1][:-1])}
want=json.load(open(PP+'db01art/current-write-api-before.json'))['observed_functions']; assert dj(want)==PRE and len(want)==275
key=lambda r:(r['schema'],r['name'],r['identity_arguments']); assert want==sorted(want,key=key)

def find(cat,r):
    ks=[k for k in cat if k[0]==r['schema'] and k[1]==F and k[2].split('(')[0]==r['name'] and norm(k[2].split('(',1)[1][:-1])==r['input_argument_types']]
    return ks[0] if ks else None
# Ägaren finns inte i dumpen; den tas ur den observerade raden.
for r in want:
    for c in (o,base):
        k=find(c,r)
        if k: OWN[k]=r['owner']
