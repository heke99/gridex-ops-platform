// Owner request 2026-12-20: the contract template for 100 % portfolio (förvaltat) contracts,
// product key portfoljpris. Both starter templates parse, pass publish validation and render to
// HTML and PDF for a private customer, a sole trader (enskild firma) and an AB, with and without a
// campaign, a term and a company phone number. No field stays unresolved and no "XXX" reaches a
// customer. The variable and managed shares of Mixpris Förvaltat are never printed. Two companies.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { loadStarterContractTemplate, NEWLY_WRITTEN_STARTER_PRODUCTS } from '@/lib/contract-documents/starterTemplates'
import { parseContractTemplate } from '@/lib/contract-documents/format'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { renderContractDocument, plainText, type RenderedContractDocument } from '@/lib/contract-documents/render'
import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import {
  contractDocumentCheckbox,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
} from '@/lib/contract-documents/registry'
import { contractDocumentField, contractFieldAppliesTo, contractFieldRequiredIn } from '@/lib/contract-documents/fields'
import { COMPANY_A, COMPANY_B, ISSUED_AT, syntheticValues, templateInput } from './helpers/contractDocumentFixtures'

type Customer = 'private' | 'sole_trader' | 'company'
const CUSTOMERS: Customer[] = ['private', 'sole_trader', 'company']

function allText(doc: RenderedContractDocument): string {
  const parts: string[] = [doc.title, doc.companyName, doc.customerName]
  for (const block of doc.blocks) {
    if (block.type === 'heading' || block.type === 'checkbox') parts.push(plainText(block.content))
    if (block.type === 'paragraph') parts.push(...block.lines.map(plainText))
    if (block.type === 'list') parts.push(...block.items.map(plainText))
    if (block.type === 'table') {
      if (block.header) parts.push(...block.header.map(plainText))
      for (const row of block.rows) parts.push(...row.map(plainText))
    }
  }
  return parts.join('\n')
}

async function render(customer: Customer, options: { campaign: boolean; timeLimited: boolean; phone: boolean; company?: typeof COMPANY_A }) {
  const customerKind = customer === 'private' ? 'private' : 'business'
  const starter = await loadStarterContractTemplate('portfoljpris', customerKind)
  const values = syntheticValues('portfoljpris', customerKind, {
    company: options.company,
    soleTrader: customer === 'sole_trader',
    timeLimited: options.timeLimited,
  })
  values.bolag.telefon = options.phone ? '010-123 45 67' : null
  if (!options.campaign) {
    values.pris.kampanj = null
    values.pris.kampanjperiod = null
  }
  return renderContractDocument({ template: templateInput(starter.sourceText, 'portfoljpris', customerKind), values, issuedAt: ISSUED_AT })
}

const MATRIX = CUSTOMERS.flatMap((customer) => [true, false].flatMap((campaign) => [true, false].flatMap((timeLimited) =>
  [true, false].map((phone) => ({ customer, campaign, timeLimited, phone })))))

describe('portfoljpris: product, label and fields', () => {
  it('is a template product named Portföljpris like the offer catalogue, and its starters are newly written text', async () => {
    expect(CONTRACT_DOCUMENT_PRODUCT_KEYS).toContain('portfoljpris')
    expect(CONTRACT_DOCUMENT_PRODUCT_LABELS.portfoljpris).toBe('Portföljpris')
    expect(NEWLY_WRITTEN_STARTER_PRODUCTS).toContain('portfoljpris')
    for (const kind of ['private', 'business'] as const) {
      const starter = await loadStarterContractTemplate('portfoljpris', kind)
      expect(starter.newlyWritten).toBe(true)
      expect(starter.title).toBe(kind === 'private' ? 'Elhandelsavtal – Portföljpris' : 'Elhandelsavtal för företag – Portföljpris')
    }
  })

  it('requires the purchase portfolio, the markup and the monthly fee, and never the variable or managed share', () => {
    for (const kind of ['private', 'business'] as const) {
      for (const key of ['pris.inkopsportfolj', 'pris.paslag', 'pris.manadsavgift']) {
        expect(contractFieldRequiredIn(contractDocumentField(key)!, 'portfoljpris', kind), key).toBe(true)
      }
      for (const key of ['pris.forvaltad_andel', 'pris.rorlig_andel', 'pris.fast_andel', 'pris.fast_elpris']) {
        expect(contractFieldRequiredIn(contractDocumentField(key)!, 'portfoljpris', kind), key).toBe(false)
        expect(contractFieldAppliesTo(contractDocumentField(key)!, 'portfoljpris', kind), key).toBe(false)
      }
      for (const key of ['avtal.bindning_manader', 'avtal.slutdatum']) {
        expect(contractFieldRequiredIn(contractDocumentField(key)!, 'portfoljpris', kind), key).toBe(false)
      }
    }
    // The existing products keep their rules.
    expect(contractFieldRequiredIn(contractDocumentField('pris.forvaltad_andel')!, 'mixpris_forvaltat', 'private')).toBe(true)
    expect(contractFieldAppliesTo(contractDocumentField('pris.inkopsportfolj')!, 'rorligt_manadspris', 'private')).toBe(false)
  })

  it('makes the existing management confirmation a required checkbox for portfoljpris as well', () => {
    const checkbox = contractDocumentCheckbox('bekraftelse.forvaltning')!
    expect(checkbox).toMatchObject({ required: true, evidence: 'product_confirmation' })
    expect(checkbox.products).toEqual(['mixpris_forvaltat', 'portfoljpris'])
    expect(contractDocumentCheckbox('bekraftelse.fast_andel')!.products).toEqual(['mixpris_fast'])
  })

  it('refuses a portfoljpris template that prints a share or lacks the purchase portfolio', async () => {
    const starter = await loadStarterContractTemplate('portfoljpris', 'private')
    const withShare = starter.sourceText.replace('| Inköpsportfölj | {{pris.inkopsportfolj}} |',
      '| Inköpsportfölj | {{pris.inkopsportfolj}} |\n| Förvaltad andel | {{pris.forvaltad_andel}} % |\n| Rörlig andel | {{pris.rorlig_andel}} % |')
    expect(withShare).not.toBe(starter.sourceText)
    const shareErrors = validateContractTemplate({ sourceText: withShare, productKey: 'portfoljpris', customerKind: 'private' }).errors
    expect(shareErrors.map((error) => [error.code, error.key])).toEqual([
      ['falt_galler_inte_produkten', 'pris.forvaltad_andel'],
      ['falt_galler_inte_produkten', 'pris.rorlig_andel'],
    ])
    const withoutPortfolio = starter.sourceText.replaceAll('{{pris.inkopsportfolj}}', 'portföljen')
    const portfolioErrors = validateContractTemplate({ sourceText: withoutPortfolio, productKey: 'portfoljpris', customerKind: 'private' }).errors
    expect(portfolioErrors.map((error) => [error.code, error.key])).toEqual([['obligatoriskt_falt_saknas', 'pris.inkopsportfolj']])
  })
})

describe.each(['private', 'business'] as const)('portfoljpris.%s starter template', (customerKind) => {
  it('parses and passes publish validation with the confirmation, fullmakt and withdrawal checkboxes', async () => {
    const starter = await loadStarterContractTemplate('portfoljpris', customerKind)
    expect(starter.sourceText).not.toMatch(/XXX|längst 90 dagar|Gridex|Linköping|559416/i)
    const parsed = parseContractTemplate(starter.sourceText)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.template.conditionKeys).toEqual(expect.arrayContaining(['tidsbestamt', 'tillsvidare', 'kampanj', 'angerratt',
      'bolag_telefon', 'bolag_utan_telefon']))
    const validation = validateContractTemplate({ sourceText: starter.sourceText, productKey: 'portfoljpris', customerKind })
    expect(validation.errors).toEqual([])
    expect(validation.ok).toBe(true)
    expect(validation.validationSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(validation.checkboxKeys).toEqual(['anger.tidig_start', 'bekraftelse.forvaltning', 'fullmakt.byte', 'fullmakt.information', 'villkor.accept'])
    expect(validation.fieldKeys).toEqual(expect.arrayContaining(['pris.inkopsportfolj', 'pris.paslag', 'pris.manadsavgift',
      'avtal.bindning_manader', 'avtal.slutdatum', 'pris.kampanj', 'pris.kampanjperiod', 'fullmakt.giltighet']))
    expect(validation.fieldKeys).not.toEqual(expect.arrayContaining(['pris.forvaltad_andel']))
    expect(validation.fieldKeys.filter((key) => /andel|fast_elpris/.test(key))).toEqual([])
    if (customerKind === 'business') expect(validation.fieldKeys).toEqual(expect.arrayContaining(['kund.foretradare', 'kund.orgnr']))
  })
})

describe('portfoljpris renders for every customer, campaign, term and phone combination', () => {
  it.each(MATRIX)('$customer, campaign $campaign, time-limited $timeLimited, phone $phone', async ({ customer, campaign, timeLimited, phone }) => {
    const doc = await render(customer, { campaign, timeLimited, phone })
    const text = allText(doc)
    expect(text).not.toMatch(/\{\{|\}\}|XXX|\[\[|undefined|null/)
    expect(doc.productKey).toBe('portfoljpris')
    expect(text).toContain(COMPANY_A.namn)
    expect(text).toContain('Portfölj Stabil')
    // The whole consumption is managed: no variable or managed share is printed.
    expect(text).not.toMatch(/Förvaltad andel|Rörlig andel|rörliga andelen|förvaltade andelen|70 %|30 %/)
    // 12 kap. 8 § elmarknadslagen: no break fee for a price that is not fixed.
    expect(text).toContain('Ingen särskild brytavgift utgår enligt denna produkt.')
    expect(text).toMatch(/inget pristak/i)
    expect(text).toContain('Det slutliga elhandelspriset för varje leveransmånad framgår av Kundens faktura.')
    expect(text).toContain('Kunden får ingen äganderätt')

    // VAT: including for private customers, excluding for businesses (2,48 öre/kWh and 39,20 kr net, 25 %).
    if (customer === 'private') {
      expect(text).toContain('3,10 öre/kWh')
      expect(text).toContain('49 kr/månad')
      expect(text).toContain('inkluderar mervärdesskatt')
    } else {
      expect(text).toContain('2,48 öre/kWh')
      expect(text).toContain('39,20 kr/månad')
      expect(text).toContain('exklusive mervärdesskatt')
    }

    expect(doc.conditions.kampanj).toBe(campaign)
    expect(text.includes('Ingen månadsavgift')).toBe(campaign)
    expect(text.includes('Kampanjvillkor')).toBe(campaign)

    expect(doc.conditions.tidsbestamt).toBe(timeLimited)
    expect(text.includes('24 månader')).toBe(timeLimited)
    expect(text.includes('31 januari 2029')).toBe(timeLimited)
    // 12 kap. 11 §: notice 60–90 days before a time-limited contract ends.
    expect(text.includes('tidigast 90 dagar och senast 60 dagar före avtalstidens utgång')).toBe(timeLimited)
    expect(text.includes('Tills vidare')).toBe(!timeLimited)

    expect(doc.conditions.bolag_telefon).toBe(phone)
    expect(/Telefon: 010-123 45 67/.test(text)).toBe(phone)
    if (!phone) expect(text).not.toMatch(/Telefon:|telefon,/)

    const withdrawal = customer !== 'company'
    expect(doc.conditions.angerratt).toBe(withdrawal)
    expect(doc.checkboxes.map((checkbox) => checkbox.key).includes('anger.tidig_start')).toBe(withdrawal)
    expect(text.includes('rätt att frånträda avtalet inom 14 dagar')).toBe(withdrawal)
    if (customer === 'sole_trader') {
      expect(doc.conditions.enskild_firma).toBe(true)
      expect(text).toContain('Detta avsnitt gäller endast när Kunden är en enskild firma (enskild näringsidkare).')
    }
    if (customer === 'company') expect(text).not.toContain('Ångerrätt för enskild firma')

    expect(doc.checkboxes.find((checkbox) => checkbox.key === 'bekraftelse.forvaltning'))
      .toMatchObject({ required: true, evidence: 'product_confirmation' })
    expect(doc.checkboxes.find((checkbox) => checkbox.key === 'villkor.accept')).toMatchObject({ required: true })

    const html = renderContractDocumentHtml(doc, { checkboxes: {} })
    expect(html).not.toMatch(/\{\{|XXX|undefined|null/)
    expect(html).toContain('Portfölj Stabil')
    const pdf = await renderContractDocumentPdf(doc, { checkboxes: {} })
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdf.length).toBeGreaterThan(1000)
  }, 30_000)

  it('keeps each company’s own name and never mixes the two companies', async () => {
    for (const customer of CUSTOMERS) {
      const a = await render(customer, { campaign: false, timeLimited: false, phone: false, company: COMPANY_A })
      const b = await render(customer, { campaign: false, timeLimited: false, phone: false, company: COMPANY_B })
      expect(allText(a)).toContain(COMPANY_A.namn)
      expect(allText(a)).not.toContain(COMPANY_B.namn)
      expect(allText(b)).toContain(COMPANY_B.namn)
      expect(allText(b)).not.toContain(COMPANY_A.namn)
      expect(a.documentSha256).not.toBe(b.documentSha256)
    }
  })

  it('refuses to render without the purchase portfolio or with a term without an end date', async () => {
    for (const customerKind of ['private', 'business'] as const) {
      const starter = await loadStarterContractTemplate('portfoljpris', customerKind)
      const template = templateInput(starter.sourceText, 'portfoljpris', customerKind)
      const noPortfolio = syntheticValues('portfoljpris', customerKind)
      noPortfolio.pris.inkopsportfolj = null
      expect(() => renderContractDocument({ template, values: noPortfolio, issuedAt: ISSUED_AT })).toThrow(/Inköpsportfölj/)
      const noEnd = syntheticValues('portfoljpris', customerKind, { timeLimited: true })
      noEnd.avtal.slutdatum = null
      expect(() => renderContractDocument({ template, values: noEnd, issuedAt: ISSUED_AT })).toThrow(/slutdatum/)
    }
  })
})
