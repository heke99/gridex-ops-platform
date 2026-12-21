// finding: UI-2026-12-02-08 and UI-2026-12-02-02 on the company detail page
// (previously claimed, taken over 2026-12-02). "This month" in the operational
// stats follows the Swedish calendar month and its start instant, and the
// communication log shows Stockholm wall time on a UTC server.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
const ports = vi.hoisted(() => ({ sender: vi.fn(), settings: vi.fn(), guard: vi.fn(), portfolio: vi.fn(),
  gte: [] as Array<{ table: string; column: string; value: unknown }> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const q: Record<string, unknown> = { select: () => q, eq: () => q, in: () => q, order: () => q, range: () => q,
    gte: (column: string, value: unknown) => { ports.gte.push({ table, column, value }); return q },
    maybeSingle: async () => ({ data: null, error: null }), then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve) }
  return q
} } }))
vi.mock('@/lib/analytics/customerPortfolio', () => ({ getPortfolioMonthForCompany: ports.portfolio }))
vi.mock('@/lib/email/communicationLogs', () => ({ getCompanyCommunicationLogs: async () => [{ id: 'log-1', created_at: '2026-11-30T23:30:00Z',
  customer_number: 'K-1', event_key: 'synthetic', recipient_email: 'kund@example.invalid', status: 'sent', error_message: null }] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: ports.guard }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: async () => ({ id: 'synthetic-company', name: 'Synthetic company' }),
  getCompanyGovernanceSummary: async () => ({ id: 'synthetic-company', name: 'Synthetic company', status: 'onboarding', deleteBlockers: [] }),
  getCompanyStatusCopy: () => ({ description: 'Onboarding' }), normalizeCompanyStatus: () => 'onboarding',
}))
vi.mock('@/lib/ediel/actorTesting', () => ({ getActorTestingSummary: async () => null }))
vi.mock('@/lib/billing/providers/registry', () => ({ loadTenantInvoiceProviderSelection: async () => null }))
vi.mock('@/lib/ediel/companyActorConfiguration', () => ({ getCompanyActorConfiguration: async () => ({ actors: [], brpSettings: [], routes: [], mailboxes: [], certificates: [] }) }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getCompanyEmailSettings: ports.settings, getEffectiveSender: ports.sender }))
vi.mock('@/lib/email/dnsRecords', () => ({ getCompanyDnsRecords: async () => [] }))
vi.mock('@/lib/email/emailEvents', () => ({ getEmailEventRules: async () => [] }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplates: async () => [], DEFAULT_EMAIL_TEMPLATES: [], EMAIL_TEMPLATE_VARIABLES: [] }))
vi.mock('@/lib/admin/websiteIntegrationOps', async original => ({ ...await original<typeof import('@/lib/admin/websiteIntegrationOps')>(), listWebhookSubscriptions: async () => [] }))
vi.mock('@/lib/opsMaster/readiness', () => ({ getTenantWebsiteReadiness: async () => null, listCompanyLegalTextVersions: async () => [] }))
vi.mock('@/lib/tenant/legalDefaults', () => ({ getTenantLegalDefaultStatus: async () => null }))
vi.mock('@/lib/contracts/canonical', () => ({ getCanonicalTenantContractReadiness: async () => null, getTenantLegalProfile: async () => null }))
vi.mock('@/app/admin/companies/[id]/TenantPlatformControls', () => ({ default: () => null }))
// The held-mail banner is an async server component with its own behaviour test.
vi.mock('@/components/admin/email/VerifiedSenderRequiredBanner', () => ({ default: () => null }))
vi.mock('@/app/admin/companies/[id]/ediel-actions', () => ({ saveCompanyBrpAction: vi.fn(), saveCompanyEdielActorAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/company-profile-actions', () => ({ reviewCompanyLegalProfileAction: vi.fn(), saveCompanyProfileAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/email-actions', () => ({ checkCompanyDomainVerificationAction: vi.fn(), resetEmailTemplateAction: vi.fn(), saveCompanyEmailSettingsAction: vi.fn(), seedDefaultCompanyEmailAction: vi.fn(), sendCompanyTestEmailAction: vi.fn(), startCompanyDomainVerificationAction: vi.fn(), updateEmailEventRuleAction: vi.fn(), updateEmailTemplateAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/legal-actions', () => ({ archiveLegalTextVersionAction: vi.fn(), createLegalTextVersionAction: vi.fn(), publishLegalTextVersionAction: vi.fn(), seedDefaultLegalPackageAction: vi.fn() }))
import Page from '@/app/admin/companies/[id]/page'

const previousTz = process.env.TZ
beforeAll(() => { process.env.TZ = 'UTC' })
afterAll(() => { process.env.TZ = previousTz })
beforeEach(() => {
  vi.stubGlobal('React', React)
  ports.guard.mockReset().mockResolvedValue({ email: 'actor@example.invalid' })
  ports.settings.mockReset().mockResolvedValue({ sender_mode: 'verified_domain', is_active: true })
  ports.sender.mockReset().mockResolvedValue({ email: 'noreply@example.invalid', name: 'Synthetic' })
  ports.portfolio.mockReset().mockResolvedValue({ newCustomers: 3, churnedCustomers: 1 })
  ports.gte = []
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function findEmail(node: React.ReactNode): React.ReactElement | undefined {
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return
  if (typeof node.type === 'function' && node.type.name === 'CompanyEmailSection') return node
  for (const child of React.Children.toArray(node.props.children)) { const result = findEmail(child); if (result) return result }
}
const load = () => Page({ params: Promise.resolve({ id: 'synthetic-company' }) })

describe('company detail on a UTC server in the first Swedish hour of December', () => {
  it('reads the Swedish month for new customers and counts mail from the Swedish month start', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-30T23:30:00Z'), toFake: ['Date'] })
    await load()
    const month = String(ports.portfolio.mock.calls[0]?.[1] ?? '')
    expect(month.slice(0, 7)).toBe('2026-12')
    expect(ports.gte).toContainEqual({ table: 'tenant_email_outbox', column: 'sent_at', value: '2026-11-30T23:00:00.000Z' })
  })

  it('keeps November earlier the same Swedish evening', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-30T22:30:00Z'), toFake: ['Date'] })
    await load()
    expect(String(ports.portfolio.mock.calls[0]?.[1] ?? '').slice(0, 7)).toBe('2026-11')
    expect(ports.gte).toContainEqual({ table: 'tenant_email_outbox', column: 'sent_at', value: '2026-10-31T23:00:00.000Z' })
  })

  it('shows communication log times in Stockholm time', async () => {
    const email = findEmail(await load())
    expect(email).toBeDefined()
    const html = renderToStaticMarkup(email!)
    expect(html).toContain('2026-12-01 00:30:00')
    expect(html).not.toContain('2026-11-30 23:30:00')
  })
})
