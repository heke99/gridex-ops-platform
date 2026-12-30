import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const migration = (name:string) => readFileSync('supabase/migrations/202701206' + name + '.sql','utf8')
function helper(file:string, name:string) {
  const sql = migration(file)
  const start = sql.indexOf('CREATE FUNCTION ' + name + '(')
  const end = sql.indexOf('$$;', start)
  if (start < 0 || end <= start) throw Error('missing SQL helper')
  return sql.slice(start,end+3)
}
beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE public.platform_actor_routes (
      registry_market text, environment text, message_family text, communication_type text, communication_address text,
      subaddress text, party_id text, party_id_qualifier text, party_id_responsible text, interchange_party_id text,
      interchange_id_qualifier text, application_reference text, edi_charset text, edi_syntax text
    );
    ${helper('79242_registry_publication','gridex_registry_import.validate_publication_plan_v1')}
    ${helper('79245_ca_recipient_review','gridex_certificate_trust.ca_route_digest_v1')}
    ${migration('79248_registry_write_binding')}
  `)
}, 30000)
afterAll(() => db.close())

const edielId='70101', address='n@example.invalid'
const source='<Company><Route>PRODAT</Route></Company>'
const route = { market:'EL', environment:'production', messageFamily:'PRODAT', communicationType:'SMTP',
  communicationAddress:address, partyId:edielId, interchangePartyId:edielId, subaddress:'ABC',
  status:'active', isVerified:true, metadata:{ source:'xml_import',sourceFragment:'<Route>PRODAT</Route>' } }
const actor={ edielId, name:'Provnät', countryCode:'SE', market:'EL', roles:['grid_owner'], routes:[route],
  certificates:[], raw:{sourceFragment:source} }
const digest=createHash('sha256').update(JSON.stringify(['gridex/registry-route/v1',edielId,'EL','production',
  'PRODAT','SMTP',address,'ABC',edielId,null,null,edielId,null,null,null,null])).digest('hex')
const plan={ version:1, entries:[{edielId,role:'grid_owner',status:'candidate',reasons:[]}],
  routes:[{edielId,family:'PRODAT',status:'candidate',reason:null,routeSha256:digest},
    {edielId,family:'UTILTS',status:'held',reason:'missing_route',routeSha256:null}] }
function prove(records:unknown[], bytes=source, expected:unknown[]=records) {
  return db.query(`select gridex_registry_import.require_write_binding_v1(
    convert_to($1,'UTF8'),$2::jsonb,$3::jsonb,encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'))`,
  [bytes,JSON.stringify(plan),JSON.stringify(records),JSON.stringify(expected)])
}

it('accepts the exact reviewed set and refuses an altered source or precomputed record hash', async () => {
  expect((await prove([actor])).rows).toHaveLength(1)
  await expect(prove([actor],'<Company/>')).rejects.toThrow('record_invalid')
  await expect(prove([{...actor,name:'Annat'}],source,[actor])).rejects.toThrow('record_binding_required')
})
it.each([
  {market:'GAS'}, {_actorId:'injected'}, {_held:true}, {certificates:[{}]},
  {roles:['electricity_supplier']}, {roles:['grid_owner','grid_owner']}, {routes:[]}, {routes:[route,route]},
  {raw:{...actor.raw,carriedForwardFromRegistry:{}}}, {edielId:'91999'},
])('rejects a changed or unreviewed item %# even if its hash is refreshed',async patch => {
  await expect(prove([{...actor,...patch}])).rejects.toThrow('ediel_registry_record')
})
it.each([
  {messageFamily:'UTILTS'}, {partyId:'70102'}, {communicationAddress:'other@example.invalid'},
  {subaddress:null}, {applicationReference:'OTHER'}, {environment:'test'}, {autoSendAllowed:true},
  {metadata:{...route.metadata,auto_send_allowed:true}},
])('checks the full address, family and field scope %#',async patch => {
  await expect(prove([{...actor,routes:[{...route,...patch}]}])).rejects.toThrow('ediel_registry_record')
})
it('rejects a duplicate and a missing actor and has no direct application grant',async () => {
  await expect(prove([actor,actor])).rejects.toThrow('record_scope_invalid')
  await expect(prove([])).rejects.toThrow('record_scope_invalid')
  const result=await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(rolname,'gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)','execute')`)
  expect(result.rows).toEqual([])
})

it('checks the role filter evidence separately from holding inactive roles',async()=>{
  const includedRoles=['grid_owner','electricity_supplier','balance_responsible']
  const raw={...actor.raw,originalRoles:['Netowner','EDI_operator'],
    importRoleScope:{includedRoles,skippedRoles:['edi_operator']}}
  expect((await prove([{...actor,raw}])).rows).toHaveLength(1)
  for (const scope of [{includedRoles,skippedRoles:['grid_owner']},
    {includedRoles,skippedRoles:[]},{...raw.importRoleScope,autoSendAllowed:true}]) {
    await expect(prove([{...actor,raw:{...raw,importRoleScope:scope}}])).rejects.toThrow('role_scope_invalid')
  }
})
