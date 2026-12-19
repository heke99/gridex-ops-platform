// Samlad åtgärdsplan 2026-12-19, plan 4.3 punkt 4.5 (unique external customer id
// per company, 20261219452000) and the read-only reports for 4.2/4.5
// (scripts/sql/customer-*.sql). Real customers DDL from supabase/schema.sql in
// PGlite; two companies, synthetic ids and identities, no personal data.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMatchReviewDatabase, syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'

type Row = Record<string, unknown>

const MIGRATION = '20261219452000_customers_external_customer_id_unique.sql'
const COMPANY = '00000000-0000-4000-8000-0000000452a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000452b0'
const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), 'utf8')
const migration = () => read(path.join('supabase', 'migrations', MIGRATION))

let db: PGlite
let sequence = 0

async function insertCustomer(company: string, fields: Row = {}): Promise<string> {
  sequence += 1
  const result = await db.query<{ id: string }>(`INSERT INTO public.customers(company_id, status, customer_type, full_name, customer_number, external_customer_id, personal_number)
    VALUES ($1, 'active', 'private', 'Syntetisk Kund', $2, $3, $4) RETURNING id`,
  [company, `X-${sequence}`, fields.external_customer_id ?? null, fields.personal_number ?? null])
  return result.rows[0].id
}

/** Runs a report file the way psql would, collecting every SELECT result. */
async function report(file: string): Promise<Row[][]> {
  const results = await db.exec(read(file))
  return results.filter((result) => result.fields.length > 0).map((result) => result.rows as Row[])
}

beforeEach(async () => {
  db = await createMatchReviewDatabase({ withDecisionMigration: false })
  const schema = read(path.join('supabase', 'schema.sql'))
  const anomalies = schema.match(/CREATE TABLE public\.data_attribution_anomalies \([\s\S]*?\n\);/)
  expect(anomalies).toBeTruthy()
  await db.exec(anomalies![0])
  await db.query(`INSERT INTO public.companies(id, name, slug, status) VALUES ($1, 'Ext A', 'ext-a', 'active'), ($2, 'Ext B', 'ext-b', 'active')`, [COMPANY, OTHER_COMPANY])
}, 60000)

afterEach(async () => { await db?.close() })

describe('unique external customer id per company (4.5)', () => {
  it('stops with a clear message while a company has duplicates, and changes nothing', async () => {
    const first = await insertCustomer(COMPANY, { external_customer_id: 'EXT-1' })
    const second = await insertCustomer(COMPANY, { external_customer_id: 'EXT-1' })
    const before = (await db.query('SELECT id, external_customer_id FROM public.customers ORDER BY id')).rows

    await expect(db.exec(migration())).rejects.toMatchObject({
      message: `customers_external_customer_id_duplicates_found: 1 external ids are used by 2 customers (companies: ${COMPANY})`,
    })
    await db.exec('ROLLBACK')

    expect((await db.query('SELECT id, external_customer_id FROM public.customers ORDER BY id')).rows).toEqual(before)
    expect((await db.query(`SELECT to_regclass('public.customers_company_external_customer_id_uidx') idx`)).rows).toEqual([{ idx: null }])
    expect([first, second]).toHaveLength(2)
  })

  it('allows the same external id in two companies and blank ids, and refuses a duplicate afterwards', async () => {
    await insertCustomer(COMPANY, { external_customer_id: 'EXT-2' })
    await insertCustomer(OTHER_COMPANY, { external_customer_id: 'EXT-2' })
    await insertCustomer(COMPANY, { external_customer_id: '' })
    await insertCustomer(COMPANY, { external_customer_id: '' })
    await insertCustomer(COMPANY)
    await insertCustomer(COMPANY)

    await db.exec(migration())

    await expect(insertCustomer(COMPANY, { external_customer_id: 'EXT-2' }))
      .rejects.toMatchObject({ message: expect.stringContaining('customers_company_external_customer_id_uidx') })
    await expect(insertCustomer(OTHER_COMPANY, { external_customer_id: 'EXT-3' })).resolves.toBeTruthy()
    await expect(insertCustomer(COMPANY, { external_customer_id: '  ' })).resolves.toBeTruthy()
  })
})

describe('read-only duplicate finder for the coordinator', () => {
  it('lists exact and near duplicates per company and writes nothing', async () => {
    const a = await insertCustomer(COMPANY, { external_customer_id: 'EXT-9' })
    const b = await insertCustomer(COMPANY, { external_customer_id: 'EXT-9' })
    const c = await insertCustomer(COMPANY, { external_customer_id: ' ext-9' })
    await insertCustomer(OTHER_COMPANY, { external_customer_id: 'EXT-9' })

    const [exact, near] = await report('scripts/sql/customer-external-id-duplicates.sql')

    expect(exact).toEqual([expect.objectContaining({ finding: 'exact_duplicate', company_id: COMPANY, external_customer_id: 'EXT-9', customer_count: 2 })])
    expect([...(exact[0].customer_ids as string[])].sort()).toEqual([a, b].sort())
    expect(near).toEqual([expect.objectContaining({ finding: 'near_duplicate', company_id: COMPANY, customer_count: 3, distinct_spellings: 2 })])
    expect(near[0].customer_ids).toContain(c)
  })

  it('runs in a read-only transaction', () => {
    const sql = read('scripts/sql/customer-external-id-duplicates.sql')
    expect(sql).toMatch(/BEGIN TRANSACTION READ ONLY;/)
    expect(sql.trim().endsWith('ROLLBACK;')).toBe(true)
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/)
  })
})

describe('read-only legal identity key report (4.2)', () => {
  it('reports one identity stored twice in different formats and missing keys, per company', async () => {
    const twelve = syntheticPersonnummer('19660606', '161')
    const kept = await insertCustomer(COMPANY, { personal_number: twelve })
    // A listed duplicate in the 10-digit format: the backfill left it without a key.
    await db.exec('ALTER TABLE public.customers DISABLE TRIGGER customers_legal_identity_key_tg')
    const duplicate = await insertCustomer(COMPANY, { personal_number: twelve.slice(2) })
    const invalid = await insertCustomer(COMPANY, { personal_number: '123' })
    await db.exec('ALTER TABLE public.customers ENABLE TRIGGER customers_legal_identity_key_tg')
    await db.query(`INSERT INTO public.data_attribution_anomalies(company_id, anomaly_kind, source_table, source_row_id, details)
      VALUES ($1, 'customer_identity_duplicate', 'customers', $2, jsonb_build_object('duplicate_of_customer_id', $3::text))`, [COMPANY, duplicate, kept])
    await insertCustomer(OTHER_COMPANY, { personal_number: twelve })

    const [missing, same, stale] = await report('scripts/sql/customer-legal-identity-key-report.sql')

    expect(missing).toEqual(expect.arrayContaining([
      expect.objectContaining({ finding: 'missing_key', company_id: COMPANY, reason: 'listed_duplicate', customer_count: 1, sample_customer_ids: [duplicate] }),
      expect.objectContaining({ finding: 'missing_key', company_id: COMPANY, reason: 'identity_format_or_date_invalid', customer_count: 1, sample_customer_ids: [invalid] }),
    ]))
    expect(same).toEqual([expect.objectContaining({ finding: 'same_identity_several_customers', company_id: COMPANY, customer_count: 2, without_key: 1 })])
    expect([...(same[0].customer_ids as string[])].sort()).toEqual([kept, duplicate].sort())
    expect(stale).toEqual([])
    const text = JSON.stringify([missing, same, stale])
    expect(text).not.toContain(twelve.replace('-', ''))
  })

  it('runs in a read-only transaction', () => {
    const sql = read('scripts/sql/customer-legal-identity-key-report.sql')
    expect(sql).toMatch(/BEGIN TRANSACTION READ ONLY;/)
    expect(sql.trim().endsWith('ROLLBACK;')).toBe(true)
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/)
  })
})
