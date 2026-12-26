"""db01delta.py <base rev>: visar vad som ändras i DB01:s granskade urval (läser bara)"""
import sys; sys.dont_write_bytecode=True
import re,subprocess,hashlib,pathlib,json
B=sys.argv[1]; P='/tmp/claude-0/s/331777612719/scratchpad/bin/db01bind15.py'
s=open(P).read().split('# The new hash is listed first')[0]; sys.argv=[P,B,'0','x']; exec(s)
new_src=lists(src)
# släpp igenom de två låsta värdena men skriv ut de nya
pat=new_src.replace("    fail('current reader call-closure identity changed')","    print('READER_NEW',sha('\\n'.join(sorted(reader_names))),len(reader_names))")
pat=pat.replace("    fail('current delivered guard identities, definitions or ACLs differ from the reviewed scope')","    print('GUARD_NEW',sha(json.dumps(canonical_selection,sort_keys=True,separators=(',',':'))),len(names))")
pat=pat.replace("fail('current delivered guard call-closure identity changed')","print('CLOSURE',len(names),len(relation_keys))");cap={}
pat=pat.replace("    fail('current E66 target relation definitions or ACLs changed')","    print('E66DEP_NEW',dependency_catalog_fingerprint(expected))")
def r2(source,code,tag):
    code+="\nglobals()['_n']=(set(reader_names),set(names),{tuple(x['identity']):x['definition_sha256'] for x in canonical_selection})\n"
    import tempfile,os
    with tempfile.TemporaryDirectory() as d:
        (pathlib.Path(d)/'supabase').mkdir(); (pathlib.Path(d)/'supabase/schema.sql').write_text(source)
        r=pathlib.Path(d)/'receipt.json'; r.write_text(json.dumps({'checkout_sha':'x','root_source':{'blobs':{'supabase/schema.sql':{'sha256':sha(source)}}}}))
        os.environ['CURRENT_ROOT']=d; os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r); e={'__name__':'x'}; exec(code,e); return e['_n']
a=r2(old,src,'a'); b=r2(new,pat,'b')
print('reader +',b[0]-a[0],'-',a[0]-b[0],len(a[0]),len(b[0])); print('guard +',b[1]-a[1],'-',a[1]-b[1],len(a[1]),len(b[1]))
for k in sorted(set(a[2])|set(b[2])):
    if a[2].get(k)!=b[2].get(k): print('ändrad' if k in a[2] and k in b[2] else 'ny' if k in b[2] else 'borta',k)
x,y=run(old,src),run(new,pat)
for k in ('names','acl'): print(k,x[k]==y[k])
print('defs',[d['identity'] for d in y['defs'] if d not in x['defs']])
print('WNAMES',len(x['names']),len(y['names']),set(y['names'])^set(x['names']))
print('WACL+',{k for k in y['acl'] if x['acl'].get(k)!=y['acl'][k]})
dj=lambda v:sha(json.dumps(v,sort_keys=True,separators=(',',':')))
print('CANON',dj(x['defs']),dj(y['defs']),len(y['defs']))
ch=[d['identity'] for d in y['defs'] if d not in x['defs']]
print('CH',len(ch)); [print('  ',k,'GUARD' if tuple(k) in b[2] else 'EJ GUARD') for k in ch]
print('OBJEKT',len(b[2]))
rows=json.load(open('/tmp/claude-0/s/331777612719/scratchpad/db01art/current-write-api-before.json'))
F=rows['observed_functions']; print('KONTROLL',dj(F),len(F))
def body(sch,key):
    m=re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',sch['catalog'][tuple(key)],re.S); return sha(m[2])
R={(r['schema'],r['name']):r for r in F}

for k in ch:
    r=R.get((k[0],k[2].split('(')[0])); print(k[2][:40], r and r['body_sha256'][:10], tuple(k) in x['catalog'] and body(x,k)[:10], body(y,k)[:10])
print(y['catalog'][('gridex_received_sources','ACL','FUNCTION z02_readable_wire_v1(p_raw text)')])
