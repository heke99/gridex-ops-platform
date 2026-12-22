// QB7 (owner decision 2026-12-19, 2): the sender page guides staff through the domain verification
// in three steps, states the status in text and which sender is used now. Display only; the
// verification itself runs in the server actions. Owner decision 2026-12-20 ("Alla kundmejl"):
// until the domain is verified no customer mail is sent; the page says so and shows the banner.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  settings: null as Row | null,
  records: [] as Row[],
  sender: null as Row | null,
  senderError: null as Error | null,
  senderCompanies: [] as string[],
  senderOptions: [] as unknown[],
  bannerCompanies: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))
vi.mock('@/components/admin/companies/CompanySettingsActionForm', () => ({
  default: ({ children, className }: { children: React.ReactNode; className?: string }) => React.createElement('form', { className }, children),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ email: 'personal@bolaget-a.se', permissions: ['users.write'] }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'company-a', isPlatformAdmin: false }) }))
vi.mock('@/lib/tenant/companyFTax', () => ({ readCompanyFTax: async () => ({ approved: null, approvedOn: null, note: null, legalCompanyId: null }) }))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getCompanyEmailSettings: async () => io.settings,
  getEffectiveSender: async (companyId: string, options: unknown) => {
    io.senderCompanies.push(companyId)
    io.senderOptions.push(options)
    if (io.senderError) throw io.senderError
    return io.sender
  },
}))
vi.mock('@/lib/email/dnsRecords', () => ({ getCompanyDnsRecords: async () => io.records }))
vi.mock('@/components/admin/email/VerifiedSenderRequiredBanner', () => ({
  default: ({ companyId, verificationHref }: { companyId: string; verificationHref?: string }) => {
    io.bannerCompanies.push(companyId)
    return React.createElement('div', { 'data-banner': companyId, 'data-href': verificationHref }, 'Kundmejl skickas bara från er verifierade domän.')
  },
}))
vi.mock('@/app/admin/company-settings/avsandare-och-f-skatt/actions', () => ({
  checkCompanySenderVerificationAction: vi.fn(), saveCompanyFTaxAction: vi.fn(), saveCompanySenderAction: vi.fn(), startCompanySenderVerificationAction: vi.fn(),
}))

import Page from '@/app/admin/company-settings/avsandare-och-f-skatt/page'

async function html() {
  return renderToStaticMarkup(await Page())
}

const record = (extra: Row) => ({ id: `r-${String(extra.name)}`, company_id: 'company-a', email_setting_id: 's-a', priority: null, status: 'pending', last_checked_at: null, created_at: '', ...extra })

beforeEach(() => {
  io.settings = { company_id: 'company-a', sender_name: 'Kundtjänst A', sender_email: 'kundtjanst@bolaget-a.se', domain: 'bolaget-a.se',
    reply_to_email: 'svar@bolaget-a.se', support_email: null, verification_status: 'pending_dns', readiness_notes: [] }
  io.records = [
    record({ record_type: 'TXT', name: 'resend._domainkey.bolaget-a.se', value: 'p=MIGfMA0GCSq' }),
    record({ record_type: 'MX', name: 'send.bolaget-a.se', value: 'feedback-smtp.eu-west-1.amazonses.com', priority: 10 }),
  ]
  io.sender = { from: 'Elbolaget A via Plattformen <noreply@plattform.example>', mode: 'fallback', replyTo: 'svar@bolaget-a.se' }
  io.senderError = null
  io.senderCompanies = []
  io.senderOptions = []
  io.bannerCompanies = []
})

describe('avsändarsidan', () => {
  it('visar de tre stegen, status i text och att inga kundmejl skickas tills domänen är verifierad', async () => {
    const page = await html()
    expect(page).toContain('Steg 1. Ange domän och avsändare')
    expect(page).toContain('Steg 2. Lägg in DNS-posterna hos er domänleverantör')
    expect(page).toContain('Steg 3. Klicka på Kontrollera')
    expect(page).toContain('Väntar på DNS')
    expect(page).toContain('Ingen avsändare för kundmejl ännu. Kundmejlen väntar och skickas när domänen är verifierad.')
    expect(page).not.toContain('noreply@plattform.example')
    expect(page).toMatch(/Tills domänen är verifierad<\/strong> skickas ingen e-post till kunderna – inte heller avtalsbekräftelser/)
    expect(page).toContain('inställningen för plattformens avsändare gäller numera bara sådana mejl')
    expect(page).toContain('data-banner="company-a"')
    expect(page).toContain('data-href="#avsandare-verifiering"')
    expect(page).toContain('id="avsandare-verifiering"')
    expect(io.bannerCompanies).toEqual(['company-a'])
    expect(io.senderOptions).toEqual([{ audience: 'customer' }])
    expect(page).toMatch(/<th scope="col"[^>]*>Typ<\/th><th scope="col"[^>]*>Namn<\/th><th scope="col"[^>]*>Värde<\/th>/)
    expect(page).toContain('aria-label="Kopiera värdet för TXT-posten resend._domainkey.bolaget-a.se"')
    expect(page).toContain('aria-label="Kopiera namnet för MX-posten send.bolaget-a.se"')
    expect(page).toMatch(/select-all[^>]*>p=MIGfMA0GCSq<\/code>/)
    expect(page).toMatch(/>Kontrollera<\/button>/)
    expect(io.senderCompanies).toEqual(['company-a'])
  })

  it('varnar för en andra SPF-post bara när en SPF-post ska läggas in', async () => {
    expect(await html()).not.toContain('Finns det redan en SPF-post?')
    io.records.push(record({ record_type: 'TXT', name: 'bolaget-a.se', value: 'v=spf1 include:amazonses.com ~all' }))
    const page = await html()
    expect(page).toContain('Finns det redan en SPF-post?')
    expect(page).toContain('Skapa då ingen ny.')
  })

  it('databasens text visas aldrig när avsändaren inte kan läsas', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.senderError = Object.assign(new Error('permission denied for table company_email_settings'), { code: '42501' })
    const page = await html()
    expect(page).toContain('Avsändaren kunde inte läsas.')
    expect(page).not.toContain('company_email_settings')
    log.mockRestore()
  })

  it('utan sparad domän: Ej påbörjad och inga DNS-poster eller Kontrollera-knapp', async () => {
    io.settings = null
    io.records = []
    const page = await html()
    expect(page).toContain('Ej påbörjad')
    expect(page).toContain('Spara domänen i steg 1 först.')
    expect(page).not.toMatch(/>Kontrollera<\/button>/)
  })

  it('misslyckad verifiering visar orsaken', async () => {
    io.settings = { ...io.settings, verification_status: 'failed', readiness_notes: ['DKIM är inte verifierad hos Resend ännu.'] }
    io.records[0].status = 'failed'
    const page = await html()
    expect(page).toContain('Misslyckad')
    expect(page).toContain('Därför misslyckades verifieringen')
    expect(page).toContain('DKIM är inte verifierad hos Resend ännu.')
    expect(page).toContain('TXT-posten resend._domainkey.bolaget-a.se hittades inte eller har fel värde.')
  })

  it('verifierad domän: bolagets egen avsändare', async () => {
    io.settings = { ...io.settings, verification_status: 'verified' }
    io.sender = { from: 'Kundtjänst A <kundtjanst@bolaget-a.se>', mode: 'verified_domain', replyTo: 'svar@bolaget-a.se' }
    const page = await html()
    expect(page).toContain('Verifierad')
    expect(page).toContain('Bolagets egen avsändare')
    expect(page).toContain('Kundtjänst A &lt;kundtjanst@bolaget-a.se&gt;')
  })
})
