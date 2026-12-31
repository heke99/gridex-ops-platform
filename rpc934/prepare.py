from pathlib import Path
import re, subprocess, hashlib,difflib
base='56dbfd6ac'
def source(path,sha=base): return subprocess.check_output(['git','-C','../claim888','show',sha+':'+path]).decode()
path='__tests__/r4456-rpc-company-isolation.test.ts'
main=source(path)
assert main==source(path,'a296edc03')
for n in ('companyIsolationProbe','twoCompanySeedGraph'):
 p=Path('__tests__/helpers/'+n+'.ts')
 p.write_text(source(str(p)))
helper=Path('__tests__/helpers/registryRpcIsolation.ts')
out=main
for before,after in [("import { argumentsFor, CASES }", "import { registryRpcs, checkRegistryRpc } from './helpers/registryRpcIsolation'\nimport { argumentsFor, CASES }"),("  surface = await probe.signatures(NAMES)","  surface = await probe.signatures(NAMES)\n  for (const name of registryRpcs) expect(surface.filter(item => item.name === name), name).toHaveLength(1)"),('    const runs: Run[] = []',"    const runs: Run[] = []\n    if (registryRpcs.includes(name)) {\n      const signatures = surface.filter(item => item.name === name)\n      return [{role:'service_role' as const, result:await checkRegistryRpc(db, probe, signatures, name)}]\n    }")]:
 assert out.count(before)==1
 out=out.replace(before,after)
Path(path).write_text(out)
def patch(old,new,name):
 return 'diff --git a/'+name+' b/'+name+'\n'+('new file mode 100644\n' if not old else '')+''.join(difflib.unified_diff(old.splitlines(1),new.splitlines(1),fromfile='a/'+name if old else '/dev/null',tofile='b/'+name))
dbpath='__tests__/helpers/companyIsolationDatabase.ts'
dbold=source(dbpath)
dbnew=dbold.replace('import { SESSION }', "import { registrySeeds } from './registryRpcIsolation'\nimport { SESSION }").replace('seedTwoCompanyGraph(db, ROWS)','seedTwoCompanyGraph(db, { ...ROWS, ...registrySeeds })')
assert dbnew.count('registrySeeds')==2
Path('rpc934.patch').write_text(patch(main,out,path)+patch(dbold,dbnew,dbpath)+patch('',helper.read_text(),str(helper)))
s=source('supabase/schema.sql')
assert hashlib.sha256(s.encode()).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
m=''
for f in sorted(Path('../join928/sql').glob('*7927[0-4]_*.sql')):
 text=source('supabase/migrations/'+f.name,'a296edc03')
 assert text==f.read_text()
 m+=text+'\n'
def function(src,name):
 start=re.search(r'(?im)^create (or replace )?function '+re.escape(name)+r'\(',src).start()
 tag=re.search(r'(?i)as ([$][a-zA-Z0-9_]*[$])',src[start:start+1600])[1]
 end=src.index(tag+';',start)+len(tag)+1
 return src[start:end]+'\n'
def table(src,name):
 start=src.index('CREATE TABLE '+name+' (')
 return src[start:src.index('\n);',start)+3]+'\n'
sql="""
CREATE ROLE service_role; CREATE ROLE authenticated; CREATE ROLE anon;
CREATE SCHEMA auth; CREATE SCHEMA gridex_certificate_trust; CREATE SCHEMA gridex_ediel_readiness;
CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_correction_process;
CREATE TABLE gridex_correction_process.facts(id bigserial);
CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
CREATE TABLE public.companies(id uuid primary key);
CREATE TABLE public.user_profiles(id uuid,user_status text);
CREATE TABLE public.admin_users(user_id uuid,role text,is_active boolean);
CREATE TABLE public.user_roles(user_id uuid,company_id uuid,role_id uuid,role text,is_active boolean,status text);
CREATE TABLE public.roles(id uuid,key text,name text);
CREATE TABLE gridex_certificate_trust.ca_root_decisions();
CREATE TABLE gridex_certificate_trust.ca_root_revocations();
CREATE TABLE gridex_certificate_trust.directory_searches();
CREATE TABLE gridex_registry_import.electricity_sources(plan_id uuid,file_time timestamptz,installed_by uuid,installed_at timestamptz);
CREATE TABLE gridex_registry_import.publication_plans(id uuid,publication jsonb,decision_id uuid);
CREATE TABLE gridex_registry_import.xml_file_decisions(id uuid,actor_user_id uuid,source_sha256 text,preview_id uuid);
CREATE TABLE gridex_registry_import.write_decisions(decision_id uuid,actor_user_id uuid,proposal_id uuid);
CREATE TABLE gridex_registry_import.write_previews(id uuid,preview_id uuid,effects jsonb);
CREATE TABLE public.platform_actor_send_readiness_v(actor_id uuid,ediel_id text,environment text,requires_certificate boolean,certificate_id uuid);
CREATE TABLE public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,environment text,is_verified boolean,status text,registry_market text,message_family text,valid_from date,valid_to date,communication_address text,subaddress text,communication_type text);
CREATE TABLE public.platform_market_actors(id uuid,status text,match_status text);
CREATE TABLE public.grid_owners(id uuid,platform_market_actor_id uuid,ediel_id text,environment text,company_id uuid);
CREATE TABLE public.platform_actor_roles(actor_id uuid,actor_role text,is_active boolean);
CREATE TABLE public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,is_verified boolean,valid_from date,valid_to date);
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS $$select false$$;
"""
for t in ('public.platform_actor_readiness_runs','public.platform_actor_certificates'):sql+=table(s,t)
sql+=table(m,'gridex_certificate_trust.registry_recipient_registrations')
for n in ('public.gridex_normalize_platform_role','public.canonical_actor_is_platform_admin','gridex_ediel_readiness.actor_is_super_admin_v1','gridex_certificate_trust.lock_ca_root_v1','gridex_certificate_trust.platform_recipient_routes_v1'):
 sql+=function(s,n)
sql+=function(m,'gridex_certificate_trust.project_recipient_lookup_v1')
ns=re.findall(r"^const [a-z]+ = '(\w+_\w+)'",helper.read_text(),re.M)
assert len(ns)==6
for n in ns:
 assert n in m
 sql+=function(m,'public.'+n)
 for op in ('revoke all','grant execute'):
  sql+=re.search(r'(?im)^'+op+r' on function public[.]'+n+r'\([^;]*;',m)[0]+'\n'
Path('selected.sql').write_text(sql)
for n in ('rpcCompanyCases','rpcCompanyExceptions'):
 p=Path('__tests__/helpers/'+n+'.ts')
 p.write_text(source(str(p)))
mini=Path('probe-base.txt').read_text()
mini+="""
import { CROSS_COMPANY, WEAK_CONTROL, WITHOUT_ID } from './__tests__/helpers/rpcCompanyExceptions'
import { argumentsFor, CASES } from './__tests__/helpers/rpcCompanyCases'
const NAMES = registryRpcs
"""
mini=mini.replace('expect(surface.length).toBe(6)', 'expect(surface.length).toBe(6)\n  for (const name of registryRpcs) expect(surface.filter(item => item.name === name), name).toHaveLength(1)')
mini+=out[out.index('type Run ='):out.index('let db: PGlite')]
mini+=out[out.index('const done ='):out.index('beforeAll(')]
mini+=out[out.index('function run(name:'):out.index("describe('bolagsgränsen")]
mini+=out[out.index("  it.each(NAMES)"):out.index('\n})\n\n// Fallen ovan')]+'\n'
Path('probe.test.ts').write_text(mini)
from tempfile import TemporaryDirectory
future=Path('../merge933/four-tests.patch').read_text()
paths={path,dbpath,str(helper)}|set(re.findall('^--- a/(.*)$',future,re.M))
first=Path('rpc934.patch').read_text()
def combined(patches):
 with TemporaryDirectory(dir='.') as tmp:
  for f in paths-{str(helper)}:
   d=Path(tmp,f)
   d.parent.mkdir(parents=True,exist_ok=True)
   d.write_text(source(f))
  for change in patches:
   subprocess.run(['patch','-s','-p1','--fuzz=0','--batch'],input=change.encode(),cwd=tmp,check=True)
  return {f:hashlib.sha256(Path(tmp,f).read_bytes()).hexdigest() for f in sorted(paths)}
a=combined((first,future))
b=combined((future,first))
assert a==b
print('GO Both patch orders match with no fuzz')
for k,v in a.items(): print(v,k)
