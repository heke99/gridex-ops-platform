// No Ediel masterplan ID: owner decision 2026-12-02: tenant billing configuration in OPS
// Proved by rendering the real server pages:
// - the billing page replaces the generic invoice_group_issuer_terms_missing message with an actionable notice that
//   links to /admin/billing/settings when the company's terms/profile are missing, and keeps the generic message
//   when the settings are complete;
// - the settings page reads exactly the selected company, shows what is missing, and offers the save button only to
//   an actor who may manage billing settings (read-only otherwise);
// - owner decision 2026-12-03: the page lists the selected company's documented deviations from the consumer 28th
//   rule and offers document/revoke forms, disabled without billing.settings.manage.
import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const ports = vi.hoisted(() => ({
  missing: [] as string[],
  settingsReads: [] as string[],
  canManage: true,
  companyId: 'company-a' as string | null,
  deviationReads: [] as string[],
  provider: 'capway_aptic',
  numbers: null as unknown,
}))
vi.mock('@/lib/billing/invoiceNumberSeries', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceNumberSeries')>(),
  readInvoiceNumberSeries: vi.fn(async () => { if (!ports.numbers) throw new Error('nere'); return ports.numbers }),
}))
vi.mock('@/lib/billing/invoiceDueDayDeviations', () => ({
  listDueDayDeviations: vi.fn(async (companyId: string) => {
    ports.deviationReads.push(companyId)
    return { items: [{ id: '00000000-0000-4000-8000-0000000000d1', customerId: 'cust-1', customerName: 'Anna Kund',
      basis: 'Avtalad förfallodag den 1:a', documentReference: 'AVTAL-117', documentedBy: 'u', documentedAt: '2026-11-30T12:00:00Z',
      validFrom: '2026-12-01', validTo: '2027-11-30', revokedAt: null, revokeReason: null }], nextCursor: null }
  }),
}))
vi.mock('next/navigation', () => ({ redirect: vi.fn((target: string): never => { throw new Error(`REDIRECT:${target}`) }), unstable_rethrow: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentOperationalAction: vi.fn(async (requirement: string[]) => requirement.includes('billing.settings.manage') ? ports.canManage : true),
  canPresentCompanyOperationalAction: vi.fn(async () => true),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: vi.fn(), isPlatformAdminContext: () => false }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({
  requirePermissionServer: vi.fn(async () => ({ userId: 'actor', email: null, permissions: ['billing_underlay.read', 'billing_underlay.export'] })),
  requireAnyPermissionServer: vi.fn(async () => ({ userId: 'actor', email: null, permissions: ['billing_underlay.read'] })),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: vi.fn(async () => ({ companyId: ports.companyId })) }))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: vi.fn(async (id: string) => ({ id, name: 'Elbolaget', legal_name: 'Elbolaget AB', org_number: '556677-8899', vat_number: null, address_line_1: 'Gatan 1', postal_code: '111 22', city: 'Stockholm' })),
  requireCompanyOperationalForWrites: vi.fn(),
}))
vi.mock('@/lib/billing/billingSettings', () => ({
  loadCompanyBillingSettings: vi.fn(async (companyId: string) => {
    ports.settingsReads.push(companyId)
    return {
      revision: ports.missing.length ? 0 : 2, savedAt: ports.missing.length ? null : '2026-12-02T10:00:00.000Z',
      values: ports.missing.length ? null : { paymentTermsDueDays: 30, distributionMethod: 'customer_choice', ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' },
      profileId: ports.missing.length ? null : 'ops:company-a:r2', missing: ports.missing,
    }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: [], error: null }) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'actor', email: 'synthetic@example.invalid' } } })) },
})) }))
vi.mock('@/lib/billing/invoiceReviewData', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceReviewData')>(),
  listInvoiceReviewRows: async () => [],
}))
vi.mock('@/lib/billing/invoiceApprovalSelection', () => ({ readInvoiceApprovalSelection: vi.fn(async () => null) }))
vi.mock('@/app/admin/billing/actions', () => ({
  approveAndSendReadyInvoicesAction: vi.fn(), prepareInvoiceDraftsAction: vi.fn(),
  approveConsolidatedInvoiceDraftAction: vi.fn(), issueConsolidatedInvoiceAction: vi.fn(),
}))
vi.mock('@/app/admin/billing/group-invoice-files/actions', () => ({ createConsolidatedInvoiceNeutralFileAction: vi.fn() }))
vi.mock('@/lib/billing/providers/registry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/billing/providers/registry')>(),
  loadTenantInvoiceProviderSelection: vi.fn(async () => ({ invoice_export_target_system: ports.provider, billing_provider_environment: 'test', invoice_export_enabled: true })),
}))
vi.mock('@/lib/billing/invoiceDispatchPeriodReconciliation', () => ({ readInvoiceDispatchPeriodStatus: vi.fn(async () => null) }))
vi.mock('@/lib/billing/readInvoiceEdielReview', () => ({ readInvoiceEdielReviewSources: vi.fn(async () => null) }))

import BillingPage from '@/app/admin/billing/page'
import BillingSettingsPage from '@/app/admin/billing/settings/page'

async function html(element: Promise<React.ReactElement>) {
  const stream = await renderToReadableStream(await element)
  await stream.allReady
  return new Response(stream).text()
}
const GENERIC = 'Bekräftade betalvillkor saknas för samlingsfakturan.'

const numbers = (extra = {}) => ({ provider: 'nordfin', environment: 'test', series: { prefix: 'FA', nextNumber: 1002, padding: 6 }, earlier: null, lowestNext: 1002, ...extra })

beforeEach(() => {
  ports.missing = ['payment_terms', 'invoice_profile_id']
  ports.settingsReads = []
  ports.deviationReads = []
  ports.canManage = true
  ports.companyId = 'company-a'
  ports.provider = 'capway_aptic'
  ports.numbers = numbers()
})

describe('billing page', () => {
  it('turns invoice_group_issuer_terms_missing into a notice that links to the settings page', async () => {
    const page = await html(BillingPage({ searchParams: Promise.resolve({ month: '2026-11', group_error: 'invoice_group_issuer_terms_missing' }) }))
    expect(page).toContain('Betalvillkor eller fakturaprofil saknas för bolaget')
    expect(page).toContain('href="/admin/billing/settings"')
    expect(page).toContain('betalvillkor (antal dagar), sparad fakturaprofil')
    expect(page).not.toContain(GENERIC)
    expect(ports.settingsReads).toEqual(['company-a'])
  })

  it('shows the notice before any preparation while settings are missing', async () => {
    const page = await html(BillingPage({ searchParams: Promise.resolve({ month: '2026-11' }) }))
    expect(page).toContain('Samlingsfakturor kan inte beredas förrän bolagets betalvillkor och fakturaprofil är sparade.')
  })

  it('keeps the generic refusal and no notice when the settings are complete', async () => {
    ports.missing = []
    const page = await html(BillingPage({ searchParams: Promise.resolve({ month: '2026-11', group_error: 'invoice_group_issuer_terms_missing' }) }))
    expect(page).toContain(GENERIC)
    expect(page).not.toContain('href="/admin/billing/settings"')
  })
})

describe('number series for invoices', () => {
  it('stops the file with a link until the company has a series', async () => {
    ports.missing = []; ports.provider = 'nordfin'; ports.numbers = numbers({ series: null, lowestNext: 1 })
    const page = await html(BillingPage({ searchParams: Promise.resolve({ month: '2026-11' }) }))
    expect(page).toContain('Bolaget har ingen nummerserie för fakturor i den valda miljön.')
    expect(page).toContain('href="/admin/billing/settings#nummerserie"')
    expect(page).not.toContain('Skapa fakturafil</button>')
    ports.numbers = numbers()
    expect(await html(BillingPage({ searchParams: Promise.resolve({ month: '2026-11' }) }))).not.toContain('ingen nummerserie')
  })

  it('is set up on the settings page, shows the next number, and asks for the environment first', async () => {
    const page = await html(BillingSettingsPage())
    expect(page).toContain('FA-001002')
    expect(page).toMatch(/name="next_number"[^>]*min="1002"|min="1002"[^>]*name="next_number"/)
    ports.numbers = numbers({ series: null, lowestNext: 1 })
    expect(await html(BillingSettingsPage())).toContain('Lägg upp nummerserien')
    ports.canManage = false
    expect(await html(BillingSettingsPage())).not.toContain('Lägg upp nummerserien')
    ports.numbers = numbers({ environment: null, series: null })
    expect(await html(BillingSettingsPage())).toContain('Välj först fakturaleverantör och miljö')
    ports.numbers = null
    expect(await html(BillingSettingsPage())).toContain('Nummerserien kunde inte läsas')
  })
})

describe('billing settings page', () => {
  it('links the issuer to company settings for a reader who may open them', async () => {
    const { requireAnyPermissionServer } = await import('@/lib/auth/requirePermissionServer')
    vi.mocked(requireAnyPermissionServer).mockResolvedValueOnce({ userId: 'actor', email: null, permissions: ['billing_underlay.read', 'users.read'] } as never)
    expect(await html(BillingSettingsPage())).toContain('href="/admin/company-settings#company-details"')
  })

  it('reads the selected company, lists what is missing and offers the labelled form to a manager', async () => {
    const page = await html(BillingSettingsPage())
    expect(ports.settingsReads).toEqual(['company-a'])
    expect(page).toContain('Inställningarna är inte kompletta')
    expect(page).toContain('Betalvillkor (antal dagar)')
    expect(page).toMatch(/<label[^>]*for="billing-payment-terms"/)
    expect(page).toMatch(/name="expected_company_id" value="company-a"/)
    expect(page).toContain('Spara faktureringsinställningar')
    expect(page).toContain('Elbolaget AB')
    // The reader cannot open company settings, so the page names who can change the issuer instead of linking.
    expect(page).not.toContain('href="/admin/company-settings')
    expect(page).toContain('Kontakta bolagets administratör')
    expect(ports.deviationReads).toEqual(['company-a'])
    expect(page).toContain('Avvikelse från förfallodag den 28:e')
    expect(page).toContain('Anna Kund')
    expect(page).toContain('AVTAL-117')
    expect(page).toMatch(/<button type="submit"[^>]*>Dokumentera avvikelse/)
    expect(page).not.toMatch(/<button type="submit" disabled=""[^>]*>Dokumentera avvikelse/)
  })

  it('is read-only without billing.settings.manage', async () => {
    ports.canManage = false
    ports.missing = []
    const page = await html(BillingSettingsPage())
    expect(page).toContain('Inställningarna är kompletta')
    expect(page).toContain('Du kan se inställningarna men inte ändra dem.')
    expect(page).not.toContain('Spara faktureringsinställningar')
    expect(page).toMatch(/<button type="submit" disabled=""[^>]*>Dokumentera avvikelse/)
    expect(page).toMatch(/<button type="submit" disabled=""[^>]*>Återkalla/)
  })

  it('reads nothing without a selected company', async () => {
    ports.companyId = null
    const page = await html(BillingSettingsPage())
    expect(page).toContain('Välj ett bolag för att se och ändra faktureringsinställningar.')
    expect(ports.settingsReads).toEqual([])
    expect(ports.deviationReads).toEqual([])
  })
})
