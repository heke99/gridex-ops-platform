import re,subprocess,hashlib
from pathlib import Path
sha='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def read(p):
 return subprocess.check_output(['git','-C','../execution879','show',sha+':'+p]).decode()
schema=read('supabase/schema.sql')
assert hashlib.sha256(schema.encode()).hexdigest()=='483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c'
def f(n,src=schema):
 start=re.search(r'(?im)^create (or replace )?function '+re.escape(n)+r'\(',src).start()
 tag=re.search(r'(?i)as ([$][a-zA-Z0-9_]*[$])',src[start:start+1600])[1]
 end=src.index(tag+';',start)+len(tag)+1
 return src[start:end]
def t(n):
 return schema.split('CREATE TABLE public.'+n+' (',1)[1].split('\n);',1)[0]
norm=read('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql')
actions=read('components/admin/customers/contracts/actions.ts')
start=actions.index('async function completeContractSigningChoice(')
Path('choices.ts').write_text(read('lib/customer-contracts/signingMethod.ts')+'\nexport '+actions[start:actions.index('\n}\n',start)+2])
tables='contract_offers contract_price_options contract_price_option_area_prices contract_product_versions contract_publication_versions tenant_contract_assignments contract_publications customers customer_sites metering_points price_components legal_bundle_versions companies ediel_production_state'.split()
chunks=['create schema private;create schema extensions;create schema gridex_first_z03;create schema gridex_ediel_readiness;',
        f('public.gridex_new_public_resource_reference')]
for tab in tables:
 fields=[m[1]+' '+m[2]+(m[3] or '') for m in re.finditer(r'^    ([a-z0-9_]+) (uuid|jsonb|text|timestamp with time zone|timestamp without time zone|date|boolean|bigint|integer|numeric)(\[\])?(?=[\s,(]|$)',t(tab),re.M)]
 chunks.append('create table public.'+tab+'('+','.join(fields)+');')
for tab in ('customer_contracts','contract_price_snapshots'):
 chunks.append('CREATE TABLE public.'+tab+' ('+t(tab)+'\n);')
chunks.append("""alter table public.contract_publications add unique(assignment_id,channel);
create function extensions.digest(bytea,text) returns bytea language sql as $$select sha256($1) where $2='sha256'$$;
create function public.gridex_contract_actor_has_permission(uuid,text) returns boolean language sql as $$select $1='00000000-0000-4000-8000-000000000003'::uuid and $2='contracts.create'$$;""")
chunks.append(f('private.gridex_normalize_fixed_area_snapshot_v1',norm))
for fn in ['public.gridex_assert_contract_permission','public.gridex_ensure_internal_contract_publication','public.gridex_create_internal_customer_contract_v1']:
 chunks.append(f(fn))
for tr in ['customer_contracts_bind_exact_publication','customer_contracts_bind_internal_publication','customer_contracts_partner_api_events_v1','first_z03_before_contract','zz_customer_contracts_require_canonical_binding','zzz_new_business_gate']:
 link=re.search(r'^CREATE TRIGGER '+tr+r' .+ EXECUTE FUNCTION ([.a-z_0-9]+)\(\);$',schema,re.M)
 chunks.extend([f(link[1]),link[0]])
Path('frozen.sql').write_text('\n'.join(chunks))
