// finding: GDPR-ANON-01 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// gridex_anonymize_customer_v1 lämnade customer_portal_identities.email kvar och
// föll på NOT NULL (customer_portal_accounts.verified_identity_snapshot) för
// varje kund med portalkonto. Framåtmigrationen 20261203020000 rättar detta
// utan att ändra grindarna (tjänsteroll, tenant, legal hold, lagringstid).
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ANONYMIZE_FIX, asServiceRole, createGdprDatabase } from './helpers/gdprErasureDatabase'

const id = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), customer = id(3), otherCustomer = id(4), actor = id(5)

let db: PGlite

async function seedCustomer(companyId: string, customerId: string, number: string) {
  await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, first_name, last_name, customer_type,
      personal_number, email, invoice_email, phone, billing_street, billing_postal_code, billing_city, status, archived_at, created_at,
      metadata, archive_reason, lifecycle_status_reason)
    values($1, $2, $3, 'Anna Andersson', 'Anna Andersson', 'Anna', 'Andersson', 'private', '19121212-1212', 'anna@example.test',
      'faktura@example.test', '0701234567', 'Gatan 1', '11122', 'Stockholm', 'archived', '2012-03-01', '2010-01-01',
      '{"intake":{"name":"Anna Andersson"}}', 'Flyttade till Gatan 2', 'Kunden ringde')`, [customerId, companyId, number])
  await db.query(`insert into public.customer_contacts(company_id, customer_id, type, name, email, phone, metadata)
    values($1, $2, 'primary', 'Anna Andersson', 'anna@example.test', '0701234567', '{"note":"Anna"}')`, [companyId, customerId])
  await db.query(`insert into public.customer_addresses(company_id, customer_id, type, street_1, postal_code, city, metadata)
    values($1, $2, 'billing', 'Gatan 1', '11122', 'Stockholm', '{"raw":"Gatan 1"}')`, [companyId, customerId])
  await db.query(`insert into public.customer_portal_accounts(company_id, customer_id, email, user_email, match_method, verified_identity_snapshot, metadata)
    values($1, $2, 'anna@example.test', 'anna@example.test', 'gridex_web_auth_user_auto_link', '{"personal_number":"19121212-1212"}', '{"name":"Anna"}')`, [companyId, customerId])
  await db.query(`insert into public.customer_portal_identities(company_id, customer_id, email, verified_identifier_hash, status, metadata)
    values($1, $2, 'anna@example.test', 'abc123', 'active', '{"name":"Anna"}')`, [companyId, customerId])
  await db.query(`insert into public.customer_internal_notes(company_id, customer_id, body, note, metadata)
    values($1, $2, 'Anna ringde om flytten', 'Anna Andersson', '{"phone":"0701234567"}')`, [companyId, customerId])
}

async function anonymize(companyId = company, customerId = customer) {
  const { rows } = await db.query<{ result: Record<string, unknown> }>(
    'select public.gridex_anonymize_customer_v1($1, $2, $3) as result', [companyId, customerId, actor])
  return rows[0].result
}

beforeEach(async () => {
  db = await createGdprDatabase({ forwards: [ANONYMIZE_FIX] })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await seedCustomer(company, customer, 'AN-1')
  await seedCustomer(otherCompany, otherCustomer, 'AN-2')
  await db.exec(asServiceRole)
}, 60_000)
afterEach(async () => { await db?.close() })

describe('gridex_anonymize_customer_v1 (GDPR-ANON-01)', () => {
  it('anonymiserar en kund med portalkonto och tömmer portalidentitetens e-post', async () => {
    await expect(anonymize()).resolves.toMatchObject({ already_anonymized: false })

    const identity = await db.query(`select email, verified_identifier_hash, status, metadata from public.customer_portal_identities where customer_id = $1`, [customer])
    expect(identity.rows).toEqual([{ email: null, verified_identifier_hash: null, status: 'disabled', metadata: {} }])
    const account = await db.query(`select email, user_email, verified_identity_snapshot, metadata, is_active from public.customer_portal_accounts where customer_id = $1`, [customer])
    expect(account.rows).toEqual([{ email: null, user_email: null, verified_identity_snapshot: {}, metadata: {}, is_active: false }])
  })

  it('tömmer fri text och metadata som tidigare lämnades kvar', async () => {
    await anonymize()
    const c = await db.query(`select metadata, archive_reason, lifecycle_status_reason, full_name, personal_number, email, invoice_email, phone
      from public.customers where id = $1`, [customer])
    expect(c.rows[0]).toEqual({ metadata: {}, archive_reason: null, lifecycle_status_reason: null, full_name: 'Anonymiserad kund',
      personal_number: null, email: null, invoice_email: null, phone: null })
    const note = await db.query(`select body, note, metadata from public.customer_internal_notes where customer_id = $1`, [customer])
    expect(note.rows).toEqual([{ body: '[Anteckning borttagen vid anonymisering]', note: null, metadata: {} }])
    const contact = await db.query(`select name, email, phone, metadata from public.customer_contacts where customer_id = $1`, [customer])
    expect(contact.rows).toEqual([{ name: null, email: null, phone: null, metadata: {} }])
    const address = await db.query(`select street_1, postal_code, city, metadata, is_active from public.customer_addresses where customer_id = $1`, [customer])
    expect(address.rows).toEqual([{ street_1: null, postal_code: null, city: null, metadata: {}, is_active: false }])
  })

  it('rör inte ett annat bolags kund (tenant-isolering)', async () => {
    await anonymize()
    const other = await db.query(`select c.email, c.metadata, i.email as identity_email, n.note
      from public.customers c join public.customer_portal_identities i on i.customer_id = c.id
      join public.customer_internal_notes n on n.customer_id = c.id where c.id = $1`, [otherCustomer])
    expect(other.rows).toEqual([{ email: 'anna@example.test', metadata: { intake: { name: 'Anna Andersson' } },
      identity_email: 'anna@example.test', note: 'Anna Andersson' }])
    await expect(anonymize(company, otherCustomer)).rejects.toMatchObject({ code: 'P0002', message: 'customer_not_found_for_tenant' })
  })

  it('är idempotent och skriver en revisionsrad utan raderade värden', async () => {
    await anonymize()
    await expect(anonymize()).resolves.toMatchObject({ already_anonymized: true })
    const audit = await db.query<{ action: string; metadata: unknown }>(`select action, metadata from public.audit_logs where entity_id = $1`, [customer])
    expect(audit.rows.map((row) => row.action)).toEqual(['customer.anonymized'])
    expect(JSON.stringify(audit.rows)).not.toContain('anna@example.test')
  })

  it('skrubbar om en anonymiserad kund vars personuppgifter kommit tillbaka (återställd rad)', async () => {
    await anonymize()
    const { rows: [before] } = await db.query<{ anonymized_at: string }>('select anonymized_at from public.customers where id = $1', [customer])
    await db.query(`update public.customers set email = 'anna@example.test', personal_number = '19121212-1212' where id = $1`, [customer])
    await db.query(`update public.customer_portal_identities set email = 'anna@example.test', status = 'active' where customer_id = $1`, [customer])

    await expect(anonymize()).resolves.toMatchObject({ already_anonymized: false, rescrubbed: true })
    const after = await db.query('select anonymized_at, email, personal_number from public.customers where id = $1', [customer])
    expect(after.rows).toEqual([{ anonymized_at: before.anonymized_at, email: null, personal_number: null }])
    const identity = await db.query('select email, status from public.customer_portal_identities where customer_id = $1', [customer])
    expect(identity.rows).toEqual([{ email: null, status: 'disabled' }])
  })

  it('behåller grindarna: tjänsteroll, legal hold, lagringstid och aktiv kund', async () => {
    await db.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    await expect(anonymize()).rejects.toMatchObject({ code: '42501' })
    await db.exec(asServiceRole)

    await db.query(`update public.customers set legal_hold = true, legal_hold_reason = 'Tvist' where id = $1`, [customer])
    await expect(anonymize()).rejects.toMatchObject({ message: 'customer_anonymize_legal_hold' })
    await db.query(`update public.customers set legal_hold = false, archived_at = now() where id = $1`, [customer])
    await expect(anonymize()).rejects.toMatchObject({ message: 'customer_anonymize_retention_period_active' })
    await db.query(`update public.customers set archived_at = '2012-03-01', status = 'active' where id = $1`, [customer])
    await expect(anonymize()).rejects.toMatchObject({ message: 'customer_anonymize_customer_still_active' })

    const untouched = await db.query('select email, anonymized_at from public.customers where id = $1', [customer])
    expect(untouched.rows).toEqual([{ email: 'anna@example.test', anonymized_at: null }])
  })
})
