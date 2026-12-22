// Step E: every starter template parses, passes publish validation and renders
// with synthetic values to HTML and PDF without an unresolved field or "XXX".
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  loadStarterContractTemplate,
  loadStarterContractTemplates,
  NEWLY_WRITTEN_STARTER_PRODUCTS,
  STARTER_CONTRACT_TEMPLATE_KEYS,
  starterContractTemplatePath,
} from '@/lib/contract-documents/starterTemplates'
import { parseContractTemplate } from '@/lib/contract-documents/format'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { renderContractDocument, plainText, type RenderedContractDocument } from '@/lib/contract-documents/render'
import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import { CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { COMPANY_A, COMPANY_B, ISSUED_AT, syntheticValues, templateInput } from './helpers/contractDocumentFixtures'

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

async function renderStarter(productKey: (typeof STARTER_CONTRACT_TEMPLATE_KEYS)[number]['productKey'],
  customerKind: 'private' | 'business', options: { soleTrader?: boolean; company?: typeof COMPANY_A; full?: boolean } = {}) {
  const starter = await loadStarterContractTemplate(productKey, customerKind)
  const parsed = parseContractTemplate(starter.sourceText)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
  const conditions = new Set(parsed.template.conditionKeys)
  const values = syntheticValues(productKey, customerKind, {
    company: options.company,
    full: options.full,
    soleTrader: options.soleTrader,
    timeLimited: conditions.has('tidsbestamt') && productKey !== 'mixpris_forvaltat',
  })
  if (!conditions.has('kampanj')) {
    values.pris.kampanj = null
    values.pris.kampanjperiod = null
  }
  return renderContractDocument({ template: templateInput(starter.sourceText, productKey, customerKind), values, issuedAt: ISSUED_AT })
}

describe('starter templates', () => {
  it('has one template per product and customer kind, including fastpris, timpris and portfoljpris', async () => {
    const templates = await loadStarterContractTemplates()
    expect(templates).toHaveLength(CONTRACT_DOCUMENT_PRODUCT_KEYS.length * 2)
    expect(templates).toHaveLength(14)
    expect(templates.filter((template) => template.newlyWritten).map((template) => `${template.productKey}.${template.customerKind}`))
      .toEqual(['fastpris.private', 'fastpris.business', 'timpris.private', 'timpris.business', 'portfoljpris.private', 'portfoljpris.business'])
    expect(NEWLY_WRITTEN_STARTER_PRODUCTS).toEqual(['fastpris', 'timpris', 'portfoljpris'])
    expect(() => starterContractTemplatePath('../etc/passwd', 'private')).toThrow()
  })

  it.each(STARTER_CONTRACT_TEMPLATE_KEYS)('$productKey.$customerKind parses and passes publish validation', async ({ productKey, customerKind }) => {
    const starter = await loadStarterContractTemplate(productKey, customerKind)
    expect(starter.sourceText).not.toMatch(/XXX/)
    expect(starter.sourceText).not.toMatch(/längst 90 dagar/)
    expect(starter.sourceText).not.toMatch(/Gridex|Linköping|559416/i)
    const validation = validateContractTemplate({ sourceText: starter.sourceText, productKey, customerKind })
    expect(validation.errors).toEqual([])
    expect(validation.ok).toBe(true)
    expect(validation.validationSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(validation.checkboxKeys).toEqual(expect.arrayContaining(['villkor.accept', 'anger.tidig_start', 'fullmakt.information', 'fullmakt.byte']))
    if (productKey === 'kvartspris') expect(validation.checkboxKeys).toContain('samtycke.kvartspris')
    if (productKey === 'timpris') expect(validation.checkboxKeys).toContain('samtycke.timpris')
    if (productKey === 'fastpris') {
      expect(validation.checkboxKeys).toContain('bekraftelse.fast_pris')
      expect(validation.checkboxKeys.filter((key) => key.startsWith('samtycke.'))).toEqual([])
    }
    if (customerKind === 'business') expect(validation.fieldKeys).toEqual(expect.arrayContaining(['kund.foretradare', 'kund.orgnr']))
  })

  it.each(STARTER_CONTRACT_TEMPLATE_KEYS)('$productKey.$customerKind renders to HTML and PDF with every field resolved', async ({ productKey, customerKind }) => {
    const doc = await renderStarter(productKey, customerKind)
    const text = allText(doc)
    expect(text).not.toMatch(/\{\{|\}\}|XXX|\[\[/)
    expect(text).toContain(COMPANY_A.namn)
    expect(text).toContain('Telefon')
    const html = renderContractDocumentHtml(doc, { checkboxes: {} })
    expect(html).not.toMatch(/\{\{|XXX|undefined|null/)
    const pdf = await renderContractDocumentPdf(doc, { checkboxes: {} })
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  }, 30_000)

  it.each(STARTER_CONTRACT_TEMPLATE_KEYS)('$productKey.$customerKind renders without the optional values and still shows the company phone and website', async ({ productKey, customerKind }) => {
    const doc = await renderStarter(productKey, customerKind, { full: false, company: COMPANY_B })
    const text = allText(doc)
    expect(text).toContain('010-123 45 67')
    expect(text).toContain('www.testkraft.example')
    expect(text).toContain(COMPANY_B.namn)
    expect(text).not.toContain(COMPANY_A.namn)
  })

  it('shows the withdrawal section and early-start checkbox in a business template only for a sole trader', async () => {
    for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      const company = await renderStarter(productKey, 'business')
      const soleTrader = await renderStarter(productKey, 'business', { soleTrader: true })
      expect(company.conditions.angerratt).toBe(false)
      expect(allText(company)).not.toContain('Ångerrätt för enskild firma')
      expect(company.checkboxes.map((checkbox) => checkbox.key)).not.toContain('anger.tidig_start')
      expect(soleTrader.conditions.enskild_firma).toBe(true)
      expect(allText(soleTrader)).toContain('Detta avsnitt gäller endast när Kunden är en enskild firma (enskild näringsidkare).')
      expect(soleTrader.checkboxes.map((checkbox) => checkbox.key)).toContain('anger.tidig_start')
    }
  })

  it('shows prices including VAT to private customers and excluding VAT to businesses', async () => {
    const privateDoc = await renderStarter('kvartspris', 'private')
    const businessDoc = await renderStarter('kvartspris', 'business')
    // 2,48 öre/kWh and 39,20 kr/month excluding VAT; 25 % VAT gives 3,10 and 49.
    expect(allText(privateDoc)).toContain('3,10 öre/kWh')
    expect(allText(privateDoc)).toContain('49 kr/månad')
    expect(allText(businessDoc)).toContain('2,48 öre/kWh')
    expect(allText(businessDoc)).toContain('39,20 kr/månad')
  })

  it('renders the fastpris term, end date and fixed price, and the timpris consent per hour', async () => {
    const fast = await renderStarter('fastpris', 'private')
    expect(allText(fast)).toContain('24 månader')
    expect(allText(fast)).toContain('31 januari 2029')
    expect(allText(fast)).toContain('105,50 öre/kWh')
    const tim = await renderStarter('timpris', 'private')
    expect(tim.checkboxes.find((checkbox) => checkbox.key === 'samtycke.timpris')).toMatchObject({ required: true, evidence: 'dynamic_price_consent' })
    expect(allText(tim)).toContain('per timme')
  })
})
