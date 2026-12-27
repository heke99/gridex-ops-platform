// Stängda UTILTS-rutter till en påhittad nätägare i registret, för Gridex och två uppdragsbolag med samma ombud.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { approveFully, CLIENT_A, CLIENT_B, createNewBusinessDatabase, EDIEL_ID, GRIDEX, PLATFORM_ADMIN, seed, uid } from './newBusinessGateDatabase'

export const NETWORK = '91101', NETWORK_ADDRESS = 'nat@motpart.example', NETWORK_ACTOR = uid(700), REGISTRY_ROUTE = uid(701)
export const QUARANTINE = 'legacy_utilts_route_contains_prodat_application_reference'
export const PROFILE: Record<string, string> = { [GRIDEX]: uid(711), [CLIENT_A]: uid(712), [CLIENT_B]: uid(713) }
export const ROUTE: Record<string, string> = { [GRIDEX]: uid(721), [CLIENT_A]: uid(722), [CLIENT_B]: uid(723) }
export const CERTIFICATE: Record<string, string> = { [GRIDEX]: uid(731), [CLIENT_A]: uid(732), [CLIENT_B]: uid(733) }

/** Transportgrenens rättning av samma funktion ingår i schema.sql först efter nästa fångst. */
export async function applyRouteMigrations(db: PGlite) {
  const { rows: [{ encrypted }] } = await db.query<{ encrypted: boolean }>(`select (prosrc like '%required_encrypted%' or prosrc like '%legacy_grid_owner_utilts_source_v1%') as encrypted from pg_proc
    where oid='public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'::regprocedure`)
  if (!encrypted) await db.exec(readFileSync('supabase/migrations/20270102203000_ediel_utilts_routes_encrypted_in_production.sql', 'utf8'))
  const { rows: [{ released }] } = await db.query<{ released: boolean }>(`select to_regprocedure('public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text)') is not null as released`)
  if (!released) await db.exec(readFileSync('supabase/migrations/20270102212000_ediel_release_quarantined_utilts_routes.sql', 'utf8'))
  const { rows: [{ replies }] } = await db.query<{ replies: boolean }>(`select to_regprocedure('public.ediel_prepare_reply_routes_v1(uuid,uuid,text,text,integer,integer)') is not null as replies`)
  if (!replies) await db.exec(readFileSync('supabase/migrations/20270102213000_ediel_reply_routes_from_registry.sql', 'utf8'))
  const { rows: [{ portal }] } = await db.query<{ portal: boolean }>(`select to_regprocedure('public.ediel_test_system_reply_routes_v1(uuid,uuid)') is not null as portal`)
  if (!portal) await db.exec(readFileSync('supabase/migrations/20270103140000_ediel_test_system_traffic.sql', 'utf8'))
}

/** Registret pekar på källans rad. Efter en ändring av rutten i registret måste källan skrivas om, som vid en ny inläsning. */
export const registerSource = (db: PGlite, gridOwner = false) => seed(db, `
  delete from gridex_registry_import.route_market_current; delete from gridex_registry_import.route_market_sources; delete from gridex_registry_import.market_current;
  delete from gridex_registry_import.market_records; delete from gridex_registry_import.normalized_batches; delete from gridex_registry_import.batches;
  with rec as (select jsonb_build_object('edielId','${NETWORK}','market','EL','countryCode','SE','name','Syntetiskt nät')
      || case when ${gridOwner} then '{"roles":["grid_owner"]}'::jsonb else '{"roles":["electricity_supplier"]}'::jsonb end as record),
   src as (select encode(sha256('kalla'::bytea),'hex') as sha, encode(sha256(convert_to(record::text,'UTF8')),'hex') as record_sha, record, jsonb_build_array(record) as records from rec),
   b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
    select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'kalla'::bytea,'csv','${PLATFORM_ADMIN}','${uid(702)}','${uid(703)}','{}' from src),
   n as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
   m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select '${NETWORK_ACTOR}','EL',sha,record_sha,record from src),
   c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${NETWORK_ACTOR}','EL',sha from src),
   s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
    select r.id,r.actor_id,'EL',sha,record_sha,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r where r.actor_id='${NETWORK_ACTOR}' returning route_id,source_sha256)
  insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s`)

export async function createQuarantineDatabase(): Promise<PGlite> {
  const db = await createNewBusinessDatabase()
  await seed(db, `
    insert into platform_market_actors(id,name,status) values ('${NETWORK_ACTOR}','Syntetiskt nät','active');
    insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values ('${uid(704)}','${NETWORK_ACTOR}','EdielId','${NETWORK}',true);
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market)
      values ('${REGISTRY_ROUTE}','${NETWORK_ACTOR}','production','UTILTS','active',true,true,'smtp','${NETWORK_ADDRESS}','${NETWORK}','${NETWORK}','EL');
    ${[GRIDEX, CLIENT_A, CLIENT_B].map(company => `
      insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,target_system,target_email,endpoint,environment_type,counterparty_ediel_id)
        values ('${ROUTE[company]}','${company}','Syntetiskt nät UTILTS',true,'meter_values','ediel_partner','production_ediel','${NETWORK_ADDRESS}','${NETWORK_ADDRESS}','production','${NETWORK}');
      insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,source,message_family,message_type)
        values ('${CERTIFICATE[company]}','${company}','avtryck-${company}','','company','production','outbound_recipient','encryption','${NETWORK}','active','2026-01-01',now()+interval '300 days','expisoft_ldap','PRODAT','PRODAT');
      insert into ediel_route_profiles(id,company_id,communication_route_id,environment,environment_type,route_name,message_family,sender_ediel_id,own_ediel_id,receiver_ediel_id,counterparty_ediel_id,
         application_reference,encryption_mode,transport_type,default_test_flag,is_active,is_enabled,metadata)
        values ('${PROFILE[company]}','${company}','${ROUTE[company]}','production','production','Syntetiskt nät UTILTS','UTILTS','${EDIEL_ID[company]}','${EDIEL_ID[company]}','${NETWORK}','${NETWORK}',
         '23-DDQ-PRODAT','none','smtp',0,true,false,'{"platform_actor_route_id":"${REGISTRY_ROUTE}","quarantineReason":"${QUARANTINE}","materialized_from":"gridex_materialize_company_operational_routes"}')`).join(';')}`)
  await registerSource(db)
  await applyRouteMigrations(db)
  await approveFully(db, [GRIDEX, CLIENT_A], 'UTILTS')
  return db
}

export type Released = { status: 'opened' | 'held' | 'changed'; blockers: string[] }
export async function release(db: PGlite, company: string, options: { by?: string; profile?: string; certificate?: string | null; version?: number } = {}): Promise<Released> {
  const profile = options.profile ?? PROFILE[company]
  const version = options.version ?? (await db.query<{ v: number }>('select route_version v from ediel_route_profiles where id=$1', [profile])).rows[0].v
  return (await db.query<{ v: Released }>('select public.ediel_release_utilts_route_v1($1,$2,$3,$4,$5,$6) v',
    [options.by ?? PLATFORM_ADMIN, company, profile, version, options.certificate === undefined ? CERTIFICATE[company] : options.certificate, options.certificate === null ? 'missing' : null])).rows[0].v
}
export const profileRow = async (db: PGlite, company: string) => (await db.query<Record<string, unknown> & { metadata: Record<string, unknown> }>('select * from ediel_route_profiles where id=$1', [PROFILE[company]])).rows[0]

export const OWNER = uid(741)

/** Påhittad nätägare för den aktuella EL-källan, utan certifikat eller ombudsbyte. */
export async function registerVerifiedNetwork(db: PGlite, company: string) {
  await seed(db, `
    update companies set production_ediel_id='${EDIEL_ID[company]}' where id='${company}';
    update tenant_actor_roles r set actor_id=i.actor_id from tenant_actor_identifiers i
     where i.company_id='${company}' and i.environment='production' and i.identifier_type='EdielId'
       and r.company_id=i.company_id and r.environment=i.environment and r.role_code='electricity_supplier';
    insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name)
     select '${uid(740)}','${company}','production',true,'electricity_supplier','electricity_supplier','${EDIEL_ID[company]}','${EDIEL_ID[company]}','Bolag'
     where not exists(select from ediel_actor_settings where company_id='${company}' and environment='production');
    insert into canonical_ediel_profile_identities(company_id,environment,actor_role,profile_id)
     select company_id,environment,actor_role,id from ediel_actor_settings where company_id='${company}' and environment='production';
    update platform_market_actors set country_code='SE',match_status='verified',not_seen_in_latest_import=false where id='${NETWORK_ACTOR}';
    insert into platform_actor_roles(actor_id,actor_role,role_source,is_active) values ('${NETWORK_ACTOR}','grid_owner','xml_import',true);
    update platform_actor_routes set metadata='{"market":"EL","subaddress_status":"not_required_confirmed"}' where id='${REGISTRY_ROUTE}';
    insert into grid_owners(id,owner_code,name,ediel_id,platform_market_actor_id,environment,is_active,actor_registry_status,
      lifecycle_status,country,duplicate_count,not_seen_in_latest_import,manual_review_required,manual_review_reason,excluded_from_electricity_scope,
      utilts_ready_for_metering_flow,verification_metadata)
    values ('${OWNER}','SYN','Syntetiskt nät','${NETWORK}','${NETWORK_ACTOR}','production',true,'verified','active','SE',0,false,false,null,false,true,
      '{"verified_registry_routes":["${REGISTRY_ROUTE}"]}');
    update communication_routes set grid_owner_id='${OWNER}',market_party_role='grid_owner',route_group='grid_owner',
      auth_config='{"platform_actor_route_id":"${REGISTRY_ROUTE}","platform_market_actor_id":"${NETWORK_ACTOR}"}'
      where id='${ROUTE[company]}' and company_id='${company}';
    delete from ediel_certificates where company_id='${company}'`)
  await registerSource(db, true)
}
