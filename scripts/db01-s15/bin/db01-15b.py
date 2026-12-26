import sys; sys.dont_write_bytecode=True
import re,json,hashlib,pathlib,subprocess,textwrap
B='15e1ac45c9c7970643eb6c6bd191446e42702ed8'; RUN='51534254639'
s=open('/tmp/claude-0/s/331777612719/scratchpad/bin/db01bind.py').read().split('# The new hash is listed first')[0]
sys.argv=['x',B,RUN,'the readable received Z02 (20261226300000)']; exec(s)
def once(t,a,b,c=1): assert t.count(a)==c,(a[:100],t.count(a)); return t.replace(a,b)
R='20d514114beb88896266ce8b8144b87a1a6a074bc77b04ede0d0f2907ed301e5'; G='f0d0d169dc70769309489be152d3dc1e71c5c356d2dfcedc504814a2aba978b3'
CANON='779602c09d1c583c0293530afbcca5fbbf165135056d095c845e0b94caf4acc4'
PRE='26a9882667da320ae1f4f6d4f7b1d11305a929a02ab55c92d66a75cc05d5db18'; OG='1ad4e5b1cfc991a46a4f961d8cddfaace1c2c466bed6d367d802bc44d8de7662'
RS='gridex_received_sources'; AG='gridex_ediel_ack_guide'
NEW=(RS,'FUNCTION','z02_readable_wire_v1(text)'); CORE=(RS,'FUNCTION','z02_core_wire_v1(text)')
GUARDS=[('gridex_ack_authority','FUNCTION','wire_v1(text)'),(AG,'FUNCTION','prodat_outcomes_v1(text, text)'),
 (AG,'FUNCTION','validate_before_registered_responses_v1(text, text, jsonb)'),(AG,'FUNCTION','validate_prodat_planned_v1(text, text, jsonb, jsonb)'),
 ('gridex_ediel_duplicate_responses','FUNCTION','require_wire_v1(text, text, jsonb)'),
 ('gridex_ediel_inbound_context','FUNCTION','derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'),
 (RS,'FUNCTION','validate_prodat_responses_v1(text, jsonb, jsonb)')]
WRITER=[k for k in GUARDS if 'derive_before' not in k[2]]+[CORE]
# --- projection: measured rows of DB01 run 51314022373, row by row
rows=json.load(open('/tmp/claude-0/s/331777612719/scratchpad/db01art/current-write-api-before.json'))['observed_functions']
dj=lambda v:sha(json.dumps(v,sort_keys=True,separators=(',',':')))
assert dj(rows)==PRE and len(rows)==258
e={'__name__':'x'}
base=run(old,src)['catalog']
import types
new_cat=None
blk=re.compile(r'\bAS (\$[\w]*\$)(.*?)\1;',re.S)
def cat(source):
    # samma blockläsare som workflowen
    ns={}; m=re.search(r'^def blocks\(.*?(?=^\S)',src,re.S|re.M); exec('import re\n'+m[0],ns); return ns['blocks'](source)
o,n=cat(old),cat(new); assert o==base
want=[]
for r in rows:
    r=dict(r); hit=[k for k in WRITER if (k[0],k[2].split('(')[0])==(r['schema'],r['name'])]
    if hit:
        k=hit[0]; assert o[k][:blk.search(o[k]).start(2)]==n[k][:blk.search(n[k]).start(2)]
        assert r['body_sha256']==sha(blk.search(o[k])[2]); r['body_sha256']=sha(blk.search(n[k])[2])
    want.append(r)
wire=next(r for r in rows if r['name']=='wire_v1' and r['schema']=='gridex_ack_authority')
h=lambda x:hashlib.sha256(x.encode()).hexdigest()
assert wire['identity_arguments']=='p_raw text' and wire['input_argument_types']=='text'
want.append({'kind':'f','name':'z02_readable_wire_v1','owner':'postgres','schema':RS,'strict':False,'language':'plpgsql','parallel':'u',
 'acl_sha256':h('{postgres=X/postgres}'),'volatility':'i','body_sha256':sha(blk.search(n[NEW])[2]),'return_type':'text','config_sha256':h('{search_path=pg_catalog}'),
 'default_count':0,'defaults_sha256':h('NULL'),'security_definer':False,'identity_arguments':'p_raw text','input_argument_types':'text'})
key=lambda r:(r['schema'],r['name'],r['identity_arguments']); assert rows==sorted(rows,key=key)
want.sort(key=key); assert len(want)==259 and set(want[0])==set(rows[0])
NP=dj(want); print('before_catalog',NP); print('ny kropp',sha(blk.search(n[NEW])[2]))
# --- workflow
t=lists(WF.read_text()); I=' '*10
t=once(t,"                      before_catalog_sha256='"+PRE+"')\n              return profile\n","                      before_catalog_sha256='"+PRE+f"""')
              # {N[:8]} (20261226300000, capture run {RUN}) lets the readers of a received Z02 skip blanks last in three
              # segments. One function joins the closure, gridex_received_sources.z02_readable_wire_v1(text): 260 names.
              # Seven writer bodies change by wrapping their source text in it, six of them also guard bodies:
              # gridex_ack_authority.wire_v1, gridex_ediel_ack_guide.prodat_outcomes_v1,
              # validate_before_registered_responses_v1 and validate_prodat_planned_v1,
              # gridex_ediel_duplicate_responses.require_wire_v1, gridex_received_sources.validate_prodat_responses_v1
              # and, outside the guards, z02_core_wire_v1. The guard donor phase installs them before this preimage is
              # read. The preimage is the 258 actual rows of DB01 run 51314022373 (artifact 17655003176, digest
              # 26a98826) with those seven body digests replaced and the row of the new function added from its
              # definition; the replay must reproduce it exactly before the writer can be installed.
              if schema=='{N}':
                  profile.update(function_count=260,
                      canonical_definitions_sha256='{CANON}',
                      before_catalog_sha256='{NP}')
              return profile
""")
a=re.search(r"^          price_series_inspection_schema=sha\(schema_source\) in ",t,re.M).start()
t=t[:a]+f"""          # {N[:8]} (20261226300000) adds z02_readable_wire_v1 to the reader and guard closures: its own profile.
          z02_readable_schema=sha(schema_source)=='{N}'
"""+t[a:]
t=once(t,"!=('90906223fe1a8792b2a5c7d40e6dbbd94d4b7c8af4630347884e1c0042f1b474' if s1_identity_schema else",f"!=('{R}' if z02_readable_schema else\n              '90906223fe1a8792b2a5c7d40e6dbbd94d4b7c8af4630347884e1c0042f1b474' if s1_identity_schema else")
i=t.index("              # ACK profile validity changes one selector body among the same 881 identities.\n")
t=t[:i]+f"""              # {N[:8]} adds one function and its ACL (883 identities) and changes seven guard bodies, each only by reading
              # the source through z02_readable_wire_v1: gridex_ack_authority.wire_v1, prodat_outcomes_v1,
              # validate_before_registered_responses_v1, validate_prodat_planned_v1, duplicate_responses.require_wire_v1,
              # inbound_context.derive_before_received_err_response_v1 and validate_prodat_responses_v1.
              '{G}' if z02_readable_schema else
"""+t[i:]
def drop(t,start,count=1):
    """the new schema has its own value, so it leaves the list that carries the previous one"""
    assert t.count(start)==count,(start[:80],t.count(start)); i=t.index(start)+len(start); j=t.index(')',i); assert t[i:j].count(f",'{N}'")==1
    return t[:i]+t[i:j].replace(f",'{N}'",'')+t[j:]
t=drop(t,f"'{OG}' if sha(schema_source) in (")
t=once(t,"              keys=[\n                  ('gridex_ediel_ack_guide','FUNCTION','message_reference_profile_violation_v1(text)'),","              writer_only=set()\n              keys=[\n                  ('gridex_ediel_ack_guide','FUNCTION','message_reference_profile_violation_v1(text)'),")
K=''.join(f"                    {k!r},\n" for k in [NEW]+GUARDS+[CORE])
t=once(t,"""              replacements=[]
              for key in keys:
                  if key not in function_keys or not""",f"""              if z02_readable_schema:
                  # 20261226300000: the new reader first, then the bodies that call it. z02_core_wire_v1 belongs to the
                  # writer closure only; its body is pinned by the canonical writer definitions and the preimage.
                  writer_only.add({CORE!r})
                  keys += [
{K}                  ]
              replacements=[]
              for key in keys:
                  if key not in function_keys and key not in writer_only or not""")
t=once(t,"""                  replacements.append(expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1))
              return replacements
""",f"""                  replacements.append(expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1))
              if z02_readable_schema:
                  # The function is new in this replay, so its reviewed ACL is installed with it.
                  replacements.append(expected[({RS!r},'ACL','FUNCTION z02_readable_wire_v1(p_raw text)')])
              return replacements
""")
t=once(t,"          guard_functions,guard_relations,guard_objects=(389,22,881)",f"          z02_readable_schema=receipt['root_source']['blobs']['supabase/schema.sql']['sha256']=='{N}'\n          guard_functions,guard_relations,guard_objects=(390,22,883) if z02_readable_schema else (389,22,881)")
t=once(t,"guard_readers=239 if","guard_readers=240 if z02_readable_schema else 239 if")
S="receipt['root_source']['blobs']['supabase/schema.sql']['sha256'] in ("
t=once(t,f"writer.get('before_catalog_sha256')!=('{PRE}' if {S}",f"writer.get('before_catalog_sha256')!=('{NP}' if z02_readable_schema else '{PRE}' if {S}")
t=drop(t,f"if z02_readable_schema else '{PRE}' if {S}")
t=once(t,f"writer.get('function_count')!=(259 if {S}",f"writer.get('function_count')!=(260 if z02_readable_schema else 259 if {S}")
t=drop(t,f"(260 if z02_readable_schema else 259 if {S}")
WF.write_text(t)
# --- config
p=pathlib.Path('scripts/ediel-db01-current-native.config.ts'); t=lists(p.read_text())
t=once(t,"const expectedGuardCounts = isS1IdentityCapture\n",f"""// {N[:8]} (20261226300000) adds z02_readable_wire_v1 with its ACL to the reader and guard closures.
const isZ02ReadableCapture = ['{N}'].includes(currentSchemaSha)
const expectedGuardCounts = isZ02ReadableCapture
  ? {{functions: 390, relations: 22, objects: 883, readers: 240}}
  : isS1IdentityCapture
""")
p.write_text(t)
# --- reader catalog
p=pathlib.Path('scripts/helpers/ediel-db01-reader-catalog.py'); t=p.read_text(); m=re.search(r"    '"+O+r"':\n        '([0-9a-f]{64})',\n",t)
import importlib.util
sp=importlib.util.spec_from_file_location('rc',p); rc=importlib.util.module_from_spec(sp); sp.loader.exec_module(rc); rb=rc.reader_scope_digest(new)
same='Same reader scope' if rb==m[1] else 'Computed from this capture: z02_readable_wire_v1 joins the reader scope and its callers change'
p.write_text(t[:m.end()]+f"    # Capture {RUN}: the readable received Z02 (20261226300000). {same}.\n    '{N}':\n        '{rb}',\n"+t[m.end():]); print('reader',same)
json.dump({'N':N,'O':O,'NP':NP,'G':G,'R':R,'CANON':CANON,'OG':OG,'GUARDS':GUARDS,'WRITER':WRITER,'NEW':NEW,'CORE':CORE,
 'bodies':{k[0]+'.'+k[2]:sha(blk.search(n[k])[2]) for k in GUARDS+[CORE,NEW]}},open('/tmp/claude-0/s/331777612719/scratchpad/db01-15b.json','w'))
