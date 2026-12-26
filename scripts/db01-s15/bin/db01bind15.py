#!/usr/bin/env python3
"""usage: db01bind.py <base revision holding the previous capture> <capture run id> "<what changed>"   (run from repo root, after the capture is adopted)
Adds the new schema.sql hash wherever the previous one is approved. Stops if a reviewed DB01 closure changed: that needs hand work."""
import sys; sys.dont_write_bytecode=True
import hashlib,importlib.util,json,os,pathlib,re,subprocess,sys,tempfile,textwrap
BASE,RUN,WHAT=sys.argv[1:4]
BASE=subprocess.check_output(['git','rev-parse',BASE],text=True).strip()
sha=lambda s:hashlib.sha256(s.encode()).hexdigest()
old=subprocess.check_output(['git','show',BASE+':supabase/schema.sql']).decode(); new=pathlib.Path('supabase/schema.sql').read_bytes().decode()
O,N=sha(old),sha(new); assert O!=N,'same schema'
WF=pathlib.Path('.github/workflows/ediel-db01-current-native.yml'); wf=WF.read_text(); assert O in wf and N not in wf,(O in wf,N in wf)
src=textwrap.dedent(wf.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0].replace("(root/'supabase/schema.sql').read_text()","(root/'supabase/schema.sql').read_bytes().decode('utf-8')")
def lists(t):
    t=re.sub(r"(\w+) === '"+O+"'",r"[@@].includes(\1)",t); t=re.sub(r"(?<![=!])=='"+O+"'"," in (@@)",t)
    t=re.sub(r"(?<=[,(\[ ])'"+O+r"'(?=[,)\]])","@@",t)
    return t.replace('@@',f"'{O}','{N}'")
def run(source,code):
    with tempfile.TemporaryDirectory() as d:
        (pathlib.Path(d)/'supabase').mkdir(); (pathlib.Path(d)/'supabase/schema.sql').write_text(source)
        r=pathlib.Path(d)/'receipt.json'; r.write_text(json.dumps({'checkout_sha':'x','root_source':{'blobs':{'supabase/schema.sql':{'sha256':sha(source)}}}}))
        os.environ['CURRENT_ROOT']=d; os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r); e={'__name__':'x'}; exec(code,e)
        catalog=e['blocks'](source); receipt={'checkout_sha':'x','root_source':{'blobs':{'supabase/schema.sql':{'sha256':sha(source)}}}}
        e.update(expected=catalog,source_functions=e['functions'](catalog),receipt=receipt,receipt_path=r,sql=lambda q:'[]')
        e['observe_current_write_api'](); o=receipt['current_write_api_observation']; names=set(o['planned_function_names'])
        acl={k:b for k,b in catalog.items() if k[1]=='ACL' and k[2].startswith('FUNCTION ') and k[0]+'.'+k[2][9:].split('(')[0] in names}
        return {'catalog':catalog,'defs':o['canonical_function_definitions'],'names':names,'acl':acl,'guard':e.get('guard_catalog_sha256'),'selected':e.get('selected')}
# The new hash is listed first; the pinned digests below still have to match the previous capture exactly.
a,b=run(old,src),run(new,lists(src)); stop=[]
for k in ('names','acl','defs','guard','selected'):
    if a[k]!=b[k]: stop.append(k+': '+(str([d['identity'] for d in b['defs'] if d not in a['defs']]) if k=='defs' else f"{a[k]} -> {b[k]}"[:300]))
spec=importlib.util.spec_from_file_location('rc','scripts/helpers/ediel-db01-reader-catalog.py'); rc=importlib.util.module_from_spec(spec); spec.loader.exec_module(rc)
ra,rb=rc.reader_scope_digest(old),rc.reader_scope_digest(new)
changed=[list(k) for k in sorted(set(a['catalog'])|set(b['catalog'])) if a['catalog'].get(k)!=b['catalog'].get(k)]
modified=[k for k in changed if tuple(k) in a['catalog'] and tuple(k) in b['catalog']]; removed=[k for k in changed if tuple(k) not in b['catalog']]
print('old',O[:8],'new',N[:8],'changed',len(changed),'modified',len(modified),'removed',len(removed),'reader',ra[:8],rb[:8])
RS=os.environ.get('DB01_READER','')  # '<nytt värde>|<granskad förklaring>' när läsarnas urval har ändrats med avsikt
if ra!=rb and RS.split('|')[0]!=rb: stop.append(f'reader scope: {ra} -> {rb}')
if stop: print('STOPP, kräver handarbete:'); print('\n'.join(stop)); sys.exit(3)
for p in (WF,pathlib.Path('scripts/ediel-db01-current-native.config.ts'),pathlib.Path('__tests__/ediel-db01-native-source-basis.test.ts')):
    t=p.read_text(); u=lists(t); left=len(re.findall(O+"'(?!,'"+N+")",u)); print(p.name,'nya',u.count(N),'kvar utan ny',left); assert left==0; p.write_text(u)
p=pathlib.Path('scripts/helpers/ediel-db01-reader-catalog.py'); t=p.read_text(); m=re.search(r"    '"+O+r"':\n        '([0-9a-f]{64})',\n",t); assert m and m[1]==ra
p.write_text(t[:m.end()]+f"    # Capture {RUN}: {WHAT}. {'Same reader scope.' if ra==rb else RS.split('|')[1]}\n    '{N}':\n        '{rb}',\n"+t[m.end():])
p=pathlib.Path('__tests__/ediel-db01-current-write-api-observation.test.ts'); t=p.read_text(); cur=max(int(x) for x in re.findall(r"^   's(\d+)Schema'",t,re.M)); n=cur+1; C=f'captured{RUN}Schema'
prev=re.search(r"^const (\w+) = '"+O+"'\n",t,re.M)[1]
def once(t,a,b,c=1): assert t.count(a)==c,(a[:90],t.count(a)); return t.replace(a,b)
t=once(t,f"const {prev} = '{O}'\n",f"const {prev} = '{O}'\n// Capture {RUN}: {WHAT}.\nconst {C} = '{N}'\n")
t=once(t,f"expect(schemaSha256).toBe({prev})",f"expect(schemaSha256).toBe({C})")
t=re.sub(r"(it\.each\(\[[^\]]*"+prev+r")\]\)\('qualifies capture",r"\1, "+C+"])('qualifies capture",t); assert f'{prev}, {C}])(' in t
t,k=re.subn(r"^(    schemaPins: \[.*?)\],$",r"\1, "+C+"],",t,count=1,flags=re.M); assert k==1
t=once(t," ):\n  if revision=='historical'",f"  '{BASE}',\n ):\n  if revision=='historical'")
t=once(t,f"s{cur}=results\n",f"s{cur}, s{n}=results\n"); d=int(re.search(r" del results\[-(\d+):\]",t)[1]); t=once(t,f" del results[-{d}:]",f" del results[-{d+1}:]")
i=re.search(r"^   's"+str(cur)+r"WriterProfileCheck':.*\n.*\n",t,re.M).end(); s,q=f's{n}',f's{cur}'
t=t[:i]+f"""   '{s}Schema':{s}['schema'],
   '{s}ChangedList':changed_objects({q},{s}),
   '{s}Modified':[key for key in changed_objects({q},{s}) if tuple(key) in {q}['catalog'] and tuple(key) in {s}['catalog']],
   '{s}Removed':[key for key in changed_objects({q},{s}) if tuple(key) not in {s}['catalog']],
   '{s}WriterUnchanged':{s}['names']=={q}['names'] and {s}['acl']=={q}['acl'] and {s}['definitions']=={q}['definitions'],
   '{s}WriterProfileCheck':{{'canonical':sha(json.dumps({s}['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile']({s}['schema'])['canonical_definitions_sha256'],
     'delta':{{k:v for k,v in namespace['current_write_api_schema_profile']({s}['schema']).items() if namespace['current_write_api_schema_profile']({q}['schema']).get(k)!=v}}}},
"""+t[i:]
def ts(rows): return '[' + ''.join('\n      ['+', '.join("'"+x.replace("'","\\'")+"'" for x in r)+'],' for r in rows) + ('\n    ' if rows else '') + ']'
if len(changed)>60:
    fx=f'__tests__/fixtures/db01-capture-{N[:8]}-changed-objects.json'; pathlib.Path(fx).write_text(json.dumps({'changed':changed,'modified':modified,'removed':removed},indent=1)+'\n')
    t=once(t,f"const {C} = '{N}'\n",f"const {C} = '{N}'\nconst changed{RUN} = JSON.parse(readFileSync('{fx}', 'utf8')) as {{ changed: string[][]; modified: string[][]; removed: string[][] }}\n")
    L=[f'changed{RUN}.{x}' for x in ('changed','modified','removed')]
else: L=[ts(changed),ts(modified),ts(removed)]
j=re.search(r"^    s"+str(cur)+r"WriterProfileCheck: .*?^    (?:\} )?\},\n|^    s"+str(cur)+r"WriterProfileCheck: \{.*\},\n",t,re.M|re.S).end()
t=t[:j]+f"""    // Capture {RUN}: {WHAT}.
    {s}Schema: {C},
    {s}ChangedList: {L[0]},
    {s}Modified: {L[1]},
    {s}Removed: {L[2]},
    {s}WriterUnchanged: true,
    {s}WriterProfileCheck: {{ canonical: true, delta: {{}} }},
"""+t[j:]
p.write_text(t); print('klart: steg',s)
