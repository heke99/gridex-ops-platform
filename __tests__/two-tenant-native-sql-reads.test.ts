// Two-tenant matrix EDI-05 / ADM-10 / INV-15 with the REAL SQL functions.
// Route handlers and lib code are real; supabaseService runs the captured
// schema's functions in PGlite as service_role. The admin session guard is
// stubbed to return the acting admin and its selected company.
// - EDI-05: ediel_read_dsn_source_observations_v1 requires an active member
//   with communication.read in p_company_id AND an outbound message of that
//   company; a company B admin gets 403 for company A's message.
// - ADM-10: gridex_customer_erasure_ledger_export_v1 checks
//   customers.erasure.execute in p_company_id and exports only that company's
//   ledger; company B's export never contains company A's entry.
// - INV-15: gridex_read_invoice_correction_origin_v1 checks
//   billing_underlay.export in p_company_id and resolves the invoice by
//   (company_id, id); company B gets 404 for company A's invoice.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { nativeClient, seedTwoTenants, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `18000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const messageA = id(0xc1), observationA = id(0xc2), ledgerCustomerA = id(0xc3), ledgerCustomerB = id(0xd3)
const invoiceA = id(0xe1), underlayA = id(0xe2)

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  companyId: null as string | null,
  calls: [] as NativeCall[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: nativeClient(() => io.db, () => ({ role: 'service_role' }), io.calls),
}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => {
  const guard = () => ({ userId: io.userId, companyId: io.companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['communication.read', 'billing_underlay.export', 'customers.erasure.execute'] })
  return {
    ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
    requireAdminApiAccess: async () => ({ guard: guard() }),
    // Selected-company resolution (membership/operational state) is proven elsewhere; here it returns the session company.
    requireAdminOperationalCompany: async () => io.companyId,
  }
})
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminActionAccess: async () => ({ userId: io.userId, companyId: io.companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['customers.erasure.execute'] }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  assertUserCanOperateCompany: async (_userId: string, companyId: string) => companyId,
}))

let deliveryReports: typeof import('@/app/api/ediel/messages/[messageId]/delivery-reports/route').GET
let erasureLedger: typeof import('@/app/admin/gdpr/ledger/route').GET
let correctionPreparation: typeof import('@/app/api/internal/invoices/[id]/corrections/preparation/route').GET

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB },
    ['communication.read', 'billing_underlay.export', 'customers.erasure.execute'])
  await io.db.exec(`set session_replication_role = replica;
insert into public.ediel_messages(id, company_id, direction, message_family, message_code) values ('${messageA}', '${companyA}', 'outbound', 'PRODAT', 'Z13');
insert into gridex_ediel_transport.dsn_observations(id, inbound_email_message_id, company_id, environment, mailbox_id, message_id, attempt_id,
  lane, source_field, source_sha256, report, report_sha256, observed_at)
  values ('${observationA}', '${id(0xc4)}', '${companyA}', 'test', '${id(0xc5)}', '${messageA}', '${id(0xc6)}', 'generic_journal', 'raw_email',
  '${'a'.repeat(64)}', '{"transportCorrelation":"unverified","recipients":["company-a-recipient@example.test"]}', '${'b'.repeat(64)}', '2026-11-01T00:00:00Z');
insert into public.customer_erasure_ledger(company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by, source) values
  ('${companyA}', '${ledgerCustomerA}', '${id(0xc7)}', 'GDPR-20261101-AAAAAAAA', array['identity_master'], '2026-11-01T00:00:00Z', '${adminA}', 'execution'),
  ('${companyB}', '${ledgerCustomerB}', '${id(0xd7)}', 'GDPR-20261101-BBBBBBBB', array['identity_master'], '2026-11-01T00:00:00Z', '${adminB}', 'execution');
insert into public.customer_invoices(id, company_id, customer_id, status, invoice_number, invoice_reference, source_system, issued_at)
  values ('${invoiceA}', '${companyA}', '${ledgerCustomerA}', 'issued', 'COMPANY-A-1', 'COMPANY-A-1', 'invoice_group_v1', '2026-11-01T00:00:00Z');
insert into gridex_invoice_groups.drafts(company_id, customer_id, billing_month, provider, environment, invoice_id, intent)
  values ('${companyA}', '${ledgerCustomerA}', '2026-10', 'synthetic', 'test', '${invoiceA}', '{}');
insert into gridex_invoice_groups.issue_outcomes(company_id, invoice_id, review_hash, outcome, number, series_key, actor_user_id, effective_at, due_date, result)
  values ('${companyA}', '${invoiceA}', '${'c'.repeat(64)}', 'issued', 'COMPANY-A-1', 'synthetic', '${adminA}', '2026-11-01T00:00:00Z', '2026-11-30', '{}');
set session_replication_role = origin;`)
  ;({ GET: deliveryReports } = await import('@/app/api/ediel/messages/[messageId]/delivery-reports/route'))
  ;({ GET: erasureLedger } = await import('@/app/admin/gdpr/ledger/route'))
  ;({ GET: correctionPreparation } = await import('@/app/api/internal/invoices/[id]/corrections/preparation/route'))
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => { io.calls.length = 0 })
function actAs(userId: string, companyId: string | null) { io.userId = userId; io.companyId = companyId }

describe('EDI-05 ediel/messages/[messageId]/delivery-reports (native SQL)', () => {
  const read = () => deliveryReports(new NextRequest(`https://ops.example.test/api/ediel/messages/${messageA}/delivery-reports`),
    { params: Promise.resolve({ messageId: messageA }) })

  it('returns 403 and no observation to a company B admin for company A\'s message', async () => {
    actAs(adminB, companyB)
    const response = await read()
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain('company-a-recipient')
    expect(io.calls[0]).toMatchObject({ args: { p_company_id: companyB, p_actor_user_id: adminB, p_message_id: messageA } })
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501', message: 'ediel_dsn_actor_scope_invalid' })
  })

  it('refuses a company B admin in SQL when the guard wrongly names company A', async () => {
    actAs(adminB, companyA)
    expect((await read()).status).toBe(403)
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501', message: 'ediel_dsn_actor_scope_invalid' })
  })

  it('returns the observation to a company A admin (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await read()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ companyId: companyA, messageId: messageA,
      observations: [expect.objectContaining({ observationId: observationA, recipient: 'company-a-recipient@example.test' })] })
  })
})

describe('ADM-10 admin/gdpr/ledger (native SQL)', () => {
  it('exports only company B entries to a company B admin', async () => {
    actAs(adminB, companyB)
    const response = await erasureLedger()
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain(ledgerCustomerA)
    expect(text).not.toContain('GDPR-20261101-AAAAAAAA')
    expect(JSON.parse(text)).toMatchObject({ companyId: companyB, entries: [expect.objectContaining({ customerId: ledgerCustomerB })] })
  })

  it('returns 403 when a company B admin\'s session names company A (no erasure permission there)', async () => {
    actAs(adminB, companyA)
    const response = await erasureLedger()
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain(ledgerCustomerA)
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501', message: 'customer_erasure_permission_required' })
  })

  it('exports company A\'s entry to a company A admin (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await erasureLedger()
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(ledgerCustomerA)
  })
})

describe('INV-15 internal/invoices/[id]/corrections/preparation (native SQL)', () => {
  const prepare = () => correctionPreparation(new NextRequest(
    `https://ops.example.test/api/internal/invoices/${invoiceA}/corrections/preparation?original_underlay_id=${underlayA}`),
  { params: Promise.resolve({ id: invoiceA }) })

  it('returns 404 to a company B admin: the invoice is resolved by (company_id = B, id)', async () => {
    actAs(adminB, companyB)
    const response = await prepare()
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('COMPANY-A-1')
    expect(io.calls[0]).toMatchObject({ args: { p_company_id: companyB, p_invoice_id: invoiceA, p_actor_user_id: adminB } })
    expect(io.calls[0].result?.error).toMatchObject({ code: 'P0002', message: 'invoice_correction_original_not_found' })
  })

  it('returns 403 when a company B admin\'s session names company A (no billing_underlay.export there)', async () => {
    actAs(adminB, companyA)
    const response = await prepare()
    expect(response.status).toBe(403)
    expect(io.calls[0].result?.error).toMatchObject({ code: '42501', message: 'invoice_correction_permission_denied' })
  })

  it('reaches company A\'s invoice for a company A admin (positive control: the issued group invoice is found)', async () => {
    actAs(adminA, companyA)
    const response = await prepare()
    // The issued synthetic group invoice has no approval, so it is found and then refused as unqualified (409), not missing.
    expect(response.status).toBe(409)
    expect(io.calls[0].result?.error).toMatchObject({ code: '23514', message: 'invoice_correction_origin_unqualified' })
  })
})
