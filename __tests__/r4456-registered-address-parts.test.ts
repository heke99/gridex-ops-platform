// r4456: NY.41
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { seed } from './helpers/newBusinessGateDatabase'
import {
  A, B, approvedBrp, archiveContractSource, call, createRegisteredSupplyDatabase, marketMidnight, masterdataClaims,
  must, reviewContractSource, stockholmDay, type Tenant,
} from './helpers/registeredSupplyBasisFixture'

let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on')
  await db.exec(addProductionConstraints(false))
  await applyForwardMigration(db,'20270110160000_registered_address_parts.sql')
},300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

type Basis = {
  status: string
  sourceKind?: string
  sourceContextId?: string
  sourceDigest?: string
  endUserMasterdata?: {nameParts:string[];streetParts:string[]}
}
async function address(first:string, second:string|null, tenant:Tenant=A) {
  await db.query(`insert into public.customer_addresses(company_id,customer_id,type,street_1,street_2,postal_code,city,country)
    values ($1,$2,'registered',$3,$4,'12345','Provstad','SE')`,[tenant.company,tenant.customer,first,second])
}
async function basis(t:Tenant=A, at?:string) {
  const instant = at ?? (await db.query<{at:string}>('select now()::text as at')).rows[0].at
  return must(call<Basis>(db,'service_role','ediel_prepare_customer_masterdata_v1',{
    p_company_id:t.company,p_customer_id:t.customer,p_actor_user_id:t.registrar,p_environment:'test',p_as_of:instant,
  }))
}

it.each<[string,string|null,string[]]>([
  ['Box 3','Gatan 7',['Gatan 7','Box 3']],
  ['BOX 4',null,['','BOX 4']],
  ['c/o Test','Gatan 7',['Gatan 7','','c/o Test']],
  ['Gatan 7','C/O Namn',['Gatan 7','','C/O Namn']],
  ['c/o Test','Box 99',['','Box 99','c/o Test']],
  ['c/oTest',null,['','','c/oTest']],
  ['Boxvägen 2',null,['Boxvägen 2']],
  ['Boxen 3','Box 4',['Boxen 3','Box 4']],
  ['','Gatan 7',['Gatan 7']],
])('lägger %s och %s i rätt del av adressen',async (first,second,expected) => {
  await address(first,second)
  expect(await basis()).toMatchObject({status:'authorized',sourceKind:'registered_customer_address',
    endUserMasterdata:{streetParts:expected}})
})

it.each([['Box 1','box 2'],['c/o Test','C/O Namn'],['Gatan 1','Torget 2']])(
  'håller tvetydiga rader %s och %s även om ett annat underlag finns',async (first,second) => {
    await approvedBrp(db,A)
    const source = await must(archiveContractSource(db,A,'masterdata_declaration',masterdataClaims))
    expect(await must(reviewContractSource(db,A,source))).toMatchObject({status:'authorized'})
    await address(first,second)
    expect(await basis()).toMatchObject({status:'held',missing:['registered_address_parts_ambiguous']})
  })

it('stoppar tom c/o och bevarar ett helnamn som har fler delar än delnamnen',async () => {
  await address('c/o','Gatan 4')
  expect(await basis()).toMatchObject({status:'held',missing:['registered_address_parts_invalid']})
  await seed(db,`update customers set first_name='Syntetisk',last_name='Kund',full_name='Syntetisk Test Kund'
    where id='${A.customer}'; update customer_addresses set street_1='c/o Test' where customer_id='${A.customer}'`)
  expect((await basis()).endUserMasterdata?.nameParts).toEqual(['Syntetisk Test Kund'])
})

it('använder egna namnkolumner och lämnar ett ospecificerat helt namn intakt',async () => {
  await address('Gatan 1',null)
  await seed(db,`update customers set first_name='Syntetisk',last_name='Kund' where id='${A.customer}'`)
  const before = await basis()
  expect(before.endUserMasterdata?.nameParts).toEqual(['Kund','Syntetisk'])
  await seed(db,`update customers set first_name=null,last_name=null where id='${A.customer}'`)
  const after = await basis()
  expect(after.endUserMasterdata?.nameParts).toEqual(['Syntetisk Kund'])
  expect(after.sourceDigest).not.toBe(before.sourceDigest)
  const saved = await db.query("select basis#>'{endUserMasterdata,nameParts}' as name from gridex_customer_masterdata.preparations where id=$1",[before.sourceContextId])
  expect(saved.rows).toEqual([{name:['Kund','Syntetisk']}])
})

it('skiljer bolag och behåller den ordagranna adressen i framtida signerade uppgifter',async () => {
  await approvedBrp(db,A)
  const at = marketMidnight(stockholmDay(14))
  const literal = ['Box 90','Avtalsgatan 1']
  const claims = {...masterdataClaims,validFrom:at,endUserMasterdata:{...masterdataClaims.endUserMasterdata,streetParts:literal}}
  const source = await must(archiveContractSource(db,A,'masterdata_declaration',claims))
  expect(await must(reviewContractSource(db,A,source))).toMatchObject({status:'authorized'})
  const before = await basis(A,at)
  expect(before).toMatchObject({status:'authorized',sourceKind:'signed_contract_masterdata',endUserMasterdata:{streetParts:literal}})
  await address('Box 1','Gatan 1')
  await address('Box 2',null,B)
  expect((await basis()).endUserMasterdata?.streetParts).toEqual(['Gatan 1','Box 1'])
  expect((await basis(B)).endUserMasterdata?.streetParts).toEqual(['','Box 2'])
  expect(await basis(A,at)).toMatchObject({sourceDigest:before.sourceDigest,endUserMasterdata:{streetParts:literal}})
})
