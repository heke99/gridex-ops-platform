// r4456: 19.4b. Ordinarie kö och avgränsad teknisk information.
import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const state = vi.hoisted(() => ({ platform: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/companies/ExternalStaffEnrollmentForm', () => ({ default: () => null }))
vi.mock('@/lib/auth/externalStaffEnrollmentAdmin', () => ({ externalStaffEnrollmentAdmin: { listClients: async () => [] } }))
vi.mock('@/app/admin/companies/actions', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({
  listCompanyUsersForGovernance: async () => { throw Error('DATABASE_FAILED') },
  getCompanyById: async () => ({ id: 'test', name: 'Bolag' }),
  getCompanyStatusCopy: () => ({ label: 'Aktivt' }),
  normalizeCompanyStatus: () => 'active',
}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({}),
  requireAdminPageKeyAccess: async () => ({ userId: 'handlaggare', permissions: ['customers.read', 'metering.read'] }),
  isPlatformAdminContext: () => state.platform,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: 'test', companyName: 'Bolag', isPlatformAdmin: state.platform }),
}))
vi.mock('@/lib/performance/companySummaries', () => ({
  listCompanyWorkQueue: async () => [
    { id: 'fel', companyId: 'test', customerId: 'kund', customerLabel: 'Provkund', source: 'Nätägare', title: 'Kontrollera svar', description: 'Svar från annan nätägare än den begäran skickades till.', status: 'failed', priority: 'high', href: '/admin/customers/kund', actionLabel: 'Öppna kundkort' },
    {
      id: 'fraga', companyId: 'test', customerId: 'kund', customerLabel: 'Provkund', source: 'Nätägare',
      title: 'Begäran till nätägare', description: 'DELIVERY_FAILED', status: 'failed', priority: 'high',
      href: '/admin/customers/kund', actionLabel: 'Öppna kundkort'
    },
    {
      id: 'byte', companyId: 'test', customerId: 'kund', customerLabel: 'Provkund', source: 'Leverantörsbyte',
      title: 'Leverantörsbyte behöver uppföljning', description: 'supplier switch', status: 'queued', priority: 'high',
      href: '/admin/customers/kund', actionLabel: 'Granska'
    },
  ]
}))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: async () => new Map() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      const row = { company_id: 'test', created_at: '2027-01-01T10:00:00Z' }
      const data = table === 'customers' ? [{ ...row, id: 'kund', full_name: 'Provkund', status: 'active' }]
        : table === 'customer_operation_jobs' ? [{ ...row, id: 'jobb', operation_id: 'op', customer_id: 'kund', job_type: 'supplier_switch', last_error: 'RPC_FAILED', status: 'failed' }] : []
      const query = {
        select: () => query, eq: () => query, in: () => query, not: () => query, or: () => query, order: () => query,
        range: () => query, limit: () => query, maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data, count: data.length, error: null }).then(resolve)
      }
      return query
    },
  }),
}))

import WorkQueue from '@/app/admin/work-queue/page'
import Users from '@/app/admin/companies/[id]/users/page'

it('visar nästa steg i kön och endast behörig teknisk detalj', async () => {
  state.platform = false
  expect(renderToStaticMarkup(await WorkQueue())).not.toContain('RPC_FAILED')
  state.platform = true
  const html = renderToStaticMarkup(await WorkQueue())
  expect(html).toContain('Öppna kundkort')
  expect(html).toContain('RPC_FAILED')
  expect(html).toContain('DELIVERY_FAILED')
  const visible = html.replace(/<details[\s\S]*?<\/details>/g, '')
  expect(visible).not.toMatch(/DELIVERY_FAILED|supplier switch/i)
  expect(visible).toContain('Kontrollera nätägarbegäran')
  expect(html.replace(/<details[\s\S]*?<\/details>/g, '')).not.toContain('RPC_FAILED')
})
it('skiljer en okänd användarlista från en tom lista', async () => {
  state.platform = true
  const html = renderToStaticMarkup(await Users({ params: Promise.resolve({ id: 'test' }), searchParams: Promise.resolve({ error: 'RPC_FAILED' }) }))
  expect(html).toContain('Okänt')
  expect(html).not.toMatch(/DATABASE_FAILED|RPC_FAILED/)
})

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => { throw Error('DATABASE_FAILED') } },
}))
vi.mock('@/lib/contracts/adminRepository', () => ({
  listTenantContractProducts: async () => { throw Error('DATABASE_FAILED') },
}))
vi.mock('@/app/admin/contracts/actions', () => ({ publishContractChannelAction: vi.fn(), unpublishContractChannelAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/email-automation-actions', () => ({
  repairCompanyEmailAutomationAction: vi.fn(), toggleCompanyEmailEventRuleAction: vi.fn(),
}))
vi.mock('@/app/admin/platform/api-clients/actions', () => ({}))
import Controls from '@/app/admin/companies/[id]/TenantPlatformControls'

it('visar läsråd i stället för databasfelet vid avtalskontroll', async () => {
  const html = renderToStaticMarkup(await Controls({ companyId: 'test', companyName: 'Bolag', actorUserId: 'admin' }))
  expect(html).toContain('Interna avtal')
  expect(html).not.toContain('DATABASE_FAILED')
  expect(html).toContain('Läs in sidan på nytt')
})

it('behåller råd och säker referens men filtrerar okänt innehåll', async () => {
  const { companyActionAdvice, documentReviewAdvice } = await import('@/lib/admin/operatorReadAdvice')
  const reference = ' Referens: 11AABB22CCDD.'
  const correction = 'Postnumret är ogiltigt. Svenska postnummer ska anges med fem siffror.'
  expect(companyActionAdvice(correction + reference)).toBe(correction + reference)
  expect(companyActionAdvice('DATABASE_FAILED' + reference)).not.toContain('DATABASE_FAILED')
  expect(companyActionAdvice('DATABASE_FAILED' + reference)).toContain(reference)
  expect(documentReviewAdvice('failed', 'private_detail')).toContain('Granska bilagan manuellt')
  expect(documentReviewAdvice('completed', null)).toContain('originalet')
})

it.each(['Du kan inte stänga av dig själv.', 'Du kan inte ge fler rättigheter än du själv har.', 'Ange en giltig e-postadress.'])('bevarar personalbeskedet %s', async error => {
  const html = renderToStaticMarkup(await Users({ params: Promise.resolve({ id: 'test' }), searchParams: Promise.resolve({ error }) }))
  expect(html).toContain(error)
})

it('visar den styrkta orsaken i arbetskön för plattformsansvarig', async () => {
  state.platform = true
  const html = renderToStaticMarkup(await WorkQueue())
  expect(html.replace(/<details[\s\S]*?<\/details>/g, '')).toContain('Svar från annan nätägare')
})
