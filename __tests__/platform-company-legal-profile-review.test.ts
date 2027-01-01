import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CompanyDetailPage from '@/app/admin/companies/[id]/page'
import { reviewShownLegalProfileAction } from '@/app/admin/companies/[id]/legal-profile-review-action'

const fixture = vi.hoisted(() => ({
  monthlyAccess: false as boolean | 'unavailable',
  monthlyEnabled: false,
  readinessCompanyId: '',
  changed: false,
  profile: null as Record<string, unknown> | null,
  legalVersions: [] as Record<string, unknown>[],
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
  listCompanyLegalTextVersions: async () => fixture.legalVersions,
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
const seen = 'a'.repeat(64)
const reviewButton = 'Markera juridikprofilen som granskad'
const company = { id: companyId, name: 'Syntetiskt bolag', status: 'active' }

async function renderCompany() {
  const stream = await renderToReadableStream(await CompanyDetailPage({ params: Promise.resolve({ id: companyId }) }))
  await stream.allReady
  const readiness = fixture.fetch.mock.calls.filter(([target]) => new URL(String(target)).pathname === readinessPath)
  expect(readiness).toHaveLength(1)
  expect(readiness[0][1]?.method).toBe('POST')
  expect(JSON.parse(String(readiness[0][1]?.body))).toEqual({ p_company_id: companyId })
  return new Response(stream).text()
}

async function renderEditor() {
  const html = await renderCompany()
  const section = html.match(/<section id="company-profile".*?<\/section>/)?.[0]
  expect(section).toBeDefined()
  return section!
}

const readinessPath = '/rest/v1/rpc/gridex_company_go_live_readiness'
const monthlyAccessPath = '/rest/v1/rpc/gridex_portfolio_actor_is_superadmin'
const companyPath = '/rest/v1/companies'
const productionReads = ['/rest/v1/rpc/ediel_read_production_settings_v1', '/rest/v1/rpc/ediel_read_compensation_settings_v1']
function reviewForm() {
  const form = new FormData()
  form.set('company_id', companyId)
  form.set('seen_profile', seen)
  return form
}

beforeEach(() => {
  fixture.profile = null
  fixture.legalVersions = []
  fixture.changed = false
  fixture.monthlyAccess = false
  fixture.monthlyEnabled = false
  fixture.readinessCompanyId = companyId
  fixture.pageGuard.mockReset().mockResolvedValue({ userId: actorId })
  fixture.actionGuard.mockReset().mockResolvedValue({ userId: actorId })
  fixture.companyRead.mockReset().mockResolvedValue(company)
  fixture.revalidate.mockReset()
  fixture.fetch.mockReset().mockImplementation(async (target, init) => {
    const url = new URL(String(target))
    expect(url.origin).toBe('http://127.0.0.1:1')
    if (url.pathname === readinessPath) return Response.json({ company_id: fixture.readinessCompanyId, status: 'ready' })
    if (url.pathname === monthlyAccessPath) {
      return fixture.monthlyAccess === 'unavailable'
        ? Response.json({ message: 'unavailable' }, { status: 400 })
        : Response.json(fixture.monthlyAccess)
    }
    if (url.pathname === companyPath && init?.method === 'GET') {
      return Response.json([{ ...company, is_active: true, is_paused: false, updated_at: '2026-11-01T00:00:00Z',
        billing_automation_enabled: fixture.monthlyEnabled, operating_environment: 'test',
        invoice_export_enabled: false, invoice_export_target_system: null, billing_provider_environment: null,
        billing_settings: fixture.monthlyEnabled ? { monthly_drafts: { company_id: companyId, mode: 'internal', environment: 'test' } } : {},
      }])
    }
    // PB.02: the page also reads the production settings, which this test does not concern.
    if (productionReads.includes(url.pathname)) return Response.json({ message: 'not available in this test' }, { status: 400 })
    if (init?.method === 'POST') {
      expect(url.pathname).toBe('/rest/v1/rpc/gridex_review_company_legal_profile_v2')
      expect(JSON.parse(String(init.body))).toEqual({ p_company_id: companyId, p_actor_user_id: actorId, p_seen_sha256: seen })
      if (fixture.changed) return Response.json({ company_id: companyId, changed_since_review: true })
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

it.each([
  { id: companyId, status: 'Grundkraven är uppfyllda.' },
  { id: '2026a001-0000-4000-8000-000000000003', status: 'Driftkontrollen kunde inte läsas.' },
])('visar bara driftberedskap för rätt bolag när kontrollen gäller $id', async ({ id, status }) => {
  fixture.readinessCompanyId = id
  const html = await renderCompany()
  expect(html).toContain(status)
  expect(html.includes('Grundkraven är uppfyllda.')).toBe(id === companyId)
})

it('shows neither address completion nor a decided review when the legal profile is missing', async () => {
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofil saknas')
  expect(editor).toMatch(/Postadress<\/dt><dd[^>]*>Underlag saknas<\/dd>/)
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Underlag saknas<\/dd>/)
  expect(editor).not.toContain(reviewButton)
})

it('allows the existing guarded review when a complete profile has no review evidence and the old flag is false', async () => {
  fixture.profile = { completeness_status: 'complete', missing_fields: [], reviewed_at: null, verified_at: null, review_required: false, source_company_snapshot_sha256: seen }
  const editor = await renderEditor()
  expect(editor).toContain('Juridikprofilen är komplett men väntar granskning')
  expect(editor).toMatch(/Granskning krävs<\/dt><dd[^>]*>Ja<\/dd>/)
  expect(editor).toContain(reviewButton)
  expect(editor).toContain(`name="seen_profile" value="${seen}"`)
  await expect(reviewShownLegalProfileAction(reviewForm())).rejects.toThrow(`/admin/companies/${companyId}?success=`)
  expect(fixture.actionGuard).toHaveBeenCalledOnce()
  const posts = fixture.fetch.mock.calls.filter(([, init]) => init?.method === 'POST')
    .map(([target]) => new URL(String(target)).pathname).filter(path => !productionReads.includes(path))
  expect(posts).toEqual([readinessPath, monthlyAccessPath, '/rest/v1/rpc/gridex_review_company_legal_profile_v2'])
  expect(fixture.revalidate).toHaveBeenCalledWith(`/admin/companies/${companyId}`)
})

it('godkänner inte uppgifter som har ändrats sedan sidan öppnades', async () => {
  fixture.changed = true
  const refused = await reviewShownLegalProfileAction(reviewForm()).then(() => '', (error: Error) => decodeURIComponent(error.message))
  expect(refused).toContain('?error=Uppgifterna har ändrats sedan sidan öppnades.')
  expect(fixture.revalidate).not.toHaveBeenCalled()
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
  await expect(reviewShownLegalProfileAction(reviewForm())).rejects.toThrow('Platform action access required')
  expect(fixture.fetch).not.toHaveBeenCalled()
})

it.each([
  { role: 'platform admin', access: false, enabled: false, button: null },
  { role: 'superadmin', access: true, enabled: false, button: 'Slå på månadsfakturering' },
  { role: 'superadmin', access: true, enabled: true, button: 'Stäng av månadsfakturering' },
  { role: 'unverified', access: 'unavailable', enabled: false, button: null },
] as const)('scopes monthly draft controls for $role when enabled is $enabled', async ({ access, enabled, button }) => {
  fixture.monthlyAccess = access
  fixture.monthlyEnabled = enabled
  const html = await renderCompany()
  const requests = fixture.fetch.mock.calls.map(([target, init]) => ({ url: new URL(String(target)), init }))
  const permission = requests.filter(({ url }) => url.pathname === monthlyAccessPath)
  expect(permission).toHaveLength(1)
  expect(permission[0].init?.method).toBe('POST')
  expect(JSON.parse(String(permission[0].init?.body))).toEqual({ p_actor_user_id: actorId })
  const posts = requests.filter(({ init }) => init?.method === 'POST').map(({ url }) => url.pathname)
  expect(posts.filter(path => !productionReads.includes(path))).toEqual([readinessPath, monthlyAccessPath])
  const reads = requests.filter(({ url }) => url.pathname === companyPath)
  expect(reads).toHaveLength(access === true ? 1 : 0)
  expect(requests.some(({ init }) => ['PATCH', 'DELETE', 'PUT'].includes(String(init?.method)))).toBe(false)
  expect(html).toContain('Juridikprofil saknas')
  const controls = html.match(/<section id="monthly-drafts"[\s\S]*?<\/section>/)?.[0]
  if (button) {
    expect(reads[0].init?.method).toBe('GET')
    expect(reads[0].url.searchParams.get('id')).toBe('eq.' + companyId)
    expect(controls).toContain('Utan fakturapartner visas interna utkast')
    expect(controls).toContain(button)
    expect(controls?.match(/<button /g)).toHaveLength(1)
  } else {
    expect(controls).toBeUndefined()
    expect(html).not.toMatch(/(Slå på|Stäng av) månadsfakturering/)
  }
  expect(html.includes('Inställningen för månadsfakturering kunde inte läsas')).toBe(access === 'unavailable')
})

it('AVT-050, AVT-052 och AVT-005: publicering bara för utkast, länk bara för hela villkor och inget förvalt läge', async () => {
  fixture.companyRead.mockResolvedValue({ ...company, slug: 'provbolaget' })
  const version = (id: string, status: string, legal_mode: string) => ({ id: `2026a001-0000-4000-8000-00000000001${id}`, company_id: companyId, type: 'general_consumer_terms', version: id, title: `Text ${id}`, status, published_at: null, metadata: { legal_mode } })
  fixture.legalVersions = [version('1', 'draft', 'replacement'), version('2', 'archived', 'replacement'), version('3', 'published', 'addendum'), version('4', 'published', 'replacement')]
  const html = (await renderCompany()).replaceAll('<!-- -->', '')
  const line = (id: string) => html.split('<tr').find(part => part.includes(`Text ${id}</td>`))!
  expect(line('1')).toContain('Publicera</button>')
  for (const id of ['2', '3', '4']) expect(line(id)).not.toContain('Publicera</button>')
  expect(line('3')).not.toContain('provbolaget')
  expect(line('4')).toContain('provbolaget')
  expect(html).toContain('href="#legal-master"')
  expect(html).not.toContain('#tenant-legal-master')
  const mode = html.match(/<select[^>]*name="legal_mode".*?<\/select>/)![0]
  expect(mode).toMatch(/<option value=""[^>]*selected/)
  expect(mode).not.toMatch(/value="(replacement|addendum)"[^>]*selected/)
})
