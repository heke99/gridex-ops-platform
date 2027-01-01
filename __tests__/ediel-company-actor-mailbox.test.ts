// Real configuration loader and PostgREST builder with synthetic responses only.
import { PostgrestClient } from '@supabase/postgrest-js'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('server-only', () => ({}))
import { getCompanyActorConfiguration } from '@/lib/ediel/companyActorConfiguration'

const active = {
  company_id: null as string | null, is_shared_platform_mailbox: true,
  environment: 'production', is_active: true,
}
const misleading = { metadata: { scope: 'platform_shared' } }
const excluded = [
  { ...active, ...misleading, environment: 'test' },
  { ...active, ...misleading, is_shared_platform_mailbox: false },
  { ...active, ...misleading, is_active: false },
  { ...active, ...misleading, company_id: 'company-a' },
  { ...active, ...misleading, company_id: 'company-b' },
]

function configure(rows: Array<typeof active>, environment = 'test', crowded = false) {
  const calls: Array<{ method: string | undefined; select: string | null; prefer: string | null }> = []
  io.client = new PostgrestClient('http://synthetic.invalid/rest/v1', { retry: false, fetch: async (url, init = {}) => {
    const { pathname, searchParams } = new URL(String(url))
    if (pathname.endsWith('/ediel_route_profiles') || pathname.endsWith('/ediel_message_rules')) {
      const inventory = [
        ...Array.from({ length: crowded ? 55 : 0 }, (_, i) => ({
          id: 'preview-' + i, company_id: 'company-a', environment: 'test',
          is_active: true, is_enabled: true, message_family: 'UTILTS',
        })),
        ...Array.from({ length: crowded ? 102 : 0 }, (_, i) => ({
          id: 'archived-' + i, company_id: 'company-a', environment: 'production',
          is_active: false, is_enabled: false, message_family: 'UTILTS',
        })),
        { id: 'one', company_id: 'company-a', environment, is_production_route: null, is_active: true, is_enabled: true, message_family: 'PRODAT' },
        { id: 'two', company_id: 'company-a', environment: 'production', is_active: false, is_enabled: true, message_family: 'UTILTS' },
        ...(pathname.endsWith('/ediel_route_profiles') ? [
          { id: 'non-production', company_id: 'company-a', environment: 'production', is_production_route: false, is_active: true, is_enabled: true, message_family: 'UTILTS' },
          { id: 'disabled', company_id: 'company-a', environment: 'production', is_active: true, is_enabled: false, message_family: 'UTILTS' },
          { id: 'test', company_id: 'company-a', environment: 'production', environment_type: 'agt_test', is_active: true, is_enabled: true, message_family: 'UTILTS' },
        ] : []),
        { id: 'other', company_id: 'company-b', environment: 'production', is_active: true, is_enabled: true, message_family: 'UTILTS' },
      ]
      const matches = inventory.filter(row => Object.entries(row).every(([key, value]) => {
        const expected = searchParams.get(key)
        return !expected || expected === 'eq.' + String(value)
      }))
      const offset = Number(searchParams.get('offset') ?? 0)
      return Response.json(matches.slice(offset, offset + Number(searchParams.get('limit') ?? 1000)))
    }
    if (!pathname.endsWith('/ediel_mailboxes')) {
      if (init.method === 'HEAD') return new Response(null, { headers: { 'content-range': '*/0' } })
      return Response.json([])
    }
    calls.push({ method: init.method, select: searchParams.get('select'), prefer: new Headers(init.headers).get('prefer') })
    const matching = rows.filter(row => Object.entries(row).every(([key, value]) => {
      const expected = searchParams.get(key)
      return !expected || expected === (value === null ? 'is.null' : 'eq.' + String(value))
    }))
    if (init.method === 'HEAD') return new Response(null, { headers: { 'content-range': '*/' + matching.length } })
    return Response.json(matching)
  } })
  return calls
}

describe('Live company profile and shared production transport', () => {
  it.each([
    { name: 'excludes metadata-only, test, inactive and tenant mailboxes', rows: excluded, expected: 0 },
    { name: 'includes explicitly shared production without metadata', rows: [...excluded, active], expected: 1 },
    { name: 'counts all matching mailboxes beyond the legacy limit', rows: Array.from({ length: 25 }, () => active), expected: 25 },
  ])('$name', async ({ rows, expected }) => {
    const calls = configure(rows)
    const result = await getCompanyActorConfiguration('company-a')
    expect(result.sharedProductionMailboxCount).toBe(expected)
    expect(calls).toEqual([{ method: 'HEAD', select: 'id', prefer: 'count=exact' }])
  })
})

// Exercise the real administrator page with synthetic results at the service boundaries.
const ports = vi.hoisted(() => ({ sender: vi.fn(), settings: vi.fn(), guard: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: ports.guard }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: async () => ({ id: 'company-a', name: 'Synthetic company' }),
  getCompanyGovernanceSummary: async () => ({ id: 'company-a', name: 'Synthetic company', status: 'onboarding', deleteBlockers: [] }),
  getCompanyStatusCopy: () => ({ description: 'Onboarding' }), normalizeCompanyStatus: () => 'onboarding',
}))
vi.mock('@/lib/analytics/customerPortfolio', () => ({ getPortfolioMonthForCompany: async () => ({}) }))
vi.mock('@/lib/ediel/actorTesting', () => ({ getActorTestingSummary: async () => null }))
vi.mock('@/lib/billing/providers/registry', () => ({ loadTenantInvoiceProviderSelection: async () => null }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getCompanyEmailSettings: ports.settings, getEffectiveSender: ports.sender }))
vi.mock('@/lib/email/dnsRecords', () => ({ getCompanyDnsRecords: async () => [] }))
vi.mock('@/lib/email/emailEvents', () => ({ getEmailEventRules: async () => [] }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplates: async () => [], DEFAULT_EMAIL_TEMPLATES: [], EMAIL_TEMPLATE_VARIABLES: [] }))
vi.mock('@/lib/email/communicationLogs', () => ({ getCompanyCommunicationLogs: async () => [] }))
vi.mock('@/lib/admin/websiteIntegrationOps', async original => ({ ...await original<typeof import('@/lib/admin/websiteIntegrationOps')>(), listWebhookSubscriptions: async () => [] }))
vi.mock('@/lib/opsMaster/readiness', () => ({ getTenantWebsiteReadiness: async () => null, listCompanyLegalTextVersions: async () => [] }))
vi.mock('@/lib/tenant/legalDefaults', () => ({ getTenantLegalDefaultStatus: async () => null }))
vi.mock('@/lib/contracts/canonical', () => ({ getCanonicalTenantContractReadiness: async () => null, getTenantLegalProfile: async () => null }))
vi.mock('@/app/admin/companies/[id]/TenantPlatformControls', () => ({ default: () => null }))
vi.mock('@/app/admin/companies/[id]/ediel-actions', () => ({ saveCompanyBrpAction: vi.fn(), saveCompanyEdielActorAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/company-profile-actions', () => ({ saveCompanyProfileAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/email-actions', () => ({ checkCompanyDomainVerificationAction: vi.fn(), resetEmailTemplateAction: vi.fn(), saveCompanyEmailSettingsAction: vi.fn(), seedDefaultCompanyEmailAction: vi.fn(), sendCompanyTestEmailAction: vi.fn(), startCompanyDomainVerificationAction: vi.fn(), updateEmailEventRuleAction: vi.fn(), updateEmailTemplateAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/legal-actions', () => ({ archiveLegalTextVersionAction: vi.fn(), createLegalTextVersionAction: vi.fn(), publishLegalTextVersionAction: vi.fn(), seedDefaultLegalPackageAction: vi.fn() }))
import Page from '@/app/admin/companies/[id]/page'

function edielSection(node: React.ReactNode): React.ReactElement | undefined {
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return
  if (typeof node.type === 'function' && node.type.name === 'CompanyEdielConfiguration') return node
  for (const child of React.Children.toArray(node.props.children)) {
    const section = edielSection(child)
    if (section) return section
  }
}

afterEach(() => vi.unstubAllGlobals())

it.each([
  { rows: excluded, environment: 'test', expected: 'nej', crowded: false },
  { rows: [active], environment: 'production', expected: 'ja', crowded: false },
  { rows: [active], environment: 'production', expected: 'ja', crowded: true },
])('reflects only active production registrations and routes on the live card ($environment, crowded $crowded)', async ({ rows, environment, expected, crowded }) => {
  vi.stubGlobal('React', React)
  ports.guard.mockResolvedValue({ email: 'admin@example.invalid' })
  ports.settings.mockResolvedValue({ sender_mode: 'disabled', is_active: true })
  configure(rows, environment, crowded)
  const section = edielSection(await Page({ params: Promise.resolve({ id: 'company-a' }) }))
  expect(section).toBeDefined()
  const html = renderToStaticMarkup(section!)
  expect(html).toContain(`Delad brevlåda: ${expected}`)
  expect(html).toContain(`Anslutning för avtalsärenden: ${expected}`)
  expect(html).toContain('Anslutning för mätvärden: nej')
  expect(html).toContain(`Aktiverade regler: ${expected}`)
})

it.each([
  { isPlatformAdmin: true, roles: ['super_admin'], visible: true },
  { isPlatformAdmin: true, roles: ['platform_admin'], visible: false },
  { isPlatformAdmin: false, roles: ['super_admin'], visible: false },
])('visar interna uppgifter i bolagskortet enbart för superadmin ($isPlatformAdmin, $roles)', async ({ isPlatformAdmin, roles, visible }) => {
  vi.stubGlobal('React', React)
  ports.guard.mockResolvedValue({ email: 'admin@example.invalid', isPlatformAdmin, roles })
  ports.settings.mockResolvedValue({ sender_mode: 'disabled', is_active: true })
  configure([active], 'production')
  const view = await Page({ params: Promise.resolve({ id: 'company-a' }) })
  const html = renderToStaticMarkup(edielSection(view)!)
  expect(html).toContain('Senast mottaget')
  expect(html).toContain('Senast skickat')
  expect(html.includes('id="route-profiles"')).toBe(visible)
  expect(html.includes('id="message-rules"')).toBe(visible)
  expect(html.includes('id="operational-health"')).toBe(visible)
  if (visible) expect(html).toMatch(/<details(?![^>]*\bopen\b)[^>]*><summary[^>]*>Visa tekniska detaljer/)
})
