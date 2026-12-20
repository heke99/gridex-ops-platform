// Avtalsmallar step C: contract facts → template field values, per product and kind.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { CONTRACT_DOCUMENT_FIELDS, contractFieldAppliesTo, contractFieldRequiredIn } from '@/lib/contract-documents/fields'
import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { plainText, renderContractDocument, type RenderedContractBlock } from '@/lib/contract-documents/render'
import { buildContractDocumentValues, contractDocumentRenderMissing } from '@/lib/customer-contracts/templateDocumentValues'
import { starterSource, templateInput } from './helpers/contractDocumentFixtures'
import { FACTS_COMPANY_B, syntheticFacts } from './helpers/contractTemplateFacts'

const ISSUED_AT = '2027-02-03T13:05:00.000Z'

function documentText(blocks: readonly RenderedContractBlock[]): string {
  return blocks.map((block) => {
    switch (block.type) {
      case 'heading':
        return plainText(block.content)
      case 'paragraph':
        return block.lines.map((line) => plainText(line)).join('\n')
      case 'list':
        return block.items.map((item) => plainText(item)).join('\n')
      case 'table':
        return [block.header, ...block.rows].filter(Boolean).map((row) => row!.map((cell) => plainText(cell)).join(' | ')).join('\n')
      case 'checkbox':
        return `[ ] ${block.key} ${plainText(block.content)}`
      default:
        return ''
    }
  }).join('\n')
}

describe('buildContractDocumentValues', () => {
  for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
    for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
      it(`fills every field ${productKey}/${kind} needs and renders the starter template`, () => {
        const facts = syntheticFacts(productKey, kind)
        const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
        expect(built.productKey).toBe(productKey)
        expect(built.customerKind).toBe(kind)
        expect(built.missing).toEqual([])
        for (const definition of Object.values(CONTRACT_DOCUMENT_FIELDS)) {
          if (definition.derived || definition.signing || definition.condition) continue
          if (!contractFieldAppliesTo(definition, productKey, kind) || !contractFieldRequiredIn(definition, productKey, kind)) continue
          const group = (built.values as unknown as Record<string, Record<string, unknown>>)[definition.group]
          expect(group[definition.name], definition.key).not.toBeNull()
        }
        if (!existsSync(join(process.cwd(), 'lib', 'contract-documents', 'starter-templates', `${productKey}.${kind}.md`))) return
        const source = starterSource(productKey, kind)
        const doc = renderContractDocument({ template: templateInput(source, productKey, kind), values: built.values, issuedAt: ISSUED_AT })
        expect(doc.customerKind).toBe(kind)
        expect(doc.conditions.angerratt).toBe(kind === 'private')
      })
    }
  }

  it('keeps prices net with the VAT rate; private documents show VAT, business documents do not', () => {
    const privateBuilt = buildContractDocumentValues(syntheticFacts('kvartspris', 'private'), { issuedAt: ISSUED_AT })
    expect(privateBuilt.values.vatRatePercent).toBe('25')
    expect(privateBuilt.values.pris.paslag).toBe(2.48)
    expect(privateBuilt.values.pris.manadsavgift).toBe(39.2)
    const privateDoc = renderContractDocument({
      template: templateInput(starterSource('kvartspris', 'private'), 'kvartspris', 'private'),
      values: privateBuilt.values, issuedAt: ISSUED_AT,
    })
    const privateText = documentText(privateDoc.blocks)
    expect(privateText).toContain('3,10') // 2,48 öre/kWh + 25 % moms
    expect(privateText).toContain('49') // 39,20 kr + 25 % moms
    const businessBuilt = buildContractDocumentValues(syntheticFacts('kvartspris', 'business'), { issuedAt: ISSUED_AT })
    const businessDoc = renderContractDocument({
      template: templateInput(starterSource('kvartspris', 'business'), 'kvartspris', 'business'),
      values: businessBuilt.values, issuedAt: ISSUED_AT,
    })
    const businessText = documentText(businessDoc.blocks)
    expect(businessText).toContain('2,48')
    expect(businessText).toContain('39,20')
    expect(businessText).not.toContain('3,10')
  })

  it('uses the frozen fullmakt validity sentence and the Stockholm issue date', () => {
    const facts = syntheticFacts('fastpris', 'private')
    facts.powerOfAttorney.validityText = 'Fullmakten gäller från den dag du signerar till och med 2027-12-31.'
    const built = buildContractDocumentValues(facts, { issuedAt: '2027-02-03T23:30:00.000Z' })
    expect(built.values.fullmakt.giltighet).toBe('Fullmakten gäller från den dag du signerar till och med 2027-12-31.')
    expect(built.values.avtal.avtalsdatum).toBe('2027-02-04')
  })

  it('writes the campaign as "{value} {unit}" and its period from the dates, else in months', () => {
    const withDates = buildContractDocumentValues(syntheticFacts('kvartspris', 'business', {
      campaign: { name: 'Vår', value: 10, unit: 'sek_month', months: 3, periodStartOn: '2027-03-01', periodEndOn: '2027-05-31' },
    }), { issuedAt: ISSUED_AT })
    expect(withDates.values.pris.kampanj).toBe('10 kr/månad')
    expect(withDates.values.pris.kampanjperiod).toBe('1 mars 2027 – 31 maj 2027')
    expect(withDates.missing).toEqual([])

    const privateMonths = buildContractDocumentValues(syntheticFacts('kvartspris', 'private', {
      campaign: { name: null, value: 2, unit: 'ore_per_kwh', months: 6, periodStartOn: null, periodEndOn: null },
    }), { issuedAt: ISSUED_AT })
    expect(privateMonths.values.pris.kampanj).toBe('2,50 öre/kWh')
    expect(privateMonths.values.pris.kampanjperiod).toBe('6 månader från leveransstart')

    const percent = buildContractDocumentValues(syntheticFacts('kvartspris', 'private', {
      campaign: { name: null, value: 15, unit: 'percent', months: 1, periodStartOn: null, periodEndOn: null },
    }), { issuedAt: ISSUED_AT })
    expect(percent.values.pris.kampanj).toBe('15 %')
    expect(percent.values.pris.kampanjperiod).toBe('1 månad från leveransstart')
  })

  it('a business contract with a campaign renders in every business starter template that has a private campaign section', () => {
    // Offers carry a discount independent of the customer type, so a business contract can have a campaign.
    const campaign = { name: 'Vår', value: 10, unit: 'sek_month' as const, months: 3, periodStartOn: '2027-03-01', periodEndOn: '2027-05-31' }
    for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      if (!starterSource(productKey, 'private').includes('{{#om kampanj}}')) continue
      const source = starterSource(productKey, 'business')
      expect(source, productKey).toContain('{{#om kampanj}}')
      const built = buildContractDocumentValues(syntheticFacts(productKey, 'business', { campaign }), { issuedAt: ISSUED_AT })
      expect(built.missing, productKey).toEqual([])
      const doc = renderContractDocument({ template: templateInput(source, productKey, 'business'), values: built.values, issuedAt: ISSUED_AT })
      const text = documentText(doc.blocks)
      expect(doc.conditions.kampanj).toBe(true)
      expect(text, productKey).toContain('Kampanj och rabatt | 10 kr/månad')
      expect(text, productKey).toContain('Kampanjperiod | 1 mars 2027 – 31 maj 2027')
      expect(text, productKey).toContain('2.1 Kampanjvillkor')
      const without = renderContractDocument({
        template: templateInput(source, productKey, 'business'),
        values: buildContractDocumentValues(syntheticFacts(productKey, 'business'), { issuedAt: ISSUED_AT }).values,
        issuedAt: ISSUED_AT,
      })
      expect(documentText(without.blocks), productKey).not.toContain('Kampanj')
    }
  })

  it('gives a time-limited term in months with its end date, and nothing for tills vidare', () => {
    const limited = buildContractDocumentValues(syntheticFacts('kvartspris', 'private', { timeLimited: true }), { issuedAt: ISSUED_AT })
    expect(limited.values.avtal.bindning_manader).toBe(24)
    expect(limited.values.avtal.slutdatum).toBe('2029-02-28')
    const open = buildContractDocumentValues(syntheticFacts('kvartspris', 'private', { timeLimited: false }), { issuedAt: ISSUED_AT })
    expect(open.values.avtal.bindning_manader).toBeNull()
    expect(open.values.avtal.slutdatum).toBeNull()
  })

  it('lists missing values with Swedish labels', () => {
    const facts = syntheticFacts('kvartspris', 'business')
    facts.representative.name = null
    facts.missing['representative.name'] = 'Företrädarens namn krävs för ett företagsavtal.'
    // Owner decision 2026-12-20 (plan §11.1): a missing facility id no longer blocks; a missing ort does.
    facts.site.facilityId = null
    facts.missing['site.facilityId'] = 'Anläggnings-ID saknas.'
    facts.site.address = null
    facts.site.addressParts = { ...facts.site.addressParts, city: null }
    facts.contract.notice = { unit: 'months', months: 1 }
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    expect(built.missing).toEqual(expect.arrayContaining([
      { key: 'kund.foretradare', label: 'Kundens företrädare', reason: 'Företrädarens namn krävs för ett företagsavtal.' },
      expect.objectContaining({ key: 'anlaggning.adress', label: 'Anläggningsadress', reason: expect.stringContaining('saknar ort') }),
      expect.objectContaining({ key: 'avtal.uppsagningstid', label: 'Uppsägningstid (kalenderdagar)' }),
    ]))
    expect(built.missing.map((item) => item.key)).not.toContain('anlaggning.id')
    expect(built.missing.find((item) => item.key === 'avtal.uppsagningstid')?.reason).toContain('kalenderdagar')
  })

  it('reports a contract without a template product or a known customer kind', () => {
    const facts = syntheticFacts('kvartspris', 'private')
    facts.contract.product = { key: null, reason: 'Avtalet har ingen mallprodukt.' }
    facts.customer.kind = null
    facts.contract.vatRatePercent = null
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    expect(built.productKey).toBeNull()
    expect(built.missing.map((item) => item.key)).toEqual(['contract.product', 'customer.kind', 'vatRatePercent'])
    expect(built.missing[0]).toEqual({ key: 'contract.product', label: 'Avtalsprodukt för avtalsmall', reason: 'Avtalet har ingen mallprodukt.' })
  })

  it('treats mix shares and the portfolio as optional facts', () => {
    const facts = syntheticFacts('kvartspris', 'private')
    facts.price.managedSharePercent = null
    facts.price.portfolioName = null
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    expect(built.values.pris.forvaltad_andel).toBeNull()
    expect(built.missing).toEqual([])
  })

  it('enskild firma: business template with the withdrawal section; AB: without', () => {
    const soleTrader = buildContractDocumentValues(syntheticFacts('kvartspris', 'business', { soleTrader: true }), { issuedAt: ISSUED_AT })
    const company = buildContractDocumentValues(syntheticFacts('kvartspris', 'business'), { issuedAt: ISSUED_AT })
    const template = templateInput(starterSource('kvartspris', 'business'), 'kvartspris', 'business')
    const soleDoc = renderContractDocument({ template, values: soleTrader.values, issuedAt: ISSUED_AT })
    const companyDoc = renderContractDocument({ template, values: company.values, issuedAt: ISSUED_AT })
    expect(soleDoc.conditions.enskild_firma).toBe(true)
    expect(soleDoc.conditions.angerratt).toBe(true)
    expect(soleDoc.checkboxes.map((box) => box.key)).toContain('anger.tidig_start')
    expect(companyDoc.conditions.angerratt).toBe(false)
    expect(companyDoc.checkboxes.map((box) => box.key)).not.toContain('anger.tidig_start')
  })

  it('maps a refused render onto Swedish labels', () => {
    const facts = syntheticFacts('kvartspris', 'private', { companyId: FACTS_COMPANY_B })
    facts.company.website = null
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    let error: unknown = null
    try {
      renderContractDocument({
        template: templateInput(starterSource('kvartspris', 'private'), 'kvartspris', 'private'),
        values: built.values, issuedAt: ISSUED_AT,
      })
    } catch (caught) {
      error = caught
    }
    expect(contractDocumentRenderMissing(error)).toEqual([
      expect.objectContaining({ key: 'bolag.webb', label: 'Bolagets webbplats' }),
    ])
    expect(contractDocumentRenderMissing(new Error('x'))).toBeNull()
  })
})
