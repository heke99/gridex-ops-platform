// r4456: NY.65, NY.67, PB.08, PF.18
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1, 3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) },
    ['billing_underlay.read','billing_underlay.write','customers.read'])
  for (const name of ['20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings',
    '20261229400000_ediel_customer_vat_status','20270120390000_production_compensation','20270120400000_production_self_billing_agreement',
    '20270120400001_production_self_billing_documents','20270120400003_self_billing_response','20270120400004_self_billing_card']) await applyForwardMigration(db, name)
  // Tidigare dokument med syntetiska ersättningsunderlag. Inga svar sätts upp i förväg.
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    for (const n of [1,2,3]) await tx.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${id(n+20)}','${id(n)}','K-${n}');
      insert into gridex_production_settings.compensation_statements
        (id,company_id,customer_id,metering_point_id,supply_period_id,period_month,created_by,basis,result,amount_ore,invoiceable,holds)
        values ('${id(n+30)}','${id(n)}','${id(n+20)}','${id(n+50)}','${id(n+60)}','2026-01','${id(n+10)}','{}','{}',100,true,'[]');
      insert into gridex_production_settings.self_billing_documents
        (id,company_id,customer_id,statement_id,sequence_number,number,kind,issued_on,document,agreement,created_by)
        values ('${id(n+40)}','${id(n)}','${id(n+20)}','${id(n+30)}',1,'K-1','invoice','2026-02-01','{}','{}','${id(n+10)}');`)
    await tx.exec(`insert into public.customer_protected_identities(company_id,customer_id) values ('${id(3)}','${id(23)}')`)
  })
}, 300_000)
afterAll(async () => db?.close())

const respond = async (n: number, patch: { customer?: number; document?: number; actor?: number; response?: string; evidence?: string; day?: string } = {}) =>
  (await db.query<{ id: string }>('select public.ediel_record_self_billing_response_v1($1,$2,$3,$4,$5,$6,$7) id', [
    id(n),id(patch.actor ?? n+10),id(patch.customer ?? n+20),id(patch.document ?? n+40),
    patch.response ?? 'objected',patch.day ?? '2026-02-05',patch.evidence ?? 'Syntetisk referens',
  ])).rows[0].id

it('registrerar bara verkliga besked, en gång, utan att förlora en tidigare invändning', async () => {
  const count = async () => (await db.query('select 1 from gridex_production_settings.self_billing_responses')).rows.length
  expect(await count()).toBe(0)
  const first = await respond(1)
  expect(await respond(1)).toBe(first)
  expect(await respond(2)).not.toBe(first)
  expect(await respond(1, { response: 'accepted', day: '2026-02-08', evidence: 'Svar två' })).not.toBe(first)
  expect(await respond(1)).toBe(first)
  expect(await count()).toBe(3)
  await expect(db.query('delete from gridex_production_settings.self_billing_responses where company_id=$1', [id(1)])).rejects.toThrow(/immutable/)
})

it('stoppar skyddad kund, fel bolag, fel dokument och obestyrkta svar', async () => {
  await expect(respond(3)).rejects.toThrow('self_billing_forbidden')
  for (const patch of [{ actor: 12 }, { customer: 22 }, { document: 42 }, { document: 77 },
    { day: '2026-01-31' }, { day: '2099-12-01' }, { evidence: ' ' }, { response: 'silent' }]) {
    await expect(respond(1, patch)).rejects.toThrow(/self_billing_/)
  }
})

it('visar endast kundens underlag, historiska dokument och mottagna besked', async () => {
  const card = async (n:number,actor=n+10,customer=n+20) =>
    (await db.query<{card:unknown}>('select public.ediel_self_billing_card_v1($1,$2,$3) card',[id(n),id(actor),id(customer)])).rows[0].card
  const response = await respond(2)
  expect(await card(2)).toMatchObject({
    statements:[{id:id(32),companyId:id(2),customerId:id(22),issued:true}],
    documents:[{}],responses:[{id:response,companyId:id(2),customerId:id(22),documentId:id(42),response:'objected'}],
  })
  await expect(card(2,11)).rejects.toThrow('self_billing_forbidden')
  await expect(card(1,11,22)).rejects.toThrow('self_billing_forbidden')
  await expect(card(3)).rejects.toThrow('self_billing_forbidden')
})
