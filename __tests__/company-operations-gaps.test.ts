// Plan 20261219: en vy som visar vad varje bolag saknar för drift. Utökar "Juridik per bolag".
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ facts: [] as unknown[], offers: [] as unknown[], fail: false, templateErrors: 0 as number | null, invoice: null as unknown, numbers: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ email: 'a@b.se' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/legal/legalReadinessOverview', () => ({ listTenantLegalReadiness: async () => [], listFailedWebsiteApplications: async () => ({ total: 0, byErrorCode: [], byErrorStage: [], recent: [] }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => io.fail ? { data: null, error: { message: 'nere' } } : { data: io.facts, error: null } } }))
vi.mock('@/lib/legal/tenantLegalChoices', () => ({ listPublishedOfferLegalStatus: async () => io.offers }))
vi.mock('@/lib/contract-documents/publishedStatus', () => ({ publishedTemplateErrorCount: async () => io.templateErrors }))
vi.mock('@/lib/billing/invoiceInformationStore', () => ({ loadCompanyInvoiceInformation: async () => { if (!io.invoice) throw new Error('nere'); return io.invoice } }))
vi.mock('@/lib/billing/invoiceNumberSeries', () => ({ readInvoiceNumberSeries: async () => { if (!io.numbers) throw new Error('nere'); return io.numbers } }))

import LegalReadinessPage from '@/app/admin/platform/legal-readiness/page'
import { listCompanyOperationsGaps } from '@/lib/legal/companyOperationsGaps'

const offer = (extra: Record<string, unknown> = {}) => ({ id: 'o', name: 'Rörligt', contract_type: 'variable_monthly', customer_type: 'private', snapshot: {}, ...extra })
const complete = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  company_id: id, company_name: name, phone: '010', website: 'https://a.test', support_email: 'k@a.test', has_owner: true, payment_method_count: 2,
  email_settings: { is_active: true, sender_mode: 'verified_domain', fallback_allowed: false, verification_status: 'verified', sender_email: 'k@a.test', sender_name: 'A', domain: 'a.test' },
  templates: [{ product_key: 'rorligt_manadspris', customer_kind: 'private', version_id: 'v1' }], offers: [offer()], ...extra })
const invoice = (extra: Record<string, unknown> = {}) => ({
  company: { legalName: 'A AB', slug: 'a', phone: '010', email: 'k@a.test', serviceHours: null, otherServices: 'x', compensationTerms: 'x',
    averageConsumerKwhPerYear: 20000, averageBusinessKwhPerYear: 20000, averageUserBasis: 'x', ...extra },
  energyMix: [2025, 2024].map((year) => ({ year, revision: 1, noSales: false, fossilPercent: 0, renewablePercent: 100, nuclearPercent: 0, co2GramsPerKwh: 0,
    nuclearWasteGramsPerKwh: 0, guaranteesOfOriginPercent: 100, basis: 'guarantees_of_origin', source: 'källa' })), salesYears: [2025] })
const numbers = (extra: Record<string, unknown> = {}) => ({ provider: 'nordfin', environment: 'production', series: { prefix: 'FA', nextNumber: 1, padding: 6 }, earlier: null, lowestNext: 1, ...extra })
const areas = async () => (await listCompanyOperationsGaps()).map((row) => [row.companyName, row.gaps.map((gap) => gap.area)])

beforeEach(() => { vi.stubGlobal('React', React); io.facts = []; io.offers = []; io.fail = false; io.templateErrors = 0; io.invoice = invoice(); io.numbers = numbers() })

describe('vad varje bolag saknar för drift', () => {
  it('ett komplett bolag har inga brister och ett tomt bolag har alla', async () => {
    io.facts = [complete('a', 'Bolag A'), complete('b', 'Bolag B', { phone: null, website: null, support_email: null, has_owner: false, payment_method_count: 0, email_settings: null, templates: [] })]
    expect(await areas()).toEqual([['Bolag A', []],
      ['Bolag B', ['Ägare', 'E-postdomän', 'Telefon', 'Webbplats', 'E-post till kundtjänst', 'Betalsätt', 'Avtalsmallar']]])
  })
  it('nummerserie och vald fakturapartner krävs, och ett läsfel visas som läsfel', async () => {
    io.facts = [complete('a', 'A')]
    const gaps = async (value: unknown) => { io.numbers = value; return (await listCompanyOperationsGaps())[0].gaps }
    expect(await gaps(numbers({ series: null }))).toEqual([{ area: 'Fakturanummer', text: 'Nummerserie för fakturor saknas i produktion.', where: 'Fakturering, Faktureringsinställningar' }])
    expect(await gaps(numbers({ environment: null, series: null }))).toEqual([expect.objectContaining({ area: 'Fakturapartner', text: expect.stringContaining('är inte vald') })])
    expect(await gaps(null)).toEqual([expect.objectContaining({ area: 'Fakturanummer', text: expect.stringContaining('kunde inte läsas') })])
  })
  it('ett betalsätt räcker inte, och ett overifierat avsändarnamn räknas inte som domän', async () => {
    io.facts = [complete('a', 'A', { payment_method_count: 1, email_settings: { ...complete('a', 'A').email_settings, sender_email: 'k@annan.test' } })]
    expect(await areas()).toEqual([['A', ['E-postdomän', 'Betalsätt']]])
  })
  it('fakturainformationens luckor visas med plats, och ett läsfel visas som läsfel', async () => {
    io.facts = [complete('a', 'A')]
    io.invoice = invoice({ slug: null })
    const [row] = await listCompanyOperationsGaps()
    expect(row.gaps.length).toBeGreaterThan(0)
    expect(row.gaps.every((gap) => gap.area === 'Fakturainformation' && gap.where)).toBe(true)
    io.invoice = null
    expect((await listCompanyOperationsGaps())[0].gaps).toEqual([expect.objectContaining({ area: 'Fakturainformation', text: expect.stringContaining('kunde inte läsas') })])
  })
  it('varje kundtyp som avtalet säljs till behöver en mall, och en gammal mall måste publiceras om', async () => {
    io.facts = [complete('a', 'A', { offers: [offer({ customer_type: 'both' })] })]
    io.templateErrors = 2
    expect((await listCompanyOperationsGaps())[0].gaps.map((gap) => gap.text)).toEqual([
      expect.stringMatching(/för företag har ingen publicerad avtalsmall/), expect.stringMatching(/för privatkund uppfyller inte dagens krav/)])
  })
  it('avtal med ändrade villkor och en tredelad mix måste publiceras på nytt, bara hos rätt bolag', async () => {
    io.facts = [complete('a', 'A', { offers: [offer(), offer({ name: 'Trippel', contract_type: 'mixed', snapshot: { spot_weight_percent: 40, portfolio_weight_percent: 30, fixed_weight_percent: 30 } })] }), complete('b', 'B')]
    io.offers = [{ company_id: 'a', offer_name: 'Rörligt', outdated_modules: ['terms'] }, { company_id: 'b', offer_name: 'Rörligt', outdated_modules: [] }]
    const [a, b] = await listCompanyOperationsGaps()
    expect(a.gaps.map((gap) => [gap.area, gap.text])).toEqual([['Publicerade avtal', expect.stringMatching(/^Trippel: Mixen kan inte säljas/)], ['Publicerade avtal', expect.stringMatching(/^Rörligt: villkoren har ändrats/)]])
    expect(b.gaps).toEqual([])
  })
  it('ett gammalt villkorspaket som stoppar signeringslänkar visas med orsaken', async () => {
    io.facts = [complete('a', 'A')]
    io.offers = [{ company_id: 'a', offer_name: 'Rörligt', outdated_modules: [], withdrawal_problem: 'missing' }, { company_id: 'a', offer_name: 'Rörligt', outdated_modules: ['withdrawal_right'], withdrawal_problem: 'own_text' }]
    expect((await listCompanyOperationsGaps())[0].gaps.map((gap) => gap.text)).toEqual([
      expect.stringMatching(/^Rörligt: Signeringslänkar kan inte skickas, eftersom villkoren saknar/), expect.stringMatching(/^Rörligt: .*bolagets egen hela text/)])
  })
})

describe('sidan Juridik per bolag', () => {
  it('visar bristerna med länk och utan interna id:n i texten', async () => {
    io.facts = [complete('bolag-id-1', 'Bolag A', { has_owner: false })]
    const html = renderToStaticMarkup(await LegalReadinessPage())
    expect(html).toContain('Vad varje bolag saknar för drift')
    expect(html).toContain('href="/admin/companies/bolag-id-1/users"')
    expect(html.replace(/<[^>]*>/g, '')).not.toContain('bolag-id-1')
  })
  it('säger att uppgifterna inte kunde läsas i stället för att inget saknas', async () => {
    io.fail = true
    expect(renderToStaticMarkup(await LegalReadinessPage())).toContain('Uppgifterna kunde inte läsas')
  })
})
