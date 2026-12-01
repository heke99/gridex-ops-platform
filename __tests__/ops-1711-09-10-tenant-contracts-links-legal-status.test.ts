// ops-finding: OPS-1711-09, OPS-1711-10
// The tenant contracts page only offers links whose target the reader may open, labels the company
// settings link after read or edit rights, preselects the clicked contract, and describes a missing
// legal profile as missing (same wording as company settings), never as complete.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ permissions: [] as string[], legalProfile: null as Record<string, unknown> | null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async () => ({ userId: 'u', email: 'u@example.invalid', roles: [], isAdmin: true, isPlatformAdmin: false, companyId: 'co-1', permissions: io.permissions }),
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'co-1', companyName: 'Bolaget', isPlatformAdmin: false }) }))
vi.mock('@/lib/tenant/scope', () => ({ listPlatformCompanies: async () => [] }))
const table = (rows: Array<Record<string, unknown>>) => {
  // OPS-1711-07 register: or/range and an exact count on the paged contract read.
  const q = { select: () => q, eq: () => q, in: () => q, or: () => q, order: () => q, limit: () => q, range: () => q,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve) }
  return q
}
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) },
  from: (name: string) => name === 'customer_contracts'
    ? table([{ id: 'contract-7', company_id: 'co-1', customer_id: 'cust-1', contract_name: 'Fast', contract_type: 'fixed', status: 'active', signed_at: null, created_at: '2026-11-01T00:00:00Z' }])
    : table([{ id: 'cust-1', customer_number: '1', full_name: 'Kund', company_name: null, email: null }]),
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
// OPS-1711-08: channel transitions are not offered to these readers.
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => false, canPresentOperationalAction: async () => false }))
vi.mock('@/lib/contracts/canonical', () => ({
  getTenantLegalProfile: async () => io.legalProfile,
  listCanonicalContractCatalog: async () => [],
  listPublicationReadiness: async () => [],
  listTenantLegalOverrides: async () => [],
}))
vi.mock('@/lib/customer-contracts/db', () => ({ getContractOfferById: vi.fn(), getPreviousContractOfferVersion: vi.fn() }))
vi.mock('@/lib/contracts/adminRepository', () => ({ listTenantContractProducts: vi.fn(), previewContractDelete: vi.fn() }))
vi.mock('@/app/admin/contracts/actions', () => ({
  cleanupUnusedContractDraftsAction: vi.fn(), closeContractOfferAction: vi.fn(), copyContractOfferAction: vi.fn(),
  publishContractVersionAction: vi.fn(), updateTenantContractChannelAction: vi.fn(),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractOfferAdminForm', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractDeleteControl', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractChannelControl', () => ({ default: () => null }))
vi.mock('@/components/admin/customers/CustomerDisclosurePanel', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import AdminContractsPage from '@/app/admin/contracts/page'

const render = async () => renderToStaticMarkup(await AdminContractsPage({}))

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.permissions = ['contracts.read']
  io.legalProfile = { completeness_status: 'verified', missing_fields: [], review_required: false, reviewed_at: '2026-11-01T00:00:00Z' }
})

describe('OPS-1711-09 target permissions for contract page links', () => {
  it('a contracts-only reader gets neither the customer card nor the company settings link', async () => {
    const html = await render()
    expect(html).not.toContain('href="/admin/customers/cust-1')
    expect(html).not.toContain('href="/admin/company-settings')
    expect(html).not.toContain('Redigera bolagsuppgifter')
  })

  it('a reader of company settings gets a read label, an editor gets the edit label', async () => {
    io.permissions = ['contracts.read', 'users.read']
    let html = await render()
    expect(html).toContain('Visa bolagsuppgifter')
    expect(html).not.toContain('Redigera bolagsuppgifter')
    io.permissions = ['contracts.read', 'users.write']
    html = await render()
    expect(html).toContain('Redigera bolagsuppgifter')
  })

  it('a customer reader opens the clicked contract on the customer card', async () => {
    io.permissions = ['contracts.read', 'customers.read']
    const html = await render()
    expect(html).toContain('href="/admin/customers/cust-1?tab=contracts#contract-contract-7"')
  })
})

describe('OPS-1711-10 legal profile status', () => {
  it('a missing legal profile is described as missing in heading and status', async () => {
    io.legalProfile = null
    const html = await render()
    expect(html).toContain('Juridikprofil saknas')
    expect(html).not.toContain('komplett men väntar granskning')
    expect(html).toContain('Underlag saknas')
  })

  it('an unreviewed complete profile waits for review; a verified one is verified', async () => {
    io.legalProfile = { completeness_status: 'complete_unreviewed', missing_fields: [], review_required: true }
    expect(await render()).toContain('Juridikprofilen är komplett men väntar granskning')
    io.legalProfile = { completeness_status: 'verified', missing_fields: [], review_required: false, reviewed_at: '2026-11-01T00:00:00Z' }
    expect(await render()).toContain('Juridikprofilen är granskad och verifierad')
  })
})
