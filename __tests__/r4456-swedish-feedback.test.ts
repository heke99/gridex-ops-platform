// r4456: 19.4
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import AuthDiagnosticsPage from '@/app/admin/system/auth-diagnostics/page'
import MarketSourcesPage from '@/app/admin/pricing/market-sources/page'
import PortalInvoicesPage from '@/app/portal/fakturor/page'
import ManualMailboxesPage from '@/app/admin/manual-mailboxes/page'

const failure = 'permission denied for table invoices PRIVATE_DETAIL'
const invoices = ['failed', 'void', 'paid', 'unexpected_status'].map((status, i) => Object.freeze({
  id: 'invoice-' + i, status, invoice_number: 'F-' + i, currency: 'SEK', amount_inc_vat: 103,
}))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => ({ companyId: 'company', customerIds: ['customer'] }) }))
vi.mock('@/lib/customer-portal/displayBranding', () => ({ portalDisplayBranding: () => ({ brandName: 'Testel' }) }))
vi.mock('@/lib/customer-portal/invoiceHistory', () => ({ listPortalInvoiceHistory: async () => ({ invoices }) }))
vi.mock('@/lib/customer-portal/firstInvoicePeriod', () => ({ readPortalFirstInvoicePeriod: vi.fn() }))
vi.mock('@/lib/billing/readInvoiceEdielReview', () => ({ readPortalInvoiceReviewMonths: async () => [] }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/CompanySelect', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({}), requirePlatformAdminAccess: async () => ({ email: 'test@example.invalid' }) }))
vi.mock('@/app/admin/manual-mailboxes/actions', () => ({ saveManualMailboxAction: vi.fn(), toggleManualMailboxAction: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from() {
    const query = {
      then: (resolve: (result: unknown) => void) => resolve({ error: { message: failure } }),
      select: () => query, order: () => query,
      limit: async () => ({ data: [Object.freeze({
        id: 'box', mailbox_type: 'general_manual_operations', environment: 'production', last_error: failure,
      })] }),
    }
    return query
  },
} }))

it('visar vad kunden kan göra när fakturastatus inte går att tolka', async () => {
  const html = renderToStaticMarkup(await PortalInvoicesPage())
  expect(html).toContain('Kontakta kundservice')
  expect(html).toContain('Ogiltig')
  expect(html).toContain('Betald')
  expect(html).not.toMatch(/failed|unexpected_status|>void</)
  expect(invoices.map(row => row.status)).toEqual(['failed', 'void', 'paid', 'unexpected_status'])
})

it('visar hjälp vid brevlådefel och behåller den bakomliggande miljön i formuläret', async () => {
  const html = renderToStaticMarkup(await ManualMailboxesPage({
    searchParams: Promise.resolve({ status: 'error', message: failure }),
  }))
  expect(html).toContain('Kontrollera brevlådans inställningar')
  expect(html).not.toMatch(/permission denied|PRIVATE_DETAIL|>production</)
  expect(html).toContain('value="production"')
})

vi.mock('@/lib/auth/systemAccounts', () => ({ excludeSystemAccounts: (query: unknown) => query }))
vi.mock('@/lib/supabase/adminHealth', () => ({ assertSupabaseAdminHealth: async () => { throw new Error(failure) } }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'company' }) }))
vi.mock('@/app/admin/pricing/market-sources/actions', () => ({
  saveMarketSourcePolicyAction: vi.fn(), testMarketSourceConnectionAction: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  from() {
    return { select: () => ({
      order: async () => ({ data: [{ source_key: 'spot', source_name: 'Testpris', status: 'active' }] }),
      eq: async () => ({ data: [{ source_key: 'spot', last_error: failure }] }),
    }) }
  },
}) }))

it('skiljer på fel vid inloggningskontroll och uteblivna antal', async () => {
  const html = renderToStaticMarkup(await AuthDiagnosticsPage())
  expect(html).toContain('Kontrollera serverns anslutning')
  expect(html.match(/Antalet kunde inte läsas/g)).toHaveLength(6)
  expect(html).not.toMatch(/permission denied|PRIVATE_DETAIL|>0<|user_profiles/)
})

it('visar svenska tidsintervall och skickar fortsatt originalvärden från prisformuläret', async () => {
  const html = renderToStaticMarkup(await MarketSourcesPage())
  expect(html).toContain('Kontrollera priskällans inställningar')
  expect(html).toContain('Kvart')
  for (const code of ['monthly', 'hourly', 'quarterly']) {
    expect(html).toContain('value="' + code + '"')
  }
  // OPS-142: valen för framtida pris påverkade inget och är borttagna.
  expect(html).not.toMatch(/forecast_policy|require_forecast|Prognosinställning/)
  expect(html).not.toMatch(/PRIVATE_DETAIL|>monthly<|>hourly<|>quarterly<|Forecast-policy/)
})
