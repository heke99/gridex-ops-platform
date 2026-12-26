import sys; sys.dont_write_bytecode=True
import re,json,pathlib
d=json.load(open('/tmp/claude-0/s/331777612719/scratchpad/db01-15b.json')); N,O=d['N'],d['O']; RUN='51534254639'
S=open('/tmp/claude-0/s/331777612719/scratchpad/bin/db01bind.py').read()
exec('import re\n'+re.search(r'^def lists.*?(?=^def run)',S,re.S|re.M)[0])
def once(t,a,b,c=1): assert t.count(a)==c,(a[:100],t.count(a)); return t.replace(a,b)
p=pathlib.Path('__tests__/ediel-db01-native-source-basis.test.ts'); t=lists(p.read_text())
print('kvar',len(re.findall(O+"'(?!,'"+N+")",t)))
t=once(t,"const fixtureGuardCounts = s1IdentityProfile\n",f"""// {N[:8]} (20261226300000): z02_readable_wire_v1 and its ACL join the 881 guard identities; seven guard bodies read the
// received source through it.
const z02ReadableSchemas = ['{N}']
const z02ReadableCatalog = '{d['G']}'
const z02ReadableProfile = z02ReadableSchemas.includes(currentFixtureSchemaSha)
const fixtureGuardCounts = z02ReadableProfile
  ? {{functions: 390, relations: 22, objects: 883, readers: 240}}
  : s1IdentityProfile
""")
t=once(t,"guard_profile=sys.argv[1] in ('1','2','3','4')\nbgm_profile=sys.argv[1] in ('2','3','4')\ns1_profile=sys.argv[1]=='4'\n",
 "guard_profile=sys.argv[1] in ('1','2','3','4','5')\nbgm_profile=sys.argv[1] in ('2','3','4','5')\ns1_profile=sys.argv[1] in ('4','5')\nz02_profile=sys.argv[1]=='5'\nassert e['z02_readable_schema'] is z02_profile\n")
t=once(t,"assert e['price_series_inspection_schema'] is (sys.argv[1] in ('3','4'))","assert e['price_series_inspection_schema'] is (sys.argv[1] in ('3','4','5'))")
t=once(t,"functions,relations,objects,readers=(389,22,881,239) if s1_profile","functions,relations,objects,readers=(390,22,883,240) if z02_profile else (389,22,881,239) if s1_profile")
i=t.index("  const expectedDigest = profile === 'current' && ["); 
t=t[:i]+"  const isZ02ReadableProfile = profile === 'current' && z02ReadableProfile\n"+t[i:].replace("  const expectedDigest = profile","  const expectedDigest = isZ02ReadableProfile ? z02ReadableCatalog\n    : profile",1)
t=once(t,"['-c', python, isS1IdentityProfile ? '4'","['-c', python, isZ02ReadableProfile ? '5' : isS1IdentityProfile ? '4'")
# ACK selector proof
i=t.index("it('pins the ACK selector and exact Z04 UTC setting by schema"); j=t.index("\nit('",i+10); u=t[i:j]
G=[tuple(k) for k in d['GUARDS']]; NEW=tuple(d['NEW']); CORE=tuple(d['CORE']); ACL=(NEW[0],'ACL','FUNCTION z02_readable_wire_v1(p_raw text)')
body=' '.join(f'{k!r},\n ' for k in G)
u=once(u,"assert old['selected']==new['selected'] and len(new['selected'])==881\nassert old['reader_names']==new['reader_names'] and old['relation_keys']==new['relation_keys']\n",
f"""with_readable=new['sha'](new['schema_source']) in ('{N}',)
readable={NEW!r}
readable_acl={ACL!r}
readable_name='gridex_received_sources.z02_readable_wire_v1'
core={CORE!r}
readers=[{body}]
assert new['selected']==(old['selected']|{{readable,readable_acl}} if with_readable else old['selected']) and len(new['selected'])==(883 if with_readable else 881)
assert new['reader_names']==(old['reader_names']|{{readable_name}} if with_readable else old['reader_names']) and old['relation_keys']==new['relation_keys']
""")
u=once(u,"assert new['guard_catalog_sha256']==('1ad4e5b1",f"assert new['guard_catalog_sha256']==('{d['G']}' if with_readable else '1ad4e5b1")
u=once(u,"else {selector}),changed\n","else {selector})|(set(readers) if with_readable else set()),changed\n")
u=once(u,"for state in (old,new):\n",f"""if with_readable:
 # Each reader keeps its text and wraps exactly one source argument in the new function.
 wraps=dict(zip(readers,['p_raw','source_raw','p_source_raw','p_source_raw','source_raw','m.raw_payload','raw']))
 for key in readers:
  before_text,after_text=old['expected'][key],new['expected'][key]
  calls=[f+'('+wraps[key]+')' for f in ('gridex_utilts_binding.wire_tokens_v1','gridex_received_sources.closure_wire_tokens_v2')]
  hits=[c for c in calls if after_text==before_text.replace(c,c.replace('('+wraps[key]+')','('+readable_name+'('+wraps[key]+'))'),1) and before_text.count(c)==1]
  assert len(hits)==1,key
 assert new['expected'][readable_acl]=='REVOKE ALL ON FUNCTION gridex_received_sources.z02_readable_wire_v1(p_raw text) FROM PUBLIC;'
for state in (old,new):
""")
u=once(u," if state is new and with_selection:keys.append(selection)\n assert replacements==[state['expected'][k].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1) for k in keys]\n",
""" if state is new and with_selection:keys.append(selection)
 if state is new and with_readable:keys+=[readable,*readers,core]
 assert replacements==[state['expected'][k].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1) for k in keys]+([state['expected'][readable_acl]] if state is new and with_readable else [])
""")
u=once(u,"new['function_keys'].remove(selector)\n","""if with_readable:
 for key in [readable,*readers]:
  new['function_keys'].remove(key)
  try:new['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified Z02 reader admitted',key))
  new['function_keys'].add(key)
new['function_keys'].remove(selector)
""")
p.write_text(t[:i]+u+t[j:])
# observation: reuse the generator, then replace the parts that differ
s=S.split("p=pathlib.Path('__tests__/ediel-db01-current-write-api-observation.test.ts')",1)[1]
s="p=pathlib.Path('__tests__/ediel-db01-current-write-api-observation.test.ts')"+s
import subprocess,hashlib,textwrap
WHAT='the readable received Z02 (20261226300000)'; BASE='15e1ac45c9c7970643eb6c6bd191446e42702ed8'
src=textwrap.dedent(subprocess.check_output(['git','show','HEAD:.github/workflows/ediel-db01-current-native.yml'],text=True).split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0])
ns={}; exec('import re\n'+re.search(r'^def blocks\(.*?(?=^\S)',src,re.S|re.M)[0],ns)
a=ns['blocks'](subprocess.check_output(['git','show',BASE+':supabase/schema.sql'],text=True)); b=ns['blocks'](pathlib.Path('supabase/schema.sql').read_text())
changed=[list(k) for k in sorted(set(a)|set(b)) if a.get(k)!=b.get(k)]; modified=[k for k in changed if tuple(k) in a and tuple(k) in b]; removed=[k for k in changed if tuple(k) not in b]
print('changed',len(changed),len(modified),len(removed)); exec(s)
t=p.read_text(); q=cur
t=once(t,f"   's{n}WriterUnchanged':s{n}['names']==s{q}['names'] and s{n}['acl']==s{q}['acl'] and s{n}['definitions']==s{q}['definitions'],\n",
f"""   's{n}WriterNamesAdded':[sorted(set(s{n}['names'])-set(s{q}['names'])),sorted(set(s{q}['names'])-set(s{n}['names'])),len(s{n}['names'])],
   's{n}WriterAclChanged':[list(k) for k in sorted(set(s{n}['acl'])|set(s{q}['acl'])) if s{n}['acl'].get(k)!=s{q}['acl'].get(k)],
   's{n}WriterDefinitionsChanged':[list(d['identity']) for d in s{n}['definitions'] if d not in s{q}['definitions']],
""")
W=sorted([tuple(k) for k in d['WRITER']]+[NEW],key=lambda k:(k[0]+'.'+k[2].split('(')[0]))
t=once(t,f"    s{n}WriterUnchanged: true,\n    s{n}WriterProfileCheck: {{ canonical: true, delta: {{}} }},\n",
f"""    s{n}WriterNamesAdded: [['gridex_received_sources.z02_readable_wire_v1'], [], 260],
    s{n}WriterAclChanged: [{list(ACL)!r}],
    s{n}WriterDefinitionsChanged: {ts([list(k) for k in W])},
    // The preimage is projected row by row from DB01 run 51314022373, see the workflow profile.
    s{n}WriterProfileCheck: {{ canonical: true, delta: {{ function_count: 260,
      canonical_definitions_sha256: '{d['CANON']}',
      before_catalog_sha256: '{d['NP']}',
    }} }},
""")
p.write_text(t)
