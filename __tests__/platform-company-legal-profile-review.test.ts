import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CompanyDetailPage from '@/app/admin/companies/[id]/page'
import { reviewCompanyLegalProfileAction } from '@/app/admin/companies/[id]/company-profile-actions'

const fixture = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  pageGuard: vi.fn(),
  actionGuard: vi.fn(),
  companyRead: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  revalidate: vi.fn(),
}))

// The asynchronous self-billing section has no role in the legal-profile review.
vi.mock('@/app/admin/companies/[id]/SelfBillingSettings', () => ({ default: () => null }))
// The same applies to the company's own supplier row, another asynchronous section.
vi.mock('@/app/admin/companies/[id]/OwnSupplier', () => ({ OwnSupplier: () => null }))
vi.mock('@/components/admin/companies/OperationsContact', () => ({ OperationsContact: () => null }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: fixture.revalidate }))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(href) } }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: fixture.pageGuard,
  requirePlatformAdminActionAccess: fixture.actionGuard,
}))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: fixture.companyRead,
  getCompanyGovernanceSummary: async (row: Record<string, unknown>) => ({ ...row, deleteBlockers: [] }),
  normalizeCompanyStatus: (status: string) => status,
  getCompanyStatusCopy: () => ({ label: 'Aktiv', description: 'Aktivt bolag' }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fixture.fetch },
    }),
  }
})
vi.mock('@/lib/contracts/canonical', () => ({
  getTenantLegalProfile: async (id: string) => {
    expect(id).toBe(companyId)
    return fixture.profile
  },
  getCanonicalTenantContractReadiness: async () => ({
    overall_status: 'unknown', legal_profile_status: 'unknown',
    legal_profile_missing_fields: [], publication_blockers: [],
  }),
}))
vi.mock('@/lib/analytics/customerPortfolio', () => ({ getPortfolioMonthForCompany: async () => null }))
vi.mock('@/lib/ediel/actorTesting', async (load) => ({
  ...await load<typeof import('@/lib/ediel/actorTesting')>(),
  getActorTestingSummary: async () => null,
}))
vi.mock('@/lib/billing/providers/registry', () => ({ loadTenantInvoiceProviderSelection: async () => null }))
vi.mock('@/lib/ediel/companyActorConfiguration', () => ({
  getCompanyActorConfiguration: async () => ({
    actors: [], brpSettings: [], mailboxes: [], routeProfiles: [], messageRules: [],
    counterparties: [], duplicateActiveActorSettings: [], unresolvedInboundCount: 0,
  }),
}))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getCompanyEmailSettings: async () => null,
  getEffectiveSender: async () => ({ mode: 'fallback', from: 'Syntetisk avsändare', replyTo: null }),
}))
vi.mock('@/lib/email/dnsRecords', () => ({ getCompanyDnsRecords: async () => [] }))
vi.mock('@/lib/email/emailEvents', () => ({ getEmailEventRules: async () => [] }))
vi.mock('@/lib/email/emailTemplates', async (load) => ({
  ...await load<typeof import('@/lib/email/emailTemplates')>(),
  getCompanyEmailTemplates: async () => [],
}))
vi.mock('@/lib/email/communicationLogs', () => ({ getCompanyCommunicationLogs: async () => [] }))
vi.mock('@/lib/admin/websiteIntegrationOps', () => ({
  computeTenantReadiness: () => ({ notes: [] }),
  listWebhookSubscriptions: async () => [],
}))
vi.mock('@/lib/opsMaster/readiness', () => ({
  getTenantWebsiteReadiness: async () => ({ missing: [] }),
  listCompanyLegalTextVersions: async () => [],
}))
vi.mock('@/lib/tenant/legalDefaults', () => ({
  getTenantLegalDefaultStatus: async () => ({ missingTypes: [], effectiveSources: [] }),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/companies/[id]/TenantPlatformControls', () => ({ default: () => null }))
vi.mock('@/app/admin/companies/[id]/ediel-actions', () => ({ saveCompanyBrpAction: vi.fn(), saveCompanyEdielActorAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/email-actions', () => ({
  checkCompanyDomainVerificationAction: vi.fn(), resetEmailTemplateAction: vi.fn(), saveCompanyEmailSettingsAction: vi.fn(),
  seedDefaultCompanyEmailAction: vi.fn(), sendCompanyTestEmailAction: vi.fn(), startCompanyDomainVerificationAction: vi.fn(),
  updateEmailEventRuleAction: vi.fn(), updateEmailTemplateAction: vi.fn(),
}))
vi.mock('@/app/admin/companies/[id]/legal-actions', () => ({
  archiveLegalTextVersionAction: vi.fn(), createLegalTextVersionAction: vi.fn(),
  publishLegalTextVersionAction: vi.fn(), seedDefaultLegalPackageAction: vi.fn(),
}))

const companyId = '2026a001-0000-4000-8000-000000000001'
const actorId = '2026a001-0000-4000-8000-000000000002'
const reviewButton = 'Markera juridikprofilen som granskad'
const company = { id: companyId, name: 'Syntetiskt bolag', status: 'active' }

async function renderEditor() {
  const html = renderToStaticMarkup(await CompanyDetailPage({ params: Promise.resolve({ id: companyId }) }))
  const section = html.match(/<section id="company-profile".*?<\/section>/)?.[0]
  expect(section).toBeDefined()
  return section!
}

const productionReads = ['/rest/v1/rpc/ediel_read_production_settings_v1', '/rest/v1/rpc/ediel_read_compensation_settings_v1']
function reviewForm() {
  const form = new FormData()
  form.set('company_id', companyId)
  return form
}

beforeEach(() => {
  fixture.profile = null
  fixture.pageGuard.mockReset().mockResolvedValue({ userId: actorId })
  fixture.actionGuard.mockReset().mockResolvedValue({ userId: actorId })
  fixture.companyRead.mockReset().mockResolvedValue(company)
  fixture.revalidate.mockReset()
  fixture.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    // PB.02: the page also reads the production settings, which this test does not concern.
    if (productionReads.includes(url.pathname)) return Response.json({ message: 'not available in this test' }, { status: 400 })
    if (init?.method === 'POST') {
      expect(url.pathname).toBe('/rest/v1/rpc/gridex_review_company_legal_profile')
      expect(JSON.parse(String(init.body))).toEqual({ p_company_id: companyId, p_actor_user_id: actorId })
      return Response.json({
        company_id: companyId, completeness_status: 'verified',
        missing_fields: [], missing_field_details: [], review_required: false, reviewed_at: '2026-11-01T00:00:00Z',
      })
    }
    expect(url.searchParams.get('company_id')).toBe(`eq.${companyId}`)
    if (init?.method === 'HEAD') return new Response(null, { headers: { 'content-range': '*/0' } })
    expect(init?.method).toBe('GET')
    return Response.json([])
  })
})

it('shows neither address completion nor a decided review when the legal profile is missing', async () => {
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofil saknas')
  expect(editor).toMatch(/Postadress<\/dt><dd[^>]*>Underlag saknas<\/dd>/)
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Underlag saknas<\/dd>/)
  expect(editor).not.toContain(reviewButton)
})

it('allows the existing guarded review when a complete profile has no review evidence and the old flag is false', async () => {
  fixture.profile = { completeness_status: 'complete', missing_fields: [], reviewed_at: null, verified_at: null, review_required: false }
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofilen är komplett men väntar granskning')
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Ja<\/dd>/)
  expect(editor).toContain(reviewButton)
  await expect(reviewCompanyLegalProfileAction(reviewForm())).rejects.toThrow(`/admin/companies/${companyId}?success=`)
  expect(fixture.actionGuard).toHaveBeenCalledOnce()
  expect(fixture.fetch.mock.calls.filter(([target, init]) => init?.method === 'POST' && !productionReads.includes(new URL(String(target)).pathname))).toHaveLength(1)
  expect(fixture.revalidate).toHaveBeenCalledWith(`/admin/companies/${companyId}`)
})

it('keeps incomplete profiles pending completion before review', async () => {
  fixture.profile = { completeness_status: 'incomplete', missing_fields: ['postal_address'], review_required: false }
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofilen behöver kompletteras')
  expect(editor).toMatch(/Postadress<\/dt><dd[^>]*>Ofullständig<\/dd>/)
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Komplettera underlaget först<\/dd>/)
  expect(editor).not.toContain(reviewButton)
})

it('keeps historic verification evidence and does not offer redundant review', async () => {
  fixture.profile = { completeness_status: 'verified', missing_fields: [], verified_at: '2026-11-01T00:00:00Z', review_required: false }
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofilen är granskad och verifierad')
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Nej<\/dd>/)
  expect(editor).not.toContain(reviewButton)
})

it('preserves the platform authorities before the read and review action', async () => {
  fixture.pageGuard.mockRejectedValueOnce(new Error('Platform page access required'))
  await expect(renderEditor()).rejects.toThrow('Platform page access required')
  expect(fixture.companyRead).not.toHaveBeenCalled()
  fixture.actionGuard.mockRejectedValueOnce(new Error('Platform action access required'))
  await expect(reviewCompanyLegalProfileAction(reviewForm())).rejects.toThrow('Platform action access required')
  expect(fixture.fetch).not.toHaveBeenCalled()
})
