"""Private supplement to the authenticated 79276 schema capture. No SQL execution."""
from hashlib import sha256
import re

TREE='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
PRIOR='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
SOURCE='d4657fa87d1e76745c58bd767003c1e2b72c9beb8682ad074495bf477cfb3012'
TRUST='gridex_certificate_trust'
TABLE='registry_recipient_registrations'
FULL=TRUST+'.'+TABLE
FUNCTION='guard_registered_recipient_insert_v1()'
TRIGGER='registry_recipient_insert_guard'
COLS=(
 'id uuid DEFAULT gen_random_uuid() NOT NULL',
 'receiver_ediel_id text NOT NULL',
 'actor_id uuid NOT NULL','company_id uuid NOT NULL','route_id uuid NOT NULL','plan_id uuid NOT NULL',
 'registered_by uuid NOT NULL','recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL',
 'checked_at timestamp with time zone NOT NULL','evidence_sha256 text NOT NULL','source_sha256 text NOT NULL',
 'wire_sha256 text NOT NULL','search_id uuid NOT NULL','file_decision_id uuid NOT NULL',
 'leaves jsonb NOT NULL','lists jsonb NOT NULL','binding_sha256 text NOT NULL')
# PG17 rendering, including names. 79270 lines 8–20. Distinguish the strict
# lower bound from the inclusive upper bound. BETWEEN expands to nested AND.
CHECKS={
 'receiver_ediel_id_check':"(receiver_ediel_id ~ '^[0-9]{5}$'::text)",
 'evidence_sha256_check':"(evidence_sha256 ~ '^[0-9a-f]{64}$'::text)",
 'source_sha256_check':"(source_sha256 ~ '^[0-9a-f]{64}$'::text)",
 'wire_sha256_check':"(wire_sha256 ~ '^[0-9a-f]{64}$'::text)",
 'leaves_check':"((jsonb_typeof(leaves) = 'array'::text) AND ((jsonb_array_length(leaves) >= 1) AND (jsonb_array_length(leaves) <= 16)))",
 'lists_check':"((jsonb_typeof(lists) = 'array'::text) AND ((jsonb_array_length(lists) >= 1) AND (jsonb_array_length(lists) <= 2)))",
 'binding_sha256_check':"(binding_sha256 ~ '^[0-9a-f]{64}$'::text)",
 'check':"(isfinite(checked_at) AND (checked_at <= recorded_at) AND (checked_at > (recorded_at - '00:01:00'::interval)))",
}
# PG17 "new" data columns are text, UUID, or boolean (see the source-pinned
# 79269 table definition). Nothing from the function body substitutes for WHEN.
WHEN=(
 '(new.company_id IS NULL)',
 "(new.scope = 'platform_shared'::text)",
 "(new.environment = 'production'::text)",
 "(new.usage = 'outbound_recipient'::text)",
 "(new.purpose = 'encryption'::text)",
 "(new.source = 'expisoft_ldap'::text)",
 "(new.message_family = 'PRODAT'::text)",
 "(new.message_type = 'PRODAT'::text)",
 "(new.certificate_type = 'smime'::text)",
 "(new.owner_ediel_id ~ '^[0-9]{5}$'::text)",
 '(new.owner_party_id IS NULL)',
 '(NOT new.is_private_material_available)',
 '(NOT new.has_private_material)',
)
GUARD='CREATE TRIGGER '+TRIGGER+' BEFORE INSERT ON public.ediel_certificates FOR EACH ROW WHEN (('+' AND '.join(WHEN)+')) EXECUTE FUNCTION '+TRUST+'.'+FUNCTION+';'
FORCE='ALTER TABLE ONLY '+FULL+' FORCE ROW LEVEL SECURITY;'
ENABLE='ALTER TABLE '+FULL+' ENABLE ROW LEVEL SECURITY;'
IMMUTABLE='CREATE TRIGGER immutable_registration BEFORE DELETE OR UPDATE OR TRUNCATE ON '+FULL+' FOR EACH STATEMENT EXECUTE FUNCTION '+TRUST+'.immutable_v1();'

def require(cond,tag):
 if not cond: raise ValueError('STOP 79270 '+tag)
def check_lines(lines):
 require(len(lines)==8,'CHECK count')
 seen=set()
 for line in lines:
  m=re.fullmatch(r'CONSTRAINT '+TABLE+r'_([a-z0-9_]+) CHECK \((.*)\)',line)
  require(m is not None,'CHECK syntax')
  key,expr=m.groups()
  require(key in CHECKS and key not in seen,'CHECK name or duplicate')
  require(CHECKS[key]==expr,'CHECK '+key)
  seen.add(key)
 require(seen==set(CHECKS),'missing CHECK')
def check_guard(guard):
 require(guard==GUARD,'BEFORE INSERT / WHEN / action')
def check_table(tbl):
 start='CREATE TABLE '+FULL+' (\n    '
 end='\n);\n\n'+FORCE
 require(tbl.startswith(start) and tbl.endswith(end),'table or FORCE RLS')
 lines=tbl[len(start):-len(end)].split(',\n    ')
 require(tuple(lines[:17])==COLS,'ordered columns, types, defaults and NOT NULL')
 check_lines(lines[17:])
def block(schema,kind,name,ns=TRUST):
 # A dedicated pg_dump object only, never a global regex, comment, string or
 # identically named predicate found elsewhere in the source or old schema.
 head='\n--\n-- Name: '+name+'; Type: '+kind+'; Schema: '+ns+'; Owner: -\n--\n\n'
 require(schema.count(head)==1,'object count '+kind+' '+name)
 tail=schema.index(head)+len(head)
 end=schema.find('\n\n--\n-- Name: ',tail)
 require(end>tail,'object boundary '+kind+' '+name)
 return schema[tail:end]
def check_authenticated(raw,tree,expected_sha):
 # Call inside capture1062 AFTER verification of GitHub job, original zip and
 # receipt on the exact bytes. This helper cannot by itself establish provenance.
 require(tree==TREE and expected_sha!=PRIOR and sha256(raw).hexdigest()==expected_sha,'tree or schema identity')
 schema=raw.decode('utf-8')
 check_table(block(schema,'TABLE',TABLE))
 check_guard(block(schema,'TRIGGER','ediel_certificates '+TRIGGER,'public'))
 require(block(schema,'ROW SECURITY',TABLE)==ENABLE,'ENABLE RLS')
 require(block(schema,'TRIGGER',TABLE+' immutable_registration')==IMMUTABLE,'immutable trigger')
 for suffix,index in (('_pkey','PRIMARY KEY (id)'),('_evidence_sha256_key','UNIQUE (evidence_sha256)')):
  name=TABLE+suffix
  require(block(schema,'CONSTRAINT',TABLE+' '+name)=='ALTER TABLE ONLY '+FULL+'\n    ADD CONSTRAINT '+name+' '+index+';','constraint '+suffix)
 require(block(schema,'ACL','FUNCTION '+FUNCTION)=='REVOKE ALL ON FUNCTION '+TRUST+'.'+FUNCTION+' FROM PUBLIC;','function ACL')
 # DB01 independently verifies all 57 changed objects, including schema ACLs,
 # function attributes, absence of new table ACL/policy and old triggers.
 require('CREATE TRIGGER '+TRIGGER+' ' in schema and schema.count('CREATE TRIGGER '+TRIGGER+' ')==1,'duplicate trigger')
 require(schema.count('CREATE TABLE '+FULL+' (')==1,'duplicate table')
 require(schema.count(FORCE)==schema.count(ENABLE)==1,'RLS statement count')
 print('79270 table 17/17, CHECK 8/8, trigger WHEN 13/13, keys, RLS, immutable trigger and function ACL matched.')
