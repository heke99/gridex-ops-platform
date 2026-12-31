import re,subprocess,hashlib
from pathlib import Path
sha='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def read(p):
 return subprocess.check_output(['git','-C','../execution879','show',sha+':'+p]).decode()
schema=read('supabase/schema.sql')
assert hashlib.sha256(schema.encode()).hexdigest()=='483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c'
def f(n,src=schema):
 start=src.index('CREATE FUNCTION '+n+'(')
 tag=re.search(r'(?i)as ([$][a-zA-Z0-9_]*[$])',src[start:start+1600])[1]
 end=src.index(tag+';',start)+len(tag)+1
 return src[start:end]
def t(n):
 return schema.split('CREATE TABLE public.'+n+' (',1)[1].split('\n);',1)[0]

tables='contract_offers contract_price_options contract_price_option_area_prices contract_product_versions contract_publication_versions tenant_contract_assignments contract_publications price_components legal_bundle_versions companies contract_products tenant_contract_channels legal_template_versions legal_templates tenant_legal_overrides tenant_legal_profiles price_books price_book_lines base_price_components price_plans price_plan_versions audit_logs legal_bundle_version_documents legal_requirement_rules public_contract_offers integration_api_clients legal_bundle_items legal_text_versions legal_bundles'.split()
ddl=["""begin;
create schema extensions;
create extension pgcrypto schema extensions;
create schema gridex_one_off_offer_binding;create table gridex_one_off_offer_binding.publish_authorizations(offer_id uuid not null,company_id uuid not null,actor_user_id uuid,txid bigint not null);
create schema gridex_production_settings;
create table gridex_production_settings.term_versions(id uuid,valid_from date,price_model jsonb);
create table public.customer_contracts(company_id uuid,contract_offer_id uuid,contract_product_id uuid,contract_publication_version_id uuid);create table public.customer_contract_acceptances(contract_publication_version_id uuid);
create table public.platform_go_live_readiness_v(company_id uuid,has_actor_setting bool,has_brp bool,has_prodat_route bool,has_utilts_route bool,has_sender_identity bool);
create function public.gridex_contract_actor_has_permission(uuid,text) returns boolean language sql as $$select ($1 in (@3::uuid,@4::uuid) and $2 IN('contracts.create','pricing.write','contracts.publish','pricing.publish')) or ($1=@3::uuid and $2='contracts.publish.internal')$$;"""]
for n in ['normalize_org_number','new_external_tenant_reference','new_public_resource_reference']:
 ddl.append(f('public.gridex_'+n))
for tab in tables:
 ddl.append('CREATE TABLE public.'+tab+' ('+t(tab)+'\n);')
for tab,cols in [('contract_offers','id'),('price_plans','company_id,plan_code'),('tenant_contract_assignments','company_id,contract_product_version_id'),('tenant_contract_channels','assignment_id,channel'),('contract_publications','assignment_id,channel')]:
 ddl.append('alter table public.'+tab+' add unique('+cols+');')
funcs='assert_contract_permission contract_readiness_blocker_v2 render_address render_billing_information render_dispute_resolution render_legal_document required_legal_modules materialize_legal_bundle_version create_or_version_contract_pricing sync_internal_offer_to_canonical validate_contract_readiness_v2 upsert_internal_contract_offer upsert_internal_contract_offer_v2 upsert_internal_contract_offer_v3 publish_internal_contract_version ensure_internal_contract_publication'.split()
for key in funcs:
 n='public.gridex_'+key
 if key=='required_legal_modules':
  ddl.append(f(n,schema[schema.index(f(n))+len(f(n)):]))
 ddl.append(f(n))
for n in 'contract_slugify validate_commercial_model_v1'.split():
 ddl.append(f('public.gridex_'+n))
installed=set()
for line,trigger,tab,fn in re.findall(r"^(CREATE TRIGGER (\S+) .*?ON public\.([a-z_]+) .*? EXECUTE FUNCTION ([.\w]+)\(.*)$",schema,re.M):
 if tab not in tables or tab in ['companies','tenant_legal_profiles','public_contract_offers','integration_api_clients','legal_bundles','legal_text_versions','legal_bundle_items'] or re.search('delete|trg_gridex_catalog|revision|truncate',trigger):continue
 if fn not in installed:
  ddl.append(f(fn))
  installed.add(fn)
 ddl.append(line)
ddl.append("""create schema auth;
create function auth.role() returns text language sql as $$select 'service_role'$$;
create function public.gridex_can_read_company(uuid) returns boolean language sql as $$select $1=@1::uuid$$;""")
for n in 'contract_channel_permission_allowed validate_contract_channel_readiness new_offer_reference price_option_unique_objects_v1 publication_price_options_json_v1 supported_price_areas_v1 invoice_fee_ready_v1 canonicalize_publication_invoice_fee_v1 materialize_publication_price_options_v1 validate_publication_graph_v1 finalize_contract_publication_v1 publish_contract_channel'.split():
 ddl.append(f('public.gridex_'+n))
for tab in ['contract_publication_graph_integrity_v','canonical_internal_contract_offers_v']:
 start=schema.index('CREATE VIEW public.'+tab+' ')
 ddl.append(schema[start:schema.index('\n--',start)])
for tab in ['webhook_subscriptions','webhook_deliveries','domain_events','contract_publication_revisions']:
 ddl.append('CREATE TABLE public.'+tab+' ('+t(tab)+'\n);')
ddl.append("""alter table public.contract_publication_revisions add unique(company_id,channel);
create unique index on public.domain_events(idempotency_key) where idempotency_key is not null;
alter table public.webhook_deliveries add unique(idempotency_key);""")
for k in 'bump_contract_publication_revision contract_publication_revision_trigger public_catalog_dependency_revision_trigger_v1'.split():
 ddl.append(f('public.gridex_'+k))
for line,tab in re.findall(r"^(CREATE TRIGGER \S+ .*?ON public\.([a-z_]+) .*? EXECUTE FUNCTION public\.gridex_(?:contract_publication_revision_trigger|public_catalog_dependency_revision_trigger_v1)\(.*)$",schema,re.M):
 if tab in tables: ddl.append(line)
donor=read('supabase/migrations/20260714160000_canonical_contract_runtime_completion.sql')
extra=read('supabase/migrations/20260716140000_contract_legal_publication_single_source_completion.sql')
rules=[line.strip().rstrip(',;') for line in donor.splitlines() if re.search(r"^ +\('private','(variable_monthly|variable_hourly|fixed|mixed|portfolio)','all',array\[",line)]
assert len(rules)==5
ddl.append('insert into public.legal_requirement_rules(customer_type,contract_type,channel,required_module_keys,priority) values '+',\n'.join(rules)+';')
parts=extra.splitlines()
assert 'variable_quarterly' in parts[190] and 'update public.legal_requirement_rules' in parts[197]
ddl.append(parts[188]+' values '+parts[190].strip().rstrip(',')+';')
ddl.append('\n'.join(parts[197:208]))

ddl.append(Path('local.sql').read_text())

for index,tab in re.findall(r'^(CREATE UNIQUE INDEX .*? ON public\.([a-z_]+) .+;)$',schema,re.M):
 if tab in 'contract_offers contract_price_options contract_price_option_area_prices contract_product_versions contract_publication_versions price_plan_versions price_books'.split(): ddl.append(index)
