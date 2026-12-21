// QB25 R9: the notice period is printed in the unit the contract froze. An offer in months
// can be sent with a template, and a month is never turned into a number of days.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { renderContractDocument } from '@/lib/contract-documents/render'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import type { NoticePeriod } from '@/lib/customer-contracts/contractTerm'
import { FACTS_COMPANY_B, syntheticFacts } from './helpers/contractTemplateFacts'
import { starterSource, templateInput } from './helpers/contractDocumentFixtures'

const ISSUED_AT = '2027-02-03T10:00:00.000Z'
type Product = (typeof CONTRACT_DOCUMENT_PRODUCT_KEYS)[number]
type Kind = (typeof CONTRACT_DOCUMENT_CUSTOMER_KINDS)[number]

function documentText(productKey: Product, kind: Kind, notice: NoticePeriod): string {
  const facts = syntheticFacts(productKey, kind, { companyId: FACTS_COMPANY_B })
  facts.contract.notice = notice
  const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
  expect(built.missing).toEqual([])
  const doc = renderContractDocument({ template: templateInput(starterSource(productKey, kind), productKey, kind), values: built.values, issuedAt: ISSUED_AT })
  const text = (nodes: readonly { text: string }[]) => nodes.map((node) => node.text).join('')
  return doc.blocks.map((block) => {
    if (block.type === 'paragraph') return block.lines.map(text).join('\n')
    if (block.type === 'table') return block.rows.map((row) => `${text(row[0])} | ${text(row[1])}`).join('\n')
    return ''
  }).join('\n')
}

describe('R9: uppsägningstiden skrivs i den enhet avtalet har', () => {
  for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
    for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
      it(`${productKey}/${kind}: månader och dagar skrivs som de är sparade`, () => {
        const months = documentText(productKey, kind, { unit: 'months', months: 1 })
        expect(months).toMatch(/Uppsägningstid \| 1 månad( enligt avsnitt 5)?$/m)
        expect(months).toContain('med en uppsägningstid på 1 månad')
        expect(months).not.toMatch(/uppsägningstid[^\n]*kalenderdag|\b30 (kalender)?dagar\b/i)
        const days = documentText(productKey, kind, { unit: 'days', days: 14 })
        expect(days).toMatch(/Uppsägningstid \| 14 kalenderdagar( enligt avsnitt 5)?$/m)
        expect(days).toContain('med en uppsägningstid på 14 kalenderdagar')
      })
    }
  }

  it('böjer enheten och skriver en sparad nolla som den är', () => {
    expect(documentText('kvartspris', 'private', { unit: 'months', months: 3 })).toContain('uppsägningstid på 3 månader')
    expect(documentText('kvartspris', 'private', { unit: 'days', days: 1 })).toContain('uppsägningstid på 1 kalenderdag ')
    expect(documentText('kvartspris', 'private', { unit: 'days', days: 0 })).toContain('uppsägningstid på 0 kalenderdagar')
  })

  it('en saknad uppsägningstid stoppar fortfarande avtalet', () => {
    const facts = syntheticFacts('kvartspris', 'private')
    facts.contract.notice = null
    expect(buildContractDocumentValues(facts, { issuedAt: ISSUED_AT }).missing.map((item) => item.key)).toEqual(['avtal.uppsagningstid'])
  })

  it('ett ogiltigt antal nekas', () => {
    const facts = syntheticFacts('kvartspris', 'private')
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    built.values.avtal.uppsagningstid = { unit: 'days', days: 1.5 }
    expect(() => renderContractDocument({ template: templateInput(starterSource('kvartspris', 'private'), 'kvartspris', 'private'), values: built.values, issuedAt: ISSUED_AT }))
      .toThrow(/Uppsägningstid ska vara/)
  })

  it.each(['kalenderdagar', 'dagars uppsägningstid', '**månader**'])('mallen får inte skriva en egen enhet efter fältet (%s)', (unit) => {
    const source = starterSource('kvartspris', 'private').replace('| Uppsägningstid | {{avtal.uppsagningstid}} |', `| Uppsägningstid | {{avtal.uppsagningstid}} ${unit} |`)
    const validation = validateContractTemplate({ sourceText: source, productKey: 'kvartspris', customerKind: 'private' })
    expect(validation.ok).toBe(false)
    expect(validation.errors).toEqual([expect.objectContaining({ code: 'enhet_skrivs_av_faltet', key: 'avtal.uppsagningstid', line: expect.any(Number) })])
  })
})
