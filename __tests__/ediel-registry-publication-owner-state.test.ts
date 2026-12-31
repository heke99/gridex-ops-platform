import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const db=new PGlite()
const sql=readFileSync('supabase/migrations/20270120679254_registry_owner_state.sql','utf8')
const records=JSON.stringify([{edielId:'70101',market:'EL',roles:['grid_owner']}])
const ok={edielId:'70101',reason:null,families:['UTILTS'],newOwner:true}
const held={...ok,reason:'multiple_roles',families:[],newOwner:false}
type State={owners:Record<string,unknown[]>;existing:Record<string,string>;outside:string;baseline:string}
async function state() {
  return (await db.query<{s:State}>('SELECT gridex_registry_import.owner_state_v1($1) s',[records])).rows[0].s
}
async function effects(before:State,after:State,items:Array<typeof ok|typeof held>) {
  return (await db.query<{e:{baseline:string;owners:Record<string,unknown>}}>(
    'SELECT gridex_registry_import.owner_effects_v1($1,$2,$3) e',
    [JSON.stringify(before),JSON.stringify(after),JSON.stringify(items)])).rows[0].e
}
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE grid_owners (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,environment text DEFAULT 'production',
      platform_market_actor_id uuid,ediel_id text,verification_metadata jsonb DEFAULT '{}',
      verification_reasons text[] DEFAULT '{}',name text,owner_code text,country text,org_number text,
      organization_number text,source text,is_active boolean,lifecycle_status text,communication_email text,
      default_prodat_subaddress text,default_utilts_subaddress text,actor_registry_status text,
      manual_review_required boolean,manual_review_reason text,verification_status text,electricity_scope_status text,
      excluded_from_electricity_scope boolean,verified_for_customer_flow boolean,supplier_switch_ready boolean,
      prodat_ready_for_customer_flow boolean,utilts_ready_for_metering_flow boolean,notes text
    );
    CREATE TABLE platform_actor_identifiers(actor_id uuid,identifier_value text,identifier_type text);
    CREATE TABLE platform_actor_routes(id uuid PRIMARY KEY, actor_id uuid,address text);
    CREATE TABLE platform_actor_certificates(id uuid DEFAULT gen_random_uuid(),raw_certificate_pem text,actor_id uuid,ediel_id text);
    CREATE TABLE grid_owner_verification_reviews(id uuid DEFAULT gen_random_uuid(),details text,platform_market_actor_id uuid,grid_owner_id uuid);
    CREATE TABLE actor_registry_conflicts(id uuid DEFAULT gen_random_uuid(),details text,actor_id uuid,grid_owner_id uuid,company_id uuid);
    CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1(text, public.platform_actor_routes)
      RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to($1||$2.address,'UTF8')),'hex') $$;
    ${sql}
  `)
},30000)
beforeEach(async()=>{
  await db.exec(`
    TRUNCATE grid_owners,platform_actor_identifiers,platform_actor_routes,platform_actor_certificates,
      grid_owner_verification_reviews,actor_registry_conflicts;
    INSERT INTO grid_owners(company_id,ediel_id,notes) VALUES(gen_random_uuid(),'70101','private-company-row');
    INSERT INTO grid_owners(environment,ediel_id,notes) VALUES('test','70101','private-test-row');
    INSERT INTO grid_owners(ediel_id,notes) VALUES(NULL,'unlinked-row');
  `)
})
afterAll(()=>db.close())

async function simulate() {
  await db.exec(`
    BEGIN;
    INSERT INTO platform_actor_identifiers VALUES(gen_random_uuid(),'70101','ediel_id');
    INSERT INTO platform_actor_routes SELECT gen_random_uuid(),actor_id,'prov@example.invalid' FROM platform_actor_identifiers;
    INSERT INTO grid_owners(ediel_id,platform_market_actor_id,verification_metadata,utilts_ready_for_metering_flow)
      SELECT '70101',actor_id,jsonb_build_object('verified_registry_routes',jsonb_build_array(id)),true
      FROM platform_actor_routes;
  `)
  try {return await state()} finally {await db.exec('ROLLBACK')}
}

it('compares business values across two rolled back imports with independent identifiers',async()=>{
  const before=await state()
  const a=await simulate(), b=await simulate()
  expect(a.existing).not.toEqual(b.existing)
  const result=await effects(before,a,[ok])
  expect(result).toEqual(await effects(before,b,[ok]))
  expect(result.owners['70101']).toMatchObject({before:[],after:[{actor:'70101',utilts:true}],newOwner:true})
  expect(JSON.stringify(result)).not.toMatch(/private-|unlinked-row|[0-9a-f]{8}-[0-9a-f]{4}-/)
  expect(await state()).toEqual(before)
})
it('keeps blocked outcomes visible even without a linked owner',async()=>{
  const before=await state()
  expect((await effects(before,before,[held])).owners['70101']).toMatchObject({reason:'multiple_roles',before:[],after:[]})
  await expect(effects(before,await simulate(),[held])).rejects.toThrow('owner_effect_changed')
})
it('stops private, test and unlinked changes without exposing the rows',async()=>{
  const before=await state()
  expect(before.owners).toEqual({})
  for (const test of ['company_id IS NOT NULL',"environment='test'",'ediel_id IS NULL']) {
    await db.exec('BEGIN; UPDATE grid_owners SET notes=null WHERE '+test)
    const after=await state()
    await db.exec('ROLLBACK')
    await expect(effects(before,after,[held])).rejects.toThrow('protected_owner_changed')
  }
})
it('requires a new review after a certificate, conflict or manual review change',async()=>{
  await db.exec("INSERT INTO platform_actor_identifiers VALUES(gen_random_uuid(),'70101','ediel_id')")
  const seen=new Set([(await state()).baseline])
  for (const table of ['platform_actor_certificates','actor_registry_conflicts','grid_owner_verification_reviews']) {
    const prior=await state()
    await db.exec("INSERT INTO "+table+" SELECT gen_random_uuid(),'internal-evidence',actor_id FROM platform_actor_identifiers")
    const now=await state()
    expect(JSON.stringify(now)).not.toContain('internal-evidence')
    await expect(effects(prior,now,[held])).rejects.toThrow('protected_owner_changed')
    seen.add(now.baseline)
  }
  expect(seen.size).toBe(4)
})
it('does not allow removal, replacement, hidden changes or a lost actor link',async()=>{
  const before=await state(), after=await simulate()
  await expect(effects(after,before,[held])).rejects.toThrow('protected_owner_changed')
  await expect(effects(after,await simulate(),[held])).rejects.toThrow('protected_owner_changed')
  await expect(effects(before,after,[])).rejects.toThrow('owner_not_reviewed')
  await expect(effects(before,after,[{...ok,newOwner:false}])).rejects.toThrow('owner_effect_changed')
  await expect(effects(before,after,[{...ok,families:['PRODAT','UTILTS']}])).rejects.toThrow('owner_effect_changed')
  Object.assign(after.owners['70101'][0] as object,{actor:'70102'})
  await expect(effects(before,after,[ok])).rejects.toThrow('owner_effect_changed')
})

it('separates a held owner from a changed route and detects hidden edits to the owner',async()=>{
  await db.exec(`
    INSERT INTO platform_actor_identifiers VALUES(gen_random_uuid(),'70101','ediel_id');
    INSERT INTO platform_actor_routes SELECT gen_random_uuid(),actor_id,'first@example.invalid' FROM platform_actor_identifiers;
    INSERT INTO grid_owners(ediel_id,platform_market_actor_id,verification_metadata)
      SELECT '70101',actor_id,jsonb_build_object('verified_registry_routes',jsonb_build_array(id))
      FROM platform_actor_routes;
  `)
  const before=await state()
  await db.exec("UPDATE platform_actor_routes SET address='second@example.invalid'")
  const changed=await state()
  expect(changed.owners).not.toEqual(before.owners)
  expect((await effects(before,changed,[held])).owners['70101']).toMatchObject({
    before:before.owners['70101'],after:changed.owners['70101'],reason:'multiple_roles',
  })
  await db.exec("UPDATE grid_owners SET notes='hidden' WHERE company_id IS NULL AND environment='production' AND ediel_id='70101'")
  await expect(effects(before,await state(),[held])).rejects.toThrow('owner_effect_changed')
})

it('ignores a private update between previews but never during the import',async()=>{
  const before=await state()
  await db.exec("UPDATE grid_owners SET notes='other' WHERE company_id IS NOT NULL")
  const after=await state()
  expect((await effects(before,before,[held]))).toEqual(await effects(after,after,[held]))
  await expect(effects(before,after,[held])).rejects.toThrow('protected_owner_changed')
})
