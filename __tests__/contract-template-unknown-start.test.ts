// QB25 R13: a contract may be sent before the delivery start is known. The template then
// says what the ordinary agreement says; staff never have to invent a date.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { CONTRACT_START_DATE_PENDING_TEXT } from '@/lib/email/contractStartDate'
import { contractTemplateFieldHelp } from '@/lib/contract-template-editor/help'
import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { renderContractDocument } from '@/lib/contract-documents/render'
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import { FACTS_COMPANY_B, syntheticFacts } from './helpers/contractTemplateFacts'
import { starterSource, templateInput } from './helpers/contractDocumentFixtures'

const ISSUED_AT = '2027-02-03T10:00:00.000Z'

function rowsOf(doc: ReturnType<typeof renderContractDocument>): Record<string, string> {
  const cell = (nodes: readonly { text: string }[]) => nodes.map((node) => node.text).join('')
  return Object.fromEntries(doc.blocks.flatMap((block) => (block.type === 'table' ? block.rows.map((row) => [cell(row[0]), cell(row[1])]) : [])))
}

function unknownStart(...args: Parameters<typeof syntheticFacts>) {
  const facts = syntheticFacts(...args)
  facts.contract.plannedStartOn = null
  facts.contract.endsOn = null
  facts.missing['contract.plannedStartOn'] = 'Planerat startdatum saknas.'
  return facts
}

describe('R13: avtalsmall utan känt startdatum', () => {
  for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
    for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
      it(`${productKey}/${kind} kan skickas och skriver samma text som det vanliga avtalet`, () => {
        const built = buildContractDocumentValues(unknownStart(productKey, kind, { companyId: FACTS_COMPANY_B }), { issuedAt: ISSUED_AT })
        expect(built.missing).toEqual([])
        const doc = renderContractDocument({ template: templateInput(starterSource(productKey, kind), productKey, kind), values: built.values, issuedAt: ISSUED_AT })
        const rows = rowsOf(doc)
        const start = rows['Planerad leveransstart'] ?? rows['Leveransstart']
        expect(start.toLowerCase()).toBe(CONTRACT_START_DATE_PENDING_TEXT.toLowerCase())
        expect(start.slice(0, 1)).toBe('M')
      })
    }
  }

  it('ett avtal med bestämd tid räknar slutet från leveransstart i stället för att kräva ett datum', async () => {
    const built = buildContractDocumentValues(unknownStart('fastpris', 'private'), { issuedAt: ISSUED_AT })
    const doc = renderContractDocument({ template: templateInput(starterSource('fastpris', 'private'), 'fastpris', 'private'), values: built.values, issuedAt: ISSUED_AT })
    expect(JSON.stringify(doc.blocks)).toContain('räknas från leveransstart')
    expect(doc.conditions.tidsbestamt).toBe(true)
    expect((await renderContractDocumentPdf(doc, { checkboxes: {} })).length).toBeGreaterThan(1000)
  })

  it('ett känt startdatum utan slutdatum stoppar fortfarande ett avtal med bestämd tid', () => {
    const facts = syntheticFacts('fastpris', 'private')
    facts.contract.endsOn = null
    facts.contract.bindingMonths = 24
    const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
    built.values.avtal.slutdatum = null
    expect(() => renderContractDocument({ template: templateInput(starterSource('fastpris', 'private'), 'fastpris', 'private'), values: built.values, issuedAt: ISSUED_AT }))
      .toThrow(/slutdatum/)
  })

  it('mallen måste fortfarande ha raden om leveransstart, och hjälpen förklarar texten', () => {
    const source = starterSource('kvartspris', 'private').replace('| Planerad leveransstart | {{avtal.leveransstart}} |\n', '')
    const validation = validateContractTemplate({ sourceText: source, productKey: 'kvartspris', customerKind: 'private' })
    expect(validation.errors.map((issue) => issue.key)).toContain('avtal.leveransstart')
    const help = contractTemplateFieldHelp('kvartspris', 'private').find((item) => item.key === 'avtal.leveransstart')
    expect(help?.usage).toMatch(/Krävs i mallen; utan värde skrivs "Meddelas när leveransen är bekräftad"/)
  })
})
