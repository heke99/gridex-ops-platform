// r4456: NY.45. Compare the installed SQL with its predecessor, with reads
// in READ ONLY transactions. All message and permission rows are synthetic.
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createSmodeDb, companyA, companyB, customerA, customerB, caseA, caseB, seedCases, pointA, uid } from './helpers/smodeDb'
import { setupSharingRepeats } from './helpers/sharingRepeats'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

let db:PGlite
const covering='gridex_service_permission.z13_covering_v1'
const original='gridex_service_permission.fixture_before_v1'
const dso=uid(89)
const old:Record<string,string>={}
const messages:Record<string,string>={}
const candidates:Record<string,string>={}
const ordinary='ordinary',sharing='sharing',history='history'

async function assignment(kind:string,company=companyA) {
  const id=randomUUID(), customer=company===companyA?customerA:customerB
  await db.query(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,
    actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,
    data_start,valid_from,status,scope_basis_version)
    values ($1,$2,$3,$4,$5,$6,$7,'test',$8,'test',$9,array['8716867000030'],array['quantity'],'2027-01-01','2026-01-01','active',1)`,
    [id,company,uid(85),uid(86),uid(87),customer,dso,kind===history?'VH':'V',[pointA]])
  if(kind===sharing) await db.query('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values ($1,$2,$3,$4)',
    [company,company===companyA?caseA:caseB,id,uid(88)])
  return id
}

async function prior(key:string,kind:string,status:string,company=companyA) {
  const aid=await assignment(kind,company), permission=randomUUID(), msg=randomUUID()
  const customer=company===companyA?customerA:customerB, mode=kind===history?'VH':'V'
  old[key]=permission
  messages[key]=msg
  await db.query(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,status,customer_id,
    receiver_ediel_id,message_sent_at,parsed_payload) values($1,$2,'outbound','PRODAT','Z13','test','sent',$3,'22222','2027-03-15','{}')`,
    [msg,company,customer])
  await db.query(`insert into metering_permissions(id,company_id,customer_id,status,outbound_z13_message_id,permission_scope)
    values ($1,$2,$3,$4,$5,$6)`,[permission,company,customer,status,msg,mode])
  await db.query('insert into ediel_assignment_permission_links(company_id,assignment_id,permission_id) values($1,$2,$3)',[company,aid,permission])
  if(key!=='unknown') await db.query(`insert into gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,
    actor_user_id,message_code,command_key,basis,message_id) values(gen_random_uuid(),$1,$2,$3,$4,'Z13',$5,$6,$7)`,
    [company,aid,permission,uid(88),aid,{mode,environment:'test',companyId:company,customerId:customer,permissionId:permission,
      assignmentId:aid,legalReceiverId:'22222'},msg])
  if(status==='approved') await db.query(`insert into metering_permission_sites(company_id,metering_permission_id,customer_id,facility_id,status)
    values ($1,$2,$3,$4,'approved')`,[company,permission,customer,pointA])
}

beforeAll(async()=>{
  db=await createSmodeDb()
  await setupSharingRepeats(db)
  await seedCases(db)
  // The snapshot includes 430005. Undo only its exact addition for the control.
  // Running the migration below checks both the predecessor and final body hashes.
  const migration=readMigration('20270120430005_z13_covering_purpose.sql')
  const addition=migration.split('$scope$')[1]
  expect(addition).toContain('gridex_z13_prior_purposes_v1')
  const predecessor=functionDdl(covering).replace(addition,'')
  await db.exec(`
    CREATE SCHEMA gridex_received_sources;
    CREATE SCHEMA gridex_ack_authority;
    CREATE SCHEMA gridex_ediel_transport;
    CREATE SCHEMA gridex_outbound_dispatch;
    ${tableDdl('public.ediel_assignment_permission_links')}
    ${tableDdl('public.ediel_history_permission_local_closures')}
    ${tableDdl('gridex_received_sources.prodat_recovery_operations')}
    ${tableDdl('gridex_received_sources.prodat_recovery_messages')}
    ${tableDdl('gridex_ack_authority.source_correlations')}
    ${tableDdl('gridex_ediel_transport.attempts')}
    ${tableDdl('gridex_outbound_dispatch.events')}
    ${functionDdl('gridex_service_permission.history_closed_locally_v1')}
    ${functionDdl('gridex_service_permission.message_may_have_left_v1')}
    ${predecessor}
    REVOKE ALL ON FUNCTION ${covering}(public.ediel_service_assignments,public.metering_permissions) FROM PUBLIC;
    ${predecessor.replace(covering,original)}
  `)
  for(const kind of [ordinary,sharing,history]) {
    candidates[kind]=await assignment(kind)
    await prior(kind,kind,'approved')
    await prior(kind+'Sent',kind,'z13_sent')
  }
  await prior('foreign',sharing,'approved',companyB)
  await prior('unknown',ordinary,'approved')
  await prior('denied',ordinary,'rejected_active')
  await prior('ended',ordinary,'ended')
  // An unrelated assignment that reuses a permission cannot redefine its origin.
  await db.query('insert into ediel_assignment_permission_links(company_id,assignment_id,permission_id) values($1,$2,$3)',
    [companyA,candidates[sharing],old[ordinary]])
  await db.exec(migration)
  await db.exec('set default_transaction_read_only = on')
},60_000)
afterAll(async()=>{ await db.close() })

type Hit={point:string,permission_id:string,waiting:boolean}
async function result(name:string,kind:string) {
  return (await db.query<Hit>(`select c.* from ediel_service_assignments a
    cross join lateral ${name}(a,null::public.metering_permissions) c where a.id=$1 order by c.permission_id`,[candidates[kind]])).rows
}

it.each([[ordinary,sharing],[sharing,ordinary]] as const)('removes only proven %s conflicts of another purpose', async(kind,other)=>{
  const before=await result(original,kind),after=await result(covering,kind)
  expect(before).toHaveLength(5)
  expect(after).toEqual(before.filter(x=>![old[other],old[other+'Sent']].includes(x.permission_id)))
  expect(after).toHaveLength(3)
  expect(after).toContainEqual({point:pointA,permission_id:old.unknown,waiting:false})
  expect(after).toContainEqual({point:pointA,permission_id:old[kind+'Sent'],waiting:true})
})

it('preserves VH and isolates the same facility in another company',async()=>{
  const prior=await result(original,history)
  expect(prior).toHaveLength(2)
  expect(await result(covering,history)).toEqual(prior)
  for(const kind of [ordinary,sharing,history]) expect((await result(covering,kind)).map(x=>x.permission_id)).not.toContain(old.foreign)
})

it('allows service_role to read only confirmed originals in the selected company, customer, environment and DSO',async()=>{
  const read=async(c=companyA,customer=customerA,env='test',receiver='22222')=>(await db.query(
    'select * from public.gridex_z13_prior_purposes_v1($1,$2,$3,$4,$5) order by sharing',
    [c,customer,env,receiver,[messages.foreign,messages.unknown,messages.ordinary,messages.sharing,messages.history]])).rows
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role)
    try { await expect(read()).rejects.toThrow('permission denied') } finally { await db.exec('reset role') }
  }
  await db.exec('set role service_role')
  try {
    expect(await read()).toEqual([
      {message_id:messages.ordinary,permission_id:old.ordinary,sharing:false},
      {message_id:messages.sharing,permission_id:old.sharing,sharing:true},
    ])
    expect(await read(companyB,customerB)).toEqual([{message_id:messages.foreign,permission_id:old.foreign,sharing:true}])
    expect(await read(companyA,customerB)).toEqual([])
    expect(await read(companyA,customerA,'production')).toEqual([])
    expect(await read(companyA,customerA,'test','33333')).toEqual([])
  } finally { await db.exec('reset role') }
})
