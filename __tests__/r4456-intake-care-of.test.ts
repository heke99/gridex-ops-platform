// r4456: NY.41
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { A, B, call, createRegisteredSupplyDatabase, must, type Tenant } from './helpers/registeredSupplyBasisFixture'

let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on')
  await db.exec(addProductionConstraints(false))
  await applyForwardMigration(db,'20270110160000_registered_address_parts.sql')
  await applyForwardMigration(db,'20270110161000_intake_care_of.sql')
},300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const address = async (second:string, t = A) => (await db.query<{id:string}>(`
  insert into public.customer_addresses(company_id,customer_id,type,street_1,street_2,postal_code,city,country)
  values ($1,$2,'registered','Testväg 1',$3,'12345','Provstad','SE') returning id`,[t.company,t.customer,second])).rows[0].id

async function receipt(id:string, second:string, t:Tenant=A, source='admin_customer_intake') {
  await db.query(`insert into public.customer_onboarding_operations(company_id,channel,idempotency_key,correlation_id,status,
    command_snapshot,result_snapshot,completed_at) values ($1,'admin','form',gen_random_uuid(),'completed',$2,$3,now())`,
  [t.company,JSON.stringify({application:{source_record_type:source},address:{type:'registered',street_1:'Testväg 1',street_2:second}}),
    JSON.stringify({customer_id:t.customer,address_id:id,code:'customer_onboarding_committed'})])
}
async function read(t=A) {
  const instant=(await db.query<{at:string}>('select now()::text as at')).rows[0].at
  return must(call<{status:string;sourceDigest?:string;endUserMasterdata?:{streetParts:string[]}}>(db,'service_role',
    'ediel_prepare_customer_masterdata_v1',{p_company_id:t.company,p_customer_id:t.customer,p_actor_user_id:t.registrar,
      p_environment:'test',p_as_of:instant}))
}

it('kräver rätt original och lägger till prefix utan att skriva om originalet', async () => {
  const id=await address('Test Person')
  const other=await address('Test Person', B)
  expect((await read()).status).toBe('held')
  await receipt(id,'Test Person')
  expect((await read()).endUserMasterdata?.streetParts).toEqual(['Testväg 1','','c/o Test Person'])
  expect((await read(B)).status).toBe('held')
  await receipt(other,'Test Person',B)
  expect((await read(B)).endUserMasterdata?.streetParts).toEqual(['Testväg 1','','c/o Test Person'])
  expect((await db.query('select street_2 from customer_addresses where id=$1',[id])).rows).toEqual([{street_2:'Test Person'}])
})
it.each(['Lgh 1101','Lägenhet 1','c/o Lgh 1101','LGH.1101'])('behandlar inte %s som person',async value=>{
  await receipt(await address(value),value)
  expect((await read()).status).toBe('held')
})
it('kräver ursprung för just denna adress, detta värde och detta bolag',async()=>{
  const id=await address('Test Person')
  await receipt(id,'Test Person',B)
  await receipt(id,'Test Äldre')
  expect((await read()).status).toBe('held')
})
it('godtar inte en annan adminväg',async()=>{
  await receipt(await address('Test Person'),'Test Person',A,'import')
  expect((await read()).status).toBe('held')
})
it('behåller prefixet vid ny registrering',async()=>{
  await receipt(await address('c/o Test Person'),'c/o Test Person')
  expect((await read()).endUserMasterdata?.streetParts).toEqual(['Testväg 1','','c/o Test Person'])
})
it('klipper inte ett namn som blir för långt med prefixet',async()=>{
  const value='A'.repeat(32)
  await receipt(await address(value),value)
  expect((await read()).status).toBe('held')
})
