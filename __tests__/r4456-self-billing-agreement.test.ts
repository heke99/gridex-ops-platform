// r4456: NY.65, NY.67, PB.08, PF.02, PF.18
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const admin = id(80)
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1, 3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) },
    ['billing_underlay.write','customers.read'])
  await db.exec(`set session_replication_role=replica;
    insert into auth.users(id,email_confirmed_at) values ('${admin}',now());
    insert into user_profiles(id,user_status) values ('${admin}','active');
    insert into admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);
    set session_replication_role=origin;`)
  for (const n of [1, 2, 3, 5]) await db.query('insert into public.customers(id,company_id,customer_number) values($1,$2,$3)',
    [id(n+20),id(n === 5 ? 1 : n),'K-' + n])
  await applyForwardMigration(db, '20261229100000_ediel_production_company_settings')
  await applyForwardMigration(db, '20270120400000_production_self_billing_agreement')
}, 300_000)
afterAll(async () => db?.close())

type Data = Record<string, unknown>
const call = async <T = string>(sql: string, params: unknown[]) => (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0].r
const terms = { termsText: 'Syntetiska villkor', approvalMethod: 'silent', approvalInstructions: 'Beskrivning A',
  objectionFrom: 'issuedOn', objectionDays: 11, objectionInstructions: 'Kontakta bolaget' }
const setup = (n: number, patch: Data = {}, actor = admin) => call('ediel_save_self_billing_settings_v1($1,$2,$3)', [id(n), actor, JSON.stringify({ ...terms, ...patch })])
const read = (n: number, c = n, actor = id(n+10)) => call<Data>('ediel_read_self_billing_v1($1,$2,$3)', [id(n), actor, id(c+20)])
const decision = { choice: 'accepted', agreedOn: '2026-01-01', evidenceReference: 'Testunderlag A',
  electronicConsent: false, prefix: 'TEST', firstNumber: 7 }
const record = (n: number, input: Data, c = n, actor = id(n+10)) => call('ediel_record_self_billing_agreement_v1($1,$2,$3,$4)',
  [id(n), actor, id(c+20), JSON.stringify(input)])
const agreement = (n: number, day = '2026-02-01') => call<Data|null>('gridex_production_settings.self_billing_agreement_v1($1,$2,$3)', [id(n),id(n+20),day])

it('kräver avtal och uttrycklig invändningsfrist i rätt bolag', async () => {
  await expect(setup(1, {}, id(11))).rejects.toThrow('self_billing_forbidden')
  for (const field of Object.keys(terms)) await expect(setup(1, { [field]: null })).rejects.toThrow('self_billing_settings_invalid')
  expect(await agreement(1)).toBeNull()
  for (const n of [1,2,3]) {
    const settingsId = await setup(n, { objectionDays: n+3 })
    expect(await agreement(n)).toBeNull()
    await record(n, { ...decision, settingsId })
    expect(await agreement(n, '2025-12-31')).toBeNull()
    expect(await agreement(n)).toMatchObject({ companyId: id(n), customerId: id(n+20), settingsId,
      objectionDays: n+3, electronicConsent: false, prefix: 'TEST', firstNumber: 7 })
    expect(await read(n)).toMatchObject({ settings: { id: settingsId }, agreement: { choice: 'accepted', electronicConsent: false },
      series: { prefix: 'TEST', firstNumber: 7, used: false } })
  }
}, 60_000)

it('stoppar andra bolag, lösa bevis, oklart elektroniskt medgivande och dubbla prefix', async () => {
  const settingsId = await setup(1)
  await expect(read(1, 2)).rejects.toThrow('self_billing_customer_invalid')
  await expect(read(1, 1, id(12))).rejects.toThrow('self_billing_forbidden')
  await expect(record(1, { ...decision, settingsId }, 2)).rejects.toThrow('self_billing_customer_invalid')
  await expect(record(2, { ...decision, settingsId })).rejects.toThrow('self_billing_settings_invalid')
  for (const field of ['electronicConsent','evidenceReference','agreedOn','prefix','firstNumber'])
    await expect(record(1, { ...decision, settingsId, [field]: null })).rejects.toThrow('self_billing_agreement_invalid')
  await expect(record(1, { ...decision, settingsId, customerId: id(22) })).rejects.toThrow('self_billing_agreement_invalid')
  await record(1, { ...decision, settingsId })
  await expect(record(1, { ...decision, settingsId }, 5)).rejects.toThrow('self_billing_prefix_taken')
  expect(await record(1, { ...decision, settingsId, prefix: 'SECOND' }, 5)).toBeTruthy()
}, 60_000)

it('låser en använd serie, bevarar tidigare avtal och stoppar nya handlingar vid återkallelse', async () => {
  const settingsId = await setup(3, { approvalMethod: 'explicit', objectionFrom: null, objectionDays: null, objectionInstructions: null })
  await record(3, { ...decision, settingsId, prefix: 'NEW', electronicConsent: true })
  await db.query('update gridex_production_settings.self_billing_series set next_number=next_number+1 where company_id=$1 and customer_id=$2', [id(3),id(23)])
  await setup(3)
  expect(await agreement(3)).toMatchObject({ settingsId, electronicConsent: true, approvalMethod: 'explicit' })
  const updated = await setup(3)
  for (const patch of [{ prefix: 'RESET' }, { firstNumber: 1 }])
    await expect(record(3, { ...decision, settingsId: updated, prefix: 'NEW', ...patch })).rejects.toThrow('self_billing_series_frozen')
  await record(3, { ...decision, settingsId: updated, prefix: 'NEW' })
  expect(await read(3)).toMatchObject({ series: { prefix: 'NEW', firstNumber: 7, used: true } })
  await record(3, { choice: 'revoked', evidenceReference: 'Test B', agreedOn: '2026-01-03' })
  expect(await agreement(3)).toBeNull()
  // 20270120400006 preserves the terms in force on the requested historical day.
  expect(await agreement(3, '2026-01-02')).toMatchObject({ settingsId: updated, prefix: 'NEW', firstNumber: 7, electronicConsent: false })
  expect(await agreement(3, '2026-01-03')).toBeNull()
  await record(2, { choice: 'own_invoice', evidenceReference: 'Test C', agreedOn: '2026-01-04' })
  expect(await agreement(2)).toBeNull()
  expect(await read(2)).toMatchObject({ agreement: { choice: 'own_invoice' } })
}, 60_000)

it('stänger både läsning och registrering när kunden har skyddad identitet', async () => {
  await db.exec(`set session_replication_role=replica;
    insert into public.customer_protected_identities(company_id,customer_id) values ('${id(1)}','${id(25)}');
    set session_replication_role=origin;`)
  await expect(read(1, 5)).rejects.toThrow('self_billing_forbidden')
  await expect(record(1, { choice: 'own_invoice', agreedOn: '2026-02-01', evidenceReference: 'Test' }, 5)).rejects.toThrow('self_billing_forbidden')
})
