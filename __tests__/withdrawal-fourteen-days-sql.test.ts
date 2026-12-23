// masterplan: G2-ANGERFUNKTION, F005
// Samlad åtgärdsplan 2026-12-19 §8.1 (ägarbeslut 1 och kö e): the forward
// migration 20261231170000_withdrawal_fourteen_days_early_start.sql on the real
// current DDL (supabase/schema.sql) in PGlite.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/emailTemplates'
import {
  PORTAL_WITHDRAWAL_FOLLOW_UPS, createPortalWithdrawalDb, fixtureId as id, seedCompany, seedContract, seedCustomer,
} from './portal-withdrawal-fixture'

type Row = Record<string, unknown>
const A = id(1), B = id(2), consumer = id(10), soleTrader = id(11), company = id(12), association = id(13), noNumber = id(14), foreign = id(15)
const actor = id(40)

async function seedTenants(db: PGlite) {
  await seedCompany(db, A)
  await seedCompany(db, B, 'Annat elbolag')
  await seedCustomer(db, { id: consumer, companyId: A })
  await seedCustomer(db, { id: soleTrader, companyId: A, type: 'business', name: 'Anna Firma', orgNumber: '19800101-1234' })
  await seedCustomer(db, { id: company, companyId: A, type: 'business', name: 'Anna AB', orgNumber: '556677-8899' })
  await seedCustomer(db, { id: association, companyId: A, type: 'association', name: 'Föreningen', orgNumber: '802400-1234' })
  await seedCustomer(db, { id: noNumber, companyId: A, type: 'business', name: 'Okänt bolag' })
  // A sole trader in another company: never read for company A's contracts.
  await seedCustomer(db, { id: foreign, companyId: B, type: 'business', name: 'Bertil Firma', orgNumber: '19800101-1234' })
}

function portalDetails(receivedAt: string): Row {
  return {
    receiptReference: 'ANGER-ABCDEF12', channel: 'portal', receivedAt, receivedOn: receivedAt.slice(0, 10),
    lastWithdrawalDay: '2026-12-21', deadlineBasis: 'signing_time', withinDeadline: true, earlyStartRequested: false, actualSupplyStarted: false,
  }
}

const registerPortal = (db: PGlite, contract: string, receivedAt = '2026-12-10T09:00:00Z') => db.query<{ result: Row }>(
  `SELECT public.gridex_register_portal_withdrawal_v1($1, $2, $3, $4, $5, $6, 'Lag (2005:59) 2 kap. 10 a §') result`,
  [A, consumer, contract, actor, receivedAt, JSON.stringify(portalDetails(receivedAt))])

describe('the parallel migrations: a portal withdrawal is accepted again', () => {
  it('red without 20261231170000: 20261231160000 dropped the portal keys; green with it', async () => {
    const before = await createPortalWithdrawalDb({ followUps: false })
    await before.exec(fs.readFileSync(PORTAL_WITHDRAWAL_FOLLOW_UPS[0], 'utf8'))
    await seedTenants(before)
    await seedContract(before, { id: id(100), companyId: A, customerId: consumer, signedAt: '2026-12-05T10:00:00Z' })
    await expect(registerPortal(before, id(100))).rejects.toThrow(/customer_legal_details_not_minimal/)
    await before.close()

    const after = await createPortalWithdrawalDb()
    await seedTenants(after)
    await seedContract(after, { id: id(100), companyId: A, customerId: consumer, signedAt: '2026-12-05T10:00:00Z' })
    const { result } = (await registerPortal(after, id(100))).rows[0]
    expect(result).toMatchObject({ existing: false, details: { receivedOn: '2026-12-10', deadlineBasis: 'signing_time' } })
    // The dynamic-price consent keys from 20261231160000 are kept.
    const keys = (await after.query<{ keys: string[] }>(`SELECT public.gridex_customer_legal_allowed_keys_v1('dynamic_price_consent') keys`)).rows[0].keys
    expect(keys).toEqual(expect.arrayContaining(['riskInformationVersion', 'channel', 'offerVersion', 'attemptId']))
    await after.close()
  })

  it('keeps the preliminary billing segment keys and identity of 20261220000300: two watches of one day', async () => {
    const db = await createPortalWithdrawalDb()
    await seedTenants(db)
    const keys = (await db.query<{ keys: string[] }>(`SELECT public.gridex_customer_legal_allowed_keys_v1('preliminary_billing_watch') keys`)).rows[0].keys
    expect(keys).toEqual(['firstPreliminaryPeriodStart', 'reductionPercent', 'watchStart', 'watchEnd', 'supplyPeriodId'])
    const watch = (details: Row) => db.query(`INSERT INTO customer_legal_records (company_id, customer_id, kind, occurred_on, details, legal_basis)
      VALUES ($1, $2, 'preliminary_billing_watch', '2027-01-01', $3, 'synthetic')`, [A, consumer, JSON.stringify(details)])
    const segment = { supplyPeriodId: id(300), watchStart: '2026-12-31T23:00:00.000000Z', watchEnd: '2027-01-15T23:00:00.000000Z' }
    await watch(segment)
    await watch({ ...segment, supplyPeriodId: id(301) })
    await expect(watch(segment)).rejects.toThrow(/customer_legal_records_identity_v2_uidx/)
    await db.close()
  })
})

describe('owner decision 1: 14 days from signing for consumers and sole traders', () => {
  let db: PGlite
  let n = 200
  beforeAll(async () => { db = await createPortalWithdrawalDb(); await seedTenants(db) })
  afterAll(async () => { await db.close() })

  async function signedDeadline(input: { customerId: string; companyId?: string; distance?: boolean; deadlineAt?: string | null }) {
    const contract = id(n++)
    await seedContract(db, { id: contract, companyId: input.companyId ?? A, customerId: input.customerId, status: 'pending_signature', signedAt: null,
      distance: input.distance ?? true })
    if (input.deadlineAt) await db.query(`UPDATE customer_contracts SET withdrawal_deadline_at = $2 WHERE id = $1`, [contract, input.deadlineAt])
    await db.query(`UPDATE customer_contracts SET status = 'signed', signed_at = '2026-12-05T10:00:00Z' WHERE id = $1`, [contract])
    const row = (await db.query<{ at: string | null }>(`SELECT to_char(withdrawal_deadline_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') at
      FROM customer_contracts WHERE id = $1`, [contract])).rows[0]
    return row.at
  }

  it('signing stores the end of Swedish day 14 for a consumer and a sole trader', async () => {
    expect(await signedDeadline({ customerId: consumer })).toBe('2026-12-19T22:59:59.999999')
    expect(await signedDeadline({ customerId: soleTrader })).toBe('2026-12-19T22:59:59.999999')
  })

  it('an aktiebolag, a förening, a business without a readable number and a non-distance contract get none', async () => {
    for (const customerId of [company, association, noNumber]) expect(await signedDeadline({ customerId })).toBeNull()
    expect(await signedDeadline({ customerId: soleTrader, distance: false })).toBeNull()
  })

  it('a stored deadline is never moved, and a later signing time update does not move it', async () => {
    expect(await signedDeadline({ customerId: soleTrader, deadlineAt: '2026-12-20T22:59:59Z' })).toBe('2026-12-20T22:59:59.000000')
    const contract = id(n - 1)
    await db.query(`UPDATE customer_contracts SET signed_at = '2026-12-01T10:00:00Z' WHERE id = $1`, [contract])
    expect((await db.query<{ at: string }>(`SELECT to_char(withdrawal_deadline_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') at FROM customer_contracts WHERE id = $1`,
      [contract])).rows[0].at).toBe('2026-12-20')
  })

  it('tenant isolation: a contract in company A pointing at a customer of company B gets no deadline', async () => {
    expect(await signedDeadline({ customerId: foreign, companyId: A })).toBeNull()
    expect(await signedDeadline({ customerId: foreign, companyId: B })).toBe('2026-12-19T22:59:59.999999')
  })

  it('the SQL rule says who holds the right', async () => {
    const right = async (type: string, org: string | null) => (await db.query<{ r: string | null }>(
      `SELECT public.gridex_customer_withdrawal_right_v1($1, $2, '2026-12-19') r`, [type, org])).rows[0].r
    expect(await right('private', null)).toBe('consumer')
    expect(await right('business', '800101-1234')).toBe('sole_trader')
    expect(await right('business', '556677-8899')).toBeNull()
    expect(await right('business', null)).toBeNull()
    expect(await right('association', '800101-1234')).toBeNull()
  })
})

describe('queue e: staff registration does not open a second withdrawal case', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await createPortalWithdrawalDb()
    await seedTenants(db)
    await seedContract(db, { id: id(300), companyId: A, customerId: consumer, signedAt: '2026-12-05T10:00:00Z' })
    await seedContract(db, { id: id(301), companyId: A, customerId: consumer, signedAt: '2026-12-05T10:00:00Z' })
  })
  afterAll(async () => { await db.close() })

  const staffCase = (contract: string, companyId = A, customerId = consumer) => db.query(
    `INSERT INTO customer_cases (company_id, customer_id, customer_contract_id, case_type, title, source)
     VALUES ($1, $2, $3, 'withdrawal', 'Ånger', 'customer_card_contract_withdrawal_v1')`, [companyId, customerId, contract])

  it('with an open portal case the staff case is refused; another contract is unaffected', async () => {
    await registerPortal(db, id(300))
    expect((await db.query(`SELECT 1 FROM customer_cases WHERE customer_contract_id = $1 AND case_type = 'withdrawal'`, [id(300)])).rows).toHaveLength(1)
    await expect(staffCase(id(300))).rejects.toThrow(/contract_withdrawal_case_already_open/)
    await expect(staffCase(id(301))).resolves.toBeDefined()
  })

  it('a resolved case does not block, and another company is never counted', async () => {
    await db.query(`UPDATE customer_cases SET status = 'resolved' WHERE customer_contract_id = $1`, [id(300)])
    await expect(staffCase(id(300))).resolves.toBeDefined()
    await seedContract(db, { id: id(302), companyId: B, customerId: foreign, signedAt: '2026-12-05T10:00:00Z' })
    // An open case for B's contract with A's id would be a cross-tenant row; B's own open case blocks only B.
    await expect(staffCase(id(302), B, foreign)).resolves.toBeDefined()
    await expect(staffCase(id(302), B, foreign)).rejects.toThrow(/contract_withdrawal_case_already_open/)
  })
})

describe('queue d: stored default templates', () => {
  it('a row that is exactly an old default gets the new text; an edited row is kept', async () => {
    const migration = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261231170000_withdrawal_fourteen_days_early_start.sql'), 'utf8')
    const [, oldHtml, oldText] = migration.match(/AND \(\(t\.body_html = \$tpl\$(.*?)\$tpl\$ AND t\.body_text IS NOT DISTINCT FROM \$tpl\$(.*?)\$tpl\$/)!
    const db = await createPortalWithdrawalDb({ migrate: false })
    await seedTenants(db)
    await db.query(`INSERT INTO company_email_templates (company_id, template_key, name, subject, body_html, body_text) VALUES
      ($1, 'contract.confirmation_sent', 'Bekräftelse', 'Avtal', $2, $4),
      ($3, 'contract.confirmation_sent', 'Bekräftelse', 'Avtal', '<p>Egen text {{offer_reference}}</p>', 'Egen')`, [A, oldHtml, B, oldText])
    await db.exec(migration.replace(/^[\s\S]*?(?=UPDATE public\.company_email_templates)/, ''))
    const rows = (await db.query<{ company_id: string; body_html: string }>(`SELECT company_id, body_html FROM company_email_templates ORDER BY company_id`)).rows
    const confirmation = DEFAULT_EMAIL_TEMPLATES.find(t => t.template_key === 'contract.confirmation_sent')!
    expect(oldHtml).toContain('Referens:')
    expect(rows[0].body_html).toBe(confirmation.body_html)
    expect(rows[0].body_html).toContain('Villkor och information:')
    expect(rows[0].body_html).not.toContain('Referens:')
    expect(rows[1].body_html).toBe('<p>Egen text {{offer_reference}}</p>')
    await db.close()
  })
})
