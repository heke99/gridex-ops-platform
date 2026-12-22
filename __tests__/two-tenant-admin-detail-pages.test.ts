// Two-tenant matrix INV-04 / COM-01: an admin of company B opens admin detail
// pages with company A's ids. The page components and the lib code they
// delegate to are real (getInvoiceReviewDetail, loadCustomerTenantContext,
// assertCompanyAccessForGuard, assertContractTenant,
// resolveAdminSelectedCompanyReadScope); supabaseService is the real
// supabase-js client bridged to PGlite loaded with the captured schema, so
// every table read runs as SQL with the filters the app sends.
// - INV-04 /admin/billing/invoices/[id]: the invoice_export_items read is
//   keyed by (company_id = B, id = A's item) and finds nothing; the page throws
//   before any underlay, customer, contract, invoice or pricing row is read.
//   (The matrix expected a not-found page; the real outcome is an error
//   boundary with no data, which is still own-only.)
// - COM-01 /admin/customers/[id]/contracts/[contractId]/signature: the
//   customer's company (A) is not B's guard company, so the page throws
//   "Du saknar behörighet för valt bolag." before reading the contract or any
//   communication_logs / signature history.
// Stubbed: the session guard (returns B's or A's admin context), the session
// user, membership listing/check (read straight from PGlite; the bridge has
// no embeds), the paged pricing-line reader and action presentation.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, type BridgeRequest, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `1a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const customerA = id(0xa2), contractA = id(0xa3), underlayA = id(0xa4), pricingRunA = id(0xa5), itemA = id(0xa6), invoiceA = id(0xa7)
const logA = id(0xa8), customerB = id(0xb2)

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  companyId: '',
  reads: [] as BridgeRequest[],
  calls: [] as NativeCall[],
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: bridge(() => io.db, io.reads, io.calls) },
    }),
  }
})
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.userId } }, error: null }) } }),
}))
const guard = () => ({
  userId: io.userId, email: null, companyId: io.companyId, roles: ['company_admin'], isAdmin: true, isPlatformAdmin: false,
  permissions: ['billing_underlay.read', 'contracts.read', 'communication.read', 'customers.read'],
})
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => guard() }))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageAccess: async () => guard(),
}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => false, canPresentOperationalAction: async () => false }))
vi.mock('@/lib/tenant/scope', async importOriginal => {
  const memberships = async (userId: string) => (await io.db.query<{ companyId: string; membershipRole: string; companyStatus: string }>(
    `select m.company_id::text as "companyId", m.membership_role as "membershipRole", c.status as "companyStatus"
       from public.company_memberships m join public.companies c on c.id = m.company_id
      where m.user_id = $1 and m.status = 'active'`, [userId])).rows
    .map(row => ({ ...row, companyName: 'Synthetic', companySlug: null, orgNumber: null, status: 'active' }))
  return {
    ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
    listOperationalCompaniesForUser: memberships,
    // Same rule as the real helper (active membership of an operational company), over the same rows.
    assertTenantUserCanReadCompany: async (userId: string, companyId: string | null) => {
      if (!companyId || !(await memberships(userId)).some(row => row.companyId === companyId && row.companyStatus === 'active')) {
        throw new Error('Du saknar behörighet att läsa valt bolag.')
      }
      return companyId
    },
  }
})
// Paged count reads are outside the bridge grammar; the pricing lines are read straight from PGlite with the same company filter.
vi.mock('@/lib/pricing/adminData', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/pricing/adminData')>(),
  readBillingRows: async (table: string, companyId: string, equals: Record<string, string>) => {
    if (table !== 'pricing_preview_lines') throw new Error(`unexpected readBillingRows(${table})`)
    return (await io.db.query<Record<string, unknown>>(`select * from public.pricing_preview_lines where company_id = $1 and pricing_run_id = $2`,
      [companyId, equals.pricing_run_id])).rows
  },
}))

let invoicePage: typeof import('@/app/admin/billing/invoices/[id]/page').default
let signaturePage: typeof import('@/app/admin/customers/[id]/contracts/[contractId]/signature/page').default
let entityGuards: typeof import('@/lib/tenant/entityGuards')
let invoiceReview: typeof import('@/lib/billing/invoiceReviewData')

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB }, [])
  await io.db.exec(`set session_replication_role = replica;
insert into public.customers(id, company_id, full_name, status) values ('${customerA}', '${companyA}', 'Synthetic A', 'active'),
  ('${customerB}', '${companyB}', 'Synthetic B', 'active');
-- The correction-process capture trigger fires even in replica mode; fixture rows are not process transitions.
alter table public.customer_contracts disable trigger e035_process_after_write;
insert into public.customer_contracts(id, company_id, customer_id, status) values ('${contractA}', '${companyA}', '${customerA}', 'active');
alter table public.customer_contracts enable always trigger e035_process_after_write;
insert into public.pricing_runs(id, company_id) values ('${pricingRunA}', '${companyA}');
insert into public.billing_underlays(id, company_id, customer_id) values ('${underlayA}', '${companyA}', '${customerA}');
insert into public.invoice_export_items(id, company_id, export_run_id, billing_underlay_id, customer_id, customer_contract_id, pricing_run_id)
  values ('${itemA}', '${companyA}', '${id(0xa9)}', '${underlayA}', '${customerA}', '${contractA}', '${pricingRunA}');
insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, invoice_export_item_id, partner_invoice_reference)
  values ('${invoiceA}', '${companyA}', '${customerA}', 'SYN-A', '${itemA}', 'SYN-A');
insert into public.communication_logs(id, company_id, customer_id, contract_id, recipient_email, event_key)
  values ('${logA}', '${companyA}', '${customerA}', '${contractA}', 'a@example.test', 'contract.signature_requested');
set session_replication_role = origin;`)
  invoicePage = (await import('@/app/admin/billing/invoices/[id]/page')).default
  signaturePage = (await import('@/app/admin/customers/[id]/contracts/[contractId]/signature/page')).default
  entityGuards = await import('@/lib/tenant/entityGuards')
  invoiceReview = await import('@/lib/billing/invoiceReviewData')
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => { io.reads.length = 0; io.calls.length = 0 })
function actAs(userId: string, companyId: string) { io.userId = userId; io.companyId = companyId }
const tables = () => io.reads.map(read => read.table)

describe('INV-04 admin invoice review page with a foreign invoice export item id', () => {
  it('throws for an admin of company B after one (company B, id) item read; nothing of A is read', async () => {
    actAs(adminB, companyB)
    await expect(invoicePage({ params: Promise.resolve({ id: itemA }) } as never)).rejects.toMatchObject({ code: 'PGRST116' })
    expect(tables()).toEqual(['invoice_export_items'])
    expect(io.reads[0].sql).toContain('"company_id"::text = $1::text')
    expect(io.reads[0].query).toContain(`company_id=eq.${companyB}`)
  })

  it('reads the full review detail for the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const detail = await invoiceReview.getInvoiceReviewDetail({ companyId: companyA, invoiceExportItemId: itemA })
    expect(detail.item).toMatchObject({ id: itemA, company_id: companyA })
    expect(detail.invoice).toMatchObject({ id: invoiceA })
    expect(tables()).toEqual(expect.arrayContaining(['invoice_export_items', 'billing_underlays', 'customers', 'customer_contracts', 'customer_invoices', 'pricing_runs']))
  })
})

describe('COM-01 admin contract signature page with a foreign customer and contract id', () => {
  it('throws for an admin of company B before the contract or any signature / communication row is read', async () => {
    actAs(adminB, companyB)
    await expect(signaturePage({
      params: Promise.resolve({ id: customerA, contractId: contractA }),
      searchParams: Promise.resolve({}),
    })).rejects.toThrow('Du saknar behörighet för valt bolag.')
    expect(tables()).toEqual(['customers'])
    expect(tables()).not.toContain('communication_logs')
  })

  it('resolves company A and the contract for the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const { companyId } = await entityGuards.loadCustomerTenantContext(customerA, guard())
    expect(companyId).toBe(companyA)
    expect(await entityGuards.assertContractTenant({ companyId, customerId: customerA, contractId: contractA }))
      .toEqual({ id: contractA, company_id: companyA, customer_id: customerA })
  })
})
