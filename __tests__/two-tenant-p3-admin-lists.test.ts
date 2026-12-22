// two-tenant matrix: CON-01, AUD-01, AUD-02
// Admin list pages rendered with rows of BOTH companies present. The page
// components, the canonical contract loaders (listCanonicalContractCatalog,
// getTenantLegalProfile, listTenantLegalOverrides, listPublicationReadiness),
// resolveAdminSelectedCompanyReadScope / resolveAdminTenantReadScope and
// isPlatformAdminContext are real. Both the session client and supabaseService
// `from()` are an in-memory Data API whose filters are evaluated
// (helpers/twoTenantTableFake), so a dropped company filter hands A's rows to B.
// Stubbed: the session guard (B's / A's admin or a platform admin context),
// action presentation, server actions and presentational/client components.
// Observed outcomes:
// - CON-01 /admin/contracts as B's admin: only B's customer contracts, customers,
//   catalog assignments, legal rows and readiness rows are read and rendered.
// - AUD-01 /admin/audit as B's admin: the page is NOT platform-only; it reads
//   gridex_audit_business_v filtered to company B and renders only B's events.
//   Each event shows who did it ("Vem") and, with customers.read, which customer
//   ("Kund", linked to the customer card); without customers.read (pricing_approver)
//   no Kund column or customer text is rendered.
// - AUD-02 /admin/audit as a platform admin: reads audit_logs across companies
//   (allow) and narrows to one company with ?company_id=.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { returnedIds, type FakeRead, type Row } from './helpers/twoTenantTableFake'

const id = (n: number) => `3d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1), platformAdmin = id(0xc1)
const customerA = id(0xa2), contractA = id(0xa3), assignmentA = id(0xa4), overrideA = id(0xa5), profileA = id(0xa6), auditA = id(0xa7)
const customerB = id(0xb2), contractB = id(0xb3), assignmentB = id(0xb4), overrideB = id(0xb5), profileB = id(0xb6), auditB = id(0xb7)

const io = vi.hoisted(() => ({
  userId: '',
  companyId: null as string | null,
  platform: false,
  permissions: [] as string[],
  reads: [] as FakeRead[],
  tables: {} as Record<string, Row[]>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return { supabaseService: { from: twoTenantFrom(() => io.tables, io.reads) } }
})
vi.mock('@/lib/supabase/server', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  const from = twoTenantFrom(() => io.tables, io.reads)
  return { createSupabaseServerClient: async () => ({ from, auth: { getUser: async () => ({ data: { user: { id: io.userId, email: null } }, error: null }) } }) }
})
const guard = () => ({
  userId: io.userId, email: null, companyId: io.companyId, roles: io.platform ? ['platform_admin'] : ['company_admin'], isAdmin: true,
  isPlatformAdmin: io.platform, permissions: io.permissions,
})
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageAccess: async () => guard(),
  requireAdminPageKeyAccess: async () => guard(),
}))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentAdminAction: async () => false, canPresentOperationalAction: async () => false, canPresentAdminLink: () => false,
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))
vi.mock('@/components/admin/CompanySelect', () => ({ default: () => null }))
vi.mock('@/app/admin/contracts/actions', () => ({
  cleanupUnusedContractDraftsAction: vi.fn(), closeContractOfferAction: vi.fn(), copyContractOfferAction: vi.fn(),
  publishContractVersionAction: vi.fn(), updateTenantContractChannelAction: vi.fn(),
}))
vi.mock('@/components/admin/contracts/ContractOfferAdminForm', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractDeleteControl', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractChannelControl', () => ({ default: () => null }))
vi.mock('@/components/admin/customers/CustomerDisclosurePanel', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }))

const tenant = (suffix: 'A' | 'B', companyId: string, ids: { customer: string; contract: string; assignment: string; override: string; profile: string }) => ({
  customers: [{ id: ids.customer, company_id: companyId, customer_number: `SYN-${suffix}-1`, full_name: `Synthetic Customer ${suffix}`, company_name: null, email: `${suffix.toLowerCase()}@example.test` }],
  customer_contracts: [{ id: ids.contract, company_id: companyId, customer_id: ids.customer, contract_name: `Synthetic Contract ${suffix}`, contract_type: 'variable_monthly', status: 'active', signed_at: null, created_at: '2026-11-01T00:00:00Z' }],
  tenant_contract_assignments: [{
    id: ids.assignment, company_id: companyId, status: 'active', legal_mode: 'ops_standard', internal_sales_allowed: true, website_publication_allowed: true, created_at: '2026-11-01T00:00:00Z',
    contract_product_versions: { id: `${ids.assignment}-v`, version_number: 1, status: 'published', customer_type: 'private', contract_type: 'variable_monthly',
      contract_products: { id: `${ids.assignment}-p`, product_code: `syn-${suffix}`, name: `Synthetic Product ${suffix}` } },
    tenant_contract_channels: [], contract_publications: [],
  }],
  tenant_legal_profiles: [{ id: ids.profile, company_id: companyId, legal_name: `Synthetic Legal ${suffix}` }],
  tenant_legal_overrides: [{ id: ids.override, company_id: companyId, module_key: 'terms', legal_mode: 'tenant_override', title: `Synthetic Override ${suffix}`, status: 'submitted', created_at: '2026-11-01T00:00:00Z' }],
  contract_publication_readiness_v: [{ id: `${ids.assignment}-r`, company_id: companyId, assignment_id: ids.assignment, blockers: [suffix === 'A' ? 'price_book_not_locked' : 'tenant_legal_profile_missing'] }],
})
const merge = (...parts: Array<Record<string, Row[]>>) => parts.reduce<Record<string, Row[]>>((all, part) => {
  for (const [table, rows] of Object.entries(part)) all[table] = [...(all[table] ?? []), ...rows]
  return all
}, {})
const auditRow = (rowId: string, companyId: string, suffix: string) => ({
  id: rowId, company_id: companyId, action: `synthetic.action_${suffix}`, entity_type: `synthetic_entity_${suffix}`, entity_id: `entity-${suffix}`, created_at: '2026-11-02T10:00:00Z',
})

beforeEach(() => {
  io.reads.length = 0
  io.platform = false
  io.permissions = ['contracts.read', 'customers.read', 'audit.read']
  const a = tenant('A', companyA, { customer: customerA, contract: contractA, assignment: assignmentA, override: overrideA, profile: profileA })
  const b = tenant('B', companyB, { customer: customerB, contract: contractB, assignment: assignmentB, override: overrideB, profile: profileB })
  const audit = [auditRow(auditA, companyA, 'a'), auditRow(auditB, companyB, 'b')]
  io.tables = merge(a, b, {
    audit_logs: audit,
    // gridex_audit_business_v projection (company_id is not null) with distinguishable labels per tenant.
    gridex_audit_business_v: audit.map(row => ({ id: row.id, company_id: row.company_id, created_at: row.created_at,
      action_label: `Synthetic event ${row.company_id === companyA ? 'A' : 'B'}`, entity_label: `Synthetic subject ${row.company_id === companyA ? 'A' : 'B'}`,
      actor_label: `Synthetic person ${row.company_id === companyA ? 'A' : 'B'}`,
      customer_id: row.company_id === companyA ? customerA : customerB,
      customer_number: `SYN-${row.company_id === companyA ? 'A' : 'B'}-1`,
      customer_label: `Synthetic Customer ${row.company_id === companyA ? 'A' : 'B'}` })),
  })
  vi.stubGlobal('React', React)
})
function actAs(userId: string, companyId: string | null, platform = false) { io.userId = userId; io.companyId = companyId; io.platform = platform }
const aIds = [customerA, contractA, assignmentA, overrideA, profileA, auditA, `${assignmentA}-r`]

describe('CON-01 admin contracts register', () => {
  const render = async () => renderToStaticMarkup(await (await import('@/app/admin/contracts/page')).default({ searchParams: Promise.resolve({}) }))

  it('renders only company B rows to the admin of company B; no company A row is read', async () => {
    actAs(adminB, companyB)
    const html = await render()
    for (const text of ['Synthetic Contract B', 'Synthetic Customer B', 'Synthetic Product B', 'Bolagets juridiska profil saknas']) expect(html).toContain(text)
    for (const text of ['Synthetic Contract A', 'Synthetic Customer A', 'Synthetic Product A', 'Prislistan är inte låst']) expect(html).not.toContain(text)
    const tables = new Set(io.reads.map(read => read.table))
    expect([...tables].sort()).toEqual(['contract_publication_readiness_v', 'customer_contracts', 'customers', 'tenant_contract_assignments', 'tenant_legal_overrides', 'tenant_legal_profiles'])
    for (const read of io.reads) expect(read.filters).toContainEqual(['eq', 'company_id', companyB])
    for (const rowId of aIds) expect(returnedIds(io.reads)).not.toContain(rowId)
    expect(returnedIds(io.reads, 'customer_contracts')).toEqual([contractB])
  })

  it('renders company A rows to the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const html = await render()
    expect(html).toContain('Synthetic Contract A')
    expect(html).toContain('Synthetic Customer A')
    expect(html).not.toContain('Synthetic Contract B')
  })
})

describe('AUD-01 / AUD-02 admin audit log', () => {
  const render = async (searchParams: Record<string, string> = {}) =>
    renderToStaticMarkup(await (await import('@/app/admin/audit/page')).default({ searchParams: Promise.resolve(searchParams) }))

  it('AUD-01: shows the admin of company B only company B events from the business view', async () => {
    actAs(adminB, companyB)
    const html = await render()
    expect(html).toContain('Synthetic event B')
    expect(html).not.toContain('Synthetic event A')
    expect(io.reads.map(read => read.table)).toEqual(['gridex_audit_business_v'])
    expect(io.reads[0].filters).toEqual([['eq', 'company_id', companyB]])
    expect(returnedIds(io.reads)).toEqual([auditB])
    // Vem + Kund: only B's person and customer, linked to B's customer card.
    expect(html).toContain('>Vem</th>')
    expect(html).toContain('>Kund</th>')
    expect(html).toContain('Synthetic person B')
    expect(html).toContain(`href="/admin/customers/${customerB}"`)
    expect(html).toContain('SYN-B-1 · Synthetic Customer B')
    for (const text of ['Synthetic person A', 'Synthetic Customer A', 'SYN-A-1', customerA]) expect(html).not.toContain(text)
  })

  it('AUD-01: finds events by person and customer text for the admin of company B, never A', async () => {
    actAs(adminB, companyB)
    expect(await render({ q: 'synthetic person b' })).toContain('Synthetic event B')
    expect(await render({ q: 'SYN-B-1' })).toContain('Synthetic event B')
    const foreign = await render({ q: 'Synthetic Customer A' })
    expect(foreign).not.toContain('Synthetic event')
    expect(foreign).toContain('Inga ändringar hittades')
    expect(foreign).toMatch(/<td colSpan="5"/i)
  })

  it('AUD-01: shows no Kund column or customer text without customers.read (pricing_approver)', async () => {
    actAs(adminB, companyB)
    io.permissions = ['contracts.read', 'pricing.read', 'pricing.publish', 'reports.read', 'audit.read']
    const html = await render()
    expect(html).toContain('Synthetic event B')
    expect(html).toContain('Synthetic person B')
    expect(html).not.toContain('>Kund</th>')
    for (const text of ['Synthetic Customer B', 'SYN-B-1', '/admin/customers/', 'Synthetic Customer A']) expect(html).not.toContain(text)
    // Customer text is not searchable either.
    expect(await render({ q: 'SYN-B-1' })).toContain('Inga ändringar hittades')
    expect(await render({ q: 'SYN-B-1' })).toMatch(/<td colSpan="4"/i)
  })

  it('AUD-01: ignores a company_id query parameter naming company A for the admin of company B', async () => {
    actAs(adminB, companyB)
    const html = await render({ company_id: companyA })
    expect(html).not.toContain('Synthetic event A')
    expect(io.reads[0].filters).toEqual([['eq', 'company_id', companyB]])
    expect(returnedIds(io.reads)).toEqual([auditB])
  })

  it('AUD-02: lets a platform admin read audit_logs of both companies', async () => {
    actAs(platformAdmin, null, true)
    const html = await render()
    expect(html).toContain('synthetic.action_a')
    expect(html).toContain('synthetic.action_b')
    expect(io.reads.map(read => read.table)).toEqual(['audit_logs'])
    expect(io.reads[0].filters).toEqual([])
    expect(returnedIds(io.reads).sort()).toEqual([auditA, auditB].sort())
  })

  it('AUD-02: narrows the platform view to the company named in ?company_id=', async () => {
    actAs(platformAdmin, null, true)
    const html = await render({ company_id: companyA })
    expect(html).toContain('synthetic.action_a')
    expect(html).not.toContain('synthetic.action_b')
    expect(returnedIds(io.reads)).toEqual([auditA])
  })
})
