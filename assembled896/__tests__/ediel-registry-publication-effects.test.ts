import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const migration=(name:string)=>readFileSync('supabase/migrations/REDACTED_NUMBER'+name+'.sql','utf8')
const source=migration('45_ca_recipient_review')
const helper=source.slice(source.indexOf('CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1'),
  source.indexOf('CREATE FUNCTION gridex_certificate_trust.ca_recipient_preview_v1'))
beforeAll(async()=>{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust; CREATE SCHEMA gridex_ediel_readiness;
   CREATE TABLE public.platform_market_actors(id uuid PRIMARY KEY,name text,legal_name text,org_number text,
     country_code text,status text,match_status text,source text,visible_to_tenants boolean,
     not_seen_in_latest_import boolean,registry_import_status text,metadata jsonb,updated_at timestamptz);
   CREATE TABLE public.platform_actor_identifiers (id serial,actor_id uuid,identifier_type text,identifier_value text,
     id_code_qualifier text,id_code_responsible text,source text,is_verified boolean,valid_from date,valid_to date);
   CREATE TABLE public.platform_actor_roles (actor_id uuid,actor_role text,role_source text,is_active boolean,metadata jsonb);
   CREATE TABLE public.platform_actor_aliases (actor_id uuid,alias text,alias_source text,confidence numeric,is_verified boolean,normalized_alias text);
   CREATE TABLE public.platform_actor_routes (id uuid DEFAULT gen_random_uuid(),actor_id uuid,
     registry_market text, environment text, message_family text, communication_type text, communication_address text,
     subaddress text, party_id text, party_id_qualifier text, party_id_responsible text, interchange_party_id text,
     interchange_id_qualifier text, application_reference text, edi_charset text, edi_syntax text,
     status text,source text,valid_from date,valid_to date,is_verified boolean,auto_send_allowed boolean,requires_poa boolean,metadata jsonb);
   CREATE TABLE gridex_registry_import.market_current(actor_id uuid,market text,source_sha256 text);
   CREATE TABLE gridex_registry_import.route_market_current(route_id uuid,source_sha256 text);
   CREATE TABLE public.ediel_agt_readiness(id uuid DEFAULT gen_random_uuid(),status text);
   CREATE TABLE public.ediel_retest_invalidations(id uuid DEFAULT gen_random_uuid(),reason text);
   CREATE TABLE gridex_ediel_readiness.production_attestations(id uuid DEFAULT gen_random_uuid(),private_note text);
   ${helper}
   ${migration('50_registry_effects')}
   INSERT INTO public.platform_market_actors(id,name,metadata) VALUES(gen_random_uuid(),'Testnät','{"sourceRecord":"hidden"}');
   INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value)
     SELECT id,'EdielId','70101' FROM public.platform_market_actors;
   INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,auto_send_allowed)
     SELECT id,'PRODAT','production','one@example.invalid',true,false FROM public.platform_market_actors;
  `)
},30000)
afterAll(()=>db.close())
async function state() {
  const result=await db.query<{ value: unknown }>('SELECT gridex_registry_import.electricity_state_v1() AS value')
  return JSON.stringify(result.rows[0].value)
}
async function differences(changes:string) {
  await db.exec('BEGIN')
  try {
    const before=await state()
    await db.exec(changes)
    const after=await state()
    expect(after).not.toMatch(/hidden|confidential/)
    const result=await db.query<{ value: unknown }>('SELECT gridex_registry_import.electricity_effects_v1($1,$2) AS value',[before,after])
    return result.rows[0].value
  } finally { await db.exec('ROLLBACK') }
}
it('does not present run clocks and generated identifiers as business changes', async()=>{
  const delta=await differences('UPDATE public.platform_market_actors SET updated_at=clock_timestamp(); UPDATE public.platform_actor_routes SET id=gen_random_uuid()')
  expect(delta).toEqual([])
})
it('includes the old and new endpoint, subaddress and send state, preserving an explicit null', async()=>{
  const delta=await differences("UPDATE public.platform_actor_routes SET communication_address='two@example.invalid', subaddress='ABC', is_verified=false")
  expect(delta).toMatchObject([{id:'70101',change:'changed',
    before:{routes:[{address:'one@example.invalid',subaddress:null,verified:true,autoSend:false}]},
    after:{routes:[{address:'two@example.invalid',subaddress:'ABC',verified:false,autoSend:false}]}}])
})
it.each([
  "INSERT INTO public.platform_actor_roles SELECT id,'grid_owner','xml_import',true,null FROM public.platform_market_actors",
  "INSERT INTO public.platform_actor_aliases(actor_id,alias) SELECT id,'Nytt namn' FROM public.platform_market_actors",
  "UPDATE public.platform_actor_routes SET metadata=jsonb_build_object('representation_requires_mandate',true)",
  "UPDATE public.platform_actor_routes SET metadata=jsonb_build_object('subaddress_status','not_required_confirmed')",
  "UPDATE public.platform_actor_routes SET party_id_qualifier='OTHER'",
  "INSERT INTO gridex_registry_import.route_market_current SELECT id,repeat('a',64) FROM public.platform_actor_routes",
  "UPDATE public.platform_actor_identifiers SET is_verified=false",
])('exposes an otherwise invisible business change %#',async sql=>{
  expect(await differences(sql)).toMatchObject([{id:'70101',change:'changed'}])
})
it.each([
  "INSERT INTO public.ediel_agt_readiness(status) VALUES('changed')",
  "INSERT INTO public.ediel_retest_invalidations(reason) VALUES('confidential')",
  "INSERT INTO gridex_ediel_readiness.production_attestations(private_note) VALUES('confidential')",
])('blocks an incidental company attestation change %#',async sql=>{
  await expect(differences(sql)).rejects.toThrow('attestation_changed')
})
it('does not allow loss of a previous identity',async()=>{
  await expect(differences("UPDATE public.platform_actor_identifiers SET identifier_value='70102'")).rejects.toThrow('actor_removed')
})
