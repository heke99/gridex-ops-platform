"""Static checks, not a reconstruction of a new export. Read only pinned local bytes."""
from pathlib import Path
import os,subprocess,re,sys,hashlib,difflib
assert __debug__ and sys.flags.isolated and sys.flags.dont_write_bytecode
D=Path.cwd()
assert D.name=='constraint1099' and D.stat().st_mode & 0o077==0
J=D.parent
def hashed(f,h):
 x=f.read_bytes()
 assert hashlib.sha256(x).hexdigest()==h,f
 return x
P='86a16740c497d6668da09c7fcec2a9cdbf717d86f82d0ad59507d0b525eb724a'
exec(compile(hashed(D/'predicates.py',P),'predicates.py','exec'))
hashed(J/'pre1091.md','6e0d4ddeb6c52d5b9f5787c128ebc438b411fd7366b80f42eab4419b51c1f8dc')
hashed(J/'db1061/db01.py','fd3b4933eb22a01ffae8995bad276b2b5627fcb9b37fd2e07afb45fbfd8664f2')
h=hashed(J/'capture1101/verify.py','1bde6686efa736fd71474987ca4e7abfa0eb079144f7fa7f3f960d27b3259d55').decode()
mig='supabase/migrations/20270120679270_registry_recipient_registration.sql'
src=subprocess.check_output(['git','--no-lazy-fetch','-C',str(J/'save1048'),'show',TREE+':'+mig],
    env={'PATH':'/usr/bin:/bin','GIT_OPTIONAL_LOCKS':'0','GIT_NO_LAZY_FETCH':'1','GIT_ALLOW_PROTOCOL':'','GIT_TERMINAL_PROMPT':'0'})
assert sha256(src).hexdigest()==SOURCE
lines=src.decode().splitlines()
# Derive checks from 79270, never from 79269 or trigger-function IF clauses.
decl=' '.join(s.strip() for s in lines[8:20]).split(', ')
assert len(decl)==18
col=[]
source_checks={}
for row in decl:
 definition, sep, expr = row.partition('CHECK(')
 if definition:
  name=definition.split()[0]
  column=definition.strip().replace(' PRIMARY KEY','').replace(' UNIQUE','').replace('timestamptz','timestamp with time zone')
  if 'DEFAULT' in column:
   column=column.replace(' NOT NULL','')+' NOT NULL'
  col.append(column)
 if not sep: continue
 assert expr.endswith(')'); expr=expr[:-1]
 field=definition.split()[0] if definition else ''
 key=field+'_check' if field else 'check'
 assert key not in source_checks
 if ' ~ ' in expr:
  assert expr.startswith(field+' ~ ')
  e='('+expr+'::text)'
 elif field in ('leaves','lists'):
  match=re.fullmatch(r"jsonb_typeof\((\w+)\)='array' AND jsonb_array_length\((\w+)\) BETWEEN (\d+) AND (\d+)",expr)
  assert match and match[1]==match[2]==field
  e=f"((jsonb_typeof({field}) = 'array'::text) AND ((jsonb_array_length({field}) >= {match[3]}) AND (jsonb_array_length({field}) <= {match[4]})))"
 else:
  assert not field and expr=="isfinite(checked_at) AND checked_at<=recorded_at AND checked_at>recorded_at-interval '60 seconds'"
  e="(isfinite(checked_at) AND (checked_at <= recorded_at) AND (checked_at > (recorded_at - '00:01:00'::interval)))"
 source_checks[key]=e
assert tuple(col)==COLS and source_checks==CHECKS and len(CHECKS)==8
assert lines[72]=='CREATE TRIGGER '+TRIGGER+' BEFORE INSERT ON public.ediel_certificates'
assert lines[73]==' FOR EACH ROW WHEN (' and lines[79]==' )' and lines[80]==' EXECUTE FUNCTION '+TRUST+'.'+FUNCTION+';'
atoms=' '.join(s.strip() for s in lines[74:79]).split(' AND ')
out=[]
for atom in atoms:
 atom=atom.replace('NEW.','new.').replace("='"," = '")
 if atom.endswith("'"):atom+='::text'
 out.append('('+atom+')')
assert len(out)==13 and tuple(out)==WHEN
print('79270 original source, 17 columns, 8 CHECK clauses and all 13 WHEN terms matched.')
# Use old bytes for PG17 rendering examples only. They are never a candidate.
old=hashed(J/'capture839/verified-schema.sql',PRIOR)
s=old.decode()
assert TABLE not in s and TRIGGER not in s
assert '    CONSTRAINT authority_versions_anchors_check CHECK ('+CHECKS['leaves_check'].replace('leaves','anchors')+'),' in s
assert CHECKS['receiver_ediel_id_check'] in block(s,'TABLE','platform_recipient_proposals')
assert CHECKS['source_sha256_check'] in s
assert '(recorded_at + \'00:05:00\'::interval)' in s
assert block(s,'ROW SECURITY','ca_root_decisions')==ENABLE.replace(TABLE,'ca_root_decisions')
assert block(s,'TABLE','ca_root_decisions').endswith(FORCE.replace(TABLE,'ca_root_decisions'))
assert block(s,'TRIGGER','ca_root_decisions ca_root_immutable')==IMMUTABLE.replace(TABLE,'ca_root_decisions').replace('immutable_registration','ca_root_immutable')
assert block(s,'ACL','FUNCTION certificate_fingerprint_v1(x public.ediel_certificates)').startswith('REVOKE ALL ON FUNCTION '+TRUST+'.')
guard=block(s,'TRIGGER','ediel_messages cancel_prodat_outbox','public')
assert WHEN[6].replace('new.', 'old.') in guard and " AND (new.status = 'cancelled'::text))) EXECUTE FUNCTION " in guard
oldcert=block(s,'TABLE','ediel_certificates','public')
for atom in WHEN:
 field=re.search(r'new\.([a-z0-9_]+)',atom)[1]
 typ='uuid' if 'IS NULL' in atom else 'boolean' if 'NOT ' in atom else 'text'
 assert re.search(r'^    '+field+' '+typ+r'[, ]',oldcert,re.M)
print('Prior 79269 PG17 anchors match. No new objects accepted from prior schema.')
count=0
def stop(f,*args):
 global count
 try:f(*args)
 except ValueError as exc:
  assert str(exc).startswith('STOP 79270 ')
  count+=1
 else:raise AssertionError('missing rejection')
stop(check_authenticated,old,TREE,PRIOR)
stop(check_authenticated,old,'12cde8061cf15458751979e0ebda303064cc2211',PRIOR)
# Test the independent comparison without constructing an export or computing its hash.
spec=['CONSTRAINT '+TABLE+'_'+k+' CHECK ('+v+')' for k,v in source_checks.items()]
check_lines(spec);check_guard(GUARD)
for i,l in enumerate(spec):
 stop(check_lines,spec[:i]+spec[i+1:])
 stop(check_lines,spec[:i]+[spec[i-1]]+spec[i+1:])
 stop(check_lines,spec[:i]+[l.replace(' CHECK (',' CHECK (true OR ')]+spec[i+1:])
for k,terms in {
 'receiver_ediel_id_check':[('{5}','{4,5}')],
 **{name+'_check':[('a-f','a-fA-F'),('{64}','{1,64}')] for name in ['evidence_sha256','source_sha256','binding_sha256','wire_sha256']},
 'leaves_check':[('>= 1','>= 0'),('<= 16','<= 17'),('<= 16','< 16'),(' AND ',' OR '),('array\'::text','object\'::text')],
 'lists_check':[('>= 1','> 1'),('<= 2','< 2'),('<= 2','<= 16'),(' AND ',' OR '),('array\'::text','object\'::text')],
 'check':[('> (','>= ('),('<= recorded_at','< recorded_at'),('00:01:00','00:01:01'),('isfinite(checked_at)','isfinite(recorded_at)'),(' AND ',' OR ')]
}.items():
 for a,b in terms:
  i=list(source_checks).index(k)
  assert a in spec[i]
  stop(check_lines,spec[:i]+[spec[i].replace(a,b,1)]+spec[i+1:])
for atom in out:
 stop(check_guard,GUARD.replace(atom,'TRUE'))
 stop(check_guard,GUARD.replace(atom,atom+' OR TRUE'))
for a,b in [('NOT new.','new.'),('new.has_private_material','new.is_private_material_available'),('new.message_type','new.message_family'),('NULL','NOT NULL'),('PRODAT','UTILTS'),('AND','OR'),('{5}','{2,5}'),('BEFORE','AFTER'),('INSERT','UPDATE'),('FOR EACH ROW','FOR EACH STATEMENT'),(FUNCTION,'other()')]:
 for m in re.finditer(re.escape(a),GUARD):
  stop(check_guard,GUARD[:m.start()]+b+GUARD[m.end():])
print(count,'expected rejections. No SQL, export or deployment.')
# Optional integration in the private verifier before it outputs any files.
frag="""extra=(D.parent/'constraint1099/predicates.py').read_bytes()
assert sha(extra)=='"""+P+"""'
checks={}
exec(compile(extra,'constraint1099/predicates.py','exec'),checks)
checks['check_authenticated'](files['schema.sql'],tree,o['raw_output_sha256']['schema.sql'])
"""
anchor='for name,data in sorted(after.items()):'
assert h.count(anchor)==1
ext=h.replace(anchor,frag+anchor)
compile(ext,'private-verified-extension','exec')
patch=''.join(difflib.unified_diff(h.splitlines(True),ext.splitlines(True),fromfile='capture1101/verify.py',tofile='private-variant/verify.py'))
p=D/'capture1101.patch'
if p.exists(): assert p.read_text()==patch
else: p.write_text(patch)
