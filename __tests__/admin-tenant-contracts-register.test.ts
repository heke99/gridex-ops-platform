// OPS-1711-07, OPS-1711-08, OPS-1711-13: the company contract view has a searchable, paged register with an
// explicit status selection and total; channel status changes are offered only as the transitions the user
// may perform; and the action outcome passed back by URL is shown on the company view.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000000c1'
const io = vi.hoisted(() => ({
  contracts: [] as Array<Record<string, unknown>>,
  customers: [] as Array<Record<string, unknown>>,
  blockers: [] as string[],
  canActivate: false,
  canPause: false,
  roles: ['pricing_manager'] as string[],
  permissions: [] as string[],
  queries: [] as Array<{ table: string; ops: Array<[string, unknown[]]> }>,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractOfferAdminForm', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractDeleteControl', () => ({ default: () => null }))
vi.mock('@/components/admin/contracts/ContractChannelControl', () => ({ default: () => null }))
vi.mock('@/components/admin/customers/CustomerDisclosurePanel', () => ({ default: () => null }))
vi.mock('@/app/admin/contracts/actions', () => ({
  cleanupUnusedContractDraftsAction: vi.fn(), closeContractOfferAction: vi.fn(), copyContractOfferAction: vi.fn(),
  publishContractVersionAction: vi.fn(), updateTenantContractChannelAction: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: async () => ({
  userId: 'reader', email: 'reader@example.invalid', isPlatformAdmin: false, companyId: COMPANY, permissions: io.permissions, roles: io.roles,
}) }))
vi.mock('@/lib/admin/actionPresentation', () => ({
  // Activating a channel needs both the channel publish permission and pricing.publish,
  // exactly as updateTenantContractChannelAction requires them.
  canPresentOperationalAction: async (requirement: { allOf?: string[] }, companyId: string) =>
    companyId === COMPANY && requirement.allOf?.length === 2 && requirement.allOf.includes('pricing.publish')
      && requirement.allOf.some(key => key.startsWith('contracts.publish.')) ? io.canActivate : false,
  // Pausing needs contracts.pause and an operable company, not an admin membership.
  canPresentAdminAction: async (requirement: string[], options?: { companyId: string }) =>
    requirement.includes('contracts.pause') && options === undefined ? io.canPause : false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: COMPANY, companyName: 'Bolag C' }) }))
vi.mock('@/lib/tenant/scope', () => ({ listPlatformCompanies: async () => [] }))
vi.mock('@/lib/contracts/canonical', () => ({
  listCanonicalContractCatalog: async () => [{
    assignment_id: 'assignment-1', product_name: 'Fastpris', version_number: 1, contract_type: 'fixed', customer_type: 'private',
    legal_mode: 'standard', relation_status: 'ok', internal_sales_allowed: true, website_publication_allowed: true,
    channels: [{ channel: 'website', status: 'active' }, { channel: 'internal', status: 'paused' }],
  }],
  getTenantLegalProfile: async () => null,
  listTenantLegalOverrides: async () => [],
  listPublicationReadiness: async () => io.blockers.length ? [{ assignment_id: 'assignment-1', blockers: io.blockers }] : [],
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'reader' } } }) },
  from: (table: string) => {
    const record = { table, ops: [] as Array<[string, unknown[]]> }
    io.queries.push(record)
    let counting = false
    const query: Record<string, unknown> = {}
    for (const op of ['eq', 'in', 'or', 'ilike', 'order', 'limit', 'range']) query[op] = (...args: unknown[]) => { record.ops.push([op, args]); return query }
    query.select = (_columns: string, options?: { count?: string }) => { counting = options?.count === 'exact'; return query }
    query.then = (resolve: (value: unknown) => unknown) => {
      const rows = (table === 'customer_contracts' ? io.contracts : io.customers).filter(row => record.ops.every(([op, args]) => {
        if (op === 'eq') return row[args[0] as string] === args[1]
        if (op === 'in') return (args[1] as unknown[]).includes(row[args[0] as string])
        if (op === 'ilike') return String(row[args[0] as string] ?? '').toLowerCase().includes(String(args[1]).replace(/%/g, '').toLowerCase())
        if (op === 'or') return String(args[0]).split(',').some(part => {
          const [column, operator, ...rest] = part.split('.')
          const value = rest.join('.')
          if (operator === 'ilike') return String(row[column] ?? '').toLowerCase().includes(value.replace(/[%*]/g, '').toLowerCase())
          if (operator === 'in') return value.replace(/[()]/g, '').split(',').includes(String(row[column]))
          return false
        })
        return true
      }))
      const range = record.ops.find(([op]) => op === 'range')?.[1] as [number, number] | undefined
      const page = range ? rows.slice(range[0], range[1] + 1) : rows
      return resolve({ data: page, count: counting ? rows.length : null, error: null })
    }
    return query
  },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import Page from '@/app/admin/contracts/page'

const render = async (params: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }))
const contract = (n: number, extra: Row = {}): Row => ({
  id: `contract-${String(n).padStart(4, '0')}`, company_id: COMPANY, customer_id: `customer-${n}`, contract_name: `Avtal ${n}`,
  contract_type: 'fixed', status: 'signed', signed_at: null, created_at: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`, ...extra,
})

beforeEach(() => {
  io.queries = []
  io.blockers = []
  io.permissions = ['contracts.read', 'customers.read']
  io.canActivate = false
  io.roles = ['pricing_manager']
  io.canPause = false
  io.customers = [{ id: 'customer-7', company_id: COMPANY, full_name: 'Äldre Kund', customer_number: 'K-7' }]
  io.contracts = Array.from({ length: 120 }, (_, i) => contract(i + 1, i === 6 ? { status: 'terminated' } : {}))
})

describe('OPS-1711-07 searchable, paged contract register', () => {
  it('shows a page with an explicit total and a link to the next page', async () => {
    const html = await render()
    expect(html).toContain('Kundavtal')
    expect(html).toContain('Visar 1–50 av 120 avtal')
    expect(html).toContain('contract_page=2')
    expect(html).toContain('name="contract_status"')
  })

  it('finds an older contract by customer name and filters by explicit status', async () => {
    const html = await render({ contract_q: 'Äldre', contract_status: 'terminated' })
    expect(html).toContain('Avtal 7')
    expect(html).toContain('Visar 1–1 av 1 avtal')
    const contractQuery = io.queries.find(query => query.table === 'customer_contracts')!
    expect(contractQuery.ops).toContainEqual(['eq', ['company_id', COMPANY]])
    expect(contractQuery.ops).toContainEqual(['eq', ['status', 'terminated']])
    const customerQuery = io.queries.find(query => query.table === 'customers')!
    expect(customerQuery.ops).toContainEqual(['eq', ['company_id', COMPANY]])
  })
})

describe('H52: varje hinder säger var det åtgärdas', () => {
  it('länkar bolagets egna hinder för den som får öppna inställningarna och hänvisar annars rätt', async () => {
    io.blockers = ['email_sender_not_ready', 'tenant_legal_profile_missing', 'price_book_not_locked']
    io.permissions = [...getRoleProfilePermissions('company_admin')]
    const html = await render()
    expect(html).toMatch(/Avsändaradressen är inte klar\. <a[^>]*href="\/admin\/company-settings\/avsandare-och-f-skatt"[^>]*>Åtgärda här<\/a>/)
    expect(html).toMatch(/juridiska profil saknas\. <a[^>]*href="\/admin\/company-settings#legal-profile"/)
    expect(html).toContain('Prislistan är inte låst. Gridex åtgärdar detta.')
    io.permissions = ['contracts.read', 'customers.read']
    const reader = await render()
    expect(reader).not.toContain('Åtgärda här')
    expect(reader).toContain('Bolagets administratör åtgärdar detta.')
  })
})

describe('kunduppgifter kräver kundbehörighet', () => {
  it('prisgodkännaren ser avtalen utan kundens namn, nummer eller sökträffar på kund', async () => {
    io.roles = ['pricing_approver']
    io.permissions = [...getRoleProfilePermissions('pricing_approver')]
    expect(io.permissions).toContain('contracts.read')
    expect(io.permissions).not.toContain('customers.read')
    const html = await render()
    expect(html).toContain('Avtal 7')
    expect(html).not.toContain('Äldre Kund')
    expect(html).not.toContain('K-7')
    expect(html).toContain('Kunduppgifter visas inte')
    expect(await render({ contract_q: 'Äldre' })).toContain('Inga avtal matchar urvalet.')
    expect(io.queries.filter(query => query.table === 'customers')).toEqual([])
  })
})

describe('OPS-1711-08 channel status transitions follow write permission', () => {
  it('shows the channel status read-only to a reader', async () => {
    const html = await render()
    expect(html).not.toContain('Spara kanal')
    expect(html).toContain('Hemsida: Aktiv')
  })

  it('offers only pause/end to a user with contracts.pause', async () => {
    io.canPause = true
    const html = await render()
    expect(html).toContain('Spara kanal')
    expect(html).toContain('<option value="paused"')
    expect(html).toMatch(/<option value="active"[^>]*disabled=""/)
  })

  it('offers nothing to a role the channel action refuses, even with publish permission', async () => {
    io.roles = ['pricing_approver']
    io.canActivate = true
    io.canPause = true
    const html = await render()
    expect(html).not.toContain('Spara kanal')
    expect(html).not.toContain('Hantera försäljningskanaler')
  })

  it('offers activation only when the channel publish permission is available', async () => {
    io.canActivate = true
    const html = await render()
    expect(html).toContain('Spara kanal')
    expect(html).not.toMatch(/<option value="active"[^>]*disabled=""/)
    expect(html).toMatch(/<option value="paused"[^>]*disabled=""/)
  })
})

describe('OPS-1711-13 company view shows the action outcome', () => {
  it('shows success and error passed back by the channel action', async () => {
    expect(await render({ success: 'Kanalen sparades.' })).toContain('Kanalen sparades.')
    expect(await render({ error: 'Saknar behörighet för kanalen.' })).toContain('Saknar behörighet för kanalen.')
  })
})
