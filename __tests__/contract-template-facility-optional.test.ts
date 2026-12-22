// masterplan-free: plan 20261219 avtalsmallar §11.1 (owner decision 2026-12-20) and the §11 seam.
// Anläggnings-ID, områdes-ID and elområde are optional: a template prints the value or
// "Uppgiften hämtas från nätägaren med stöd av fullmakten.", and the send is not stopped.
// The facility address with postnummer and ort is still required, with a clear message.
import { describe, expect, it } from 'vitest'

import {
  CONTRACT_DOCUMENT_FIELDS,
  CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT,
  contractFieldRequiredIn,
} from '@/lib/contract-documents/fields'
import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { plainText, renderContractDocument, type RenderedContractDocument } from '@/lib/contract-documents/render'
import { validateContractTemplate } from '@/lib/contract-documents/validate'
import {
  applyContractSendFacility,
  CONTRACT_SEND_FACILITY_FORM_FIELDS,
  ContractSendFacilityInputError,
  contractSendFacilityFromFacts,
  parseContractSendFacilityForm,
} from '@/lib/customer-contracts/contractSendFacility'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import { starterSource, templateInput } from './helpers/contractDocumentFixtures'
import { syntheticFacts } from './helpers/contractTemplateFacts'

const ISSUED_AT = '2027-02-03T13:05:00.000Z'
const FALLBACK = 'Uppgiften hämtas från nätägaren med stöd av fullmakten.'
const OPTIONAL_FACILITY_KEYS = ['anlaggning.id', 'anlaggning.omrades_id', 'anlaggning.elomrade'] as const

function text(doc: RenderedContractDocument): string {
  return doc.blocks.map((block) => {
    switch (block.type) {
      case 'heading': return plainText(block.content)
      case 'paragraph': return block.lines.map(plainText).join('\n')
      case 'list': return block.items.map(plainText).join('\n')
      case 'table': return [block.header, ...block.rows].filter(Boolean).map((row) => row!.map(plainText).join(' | ')).join('\n')
      case 'checkbox': return plainText(block.content)
      default: return ''
    }
  }).join('\n')
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

function withoutFacilityIds(facts: ReturnType<typeof syntheticFacts>) {
  return { ...facts, site: { ...facts.site, facilityId: null, gridAreaId: null, priceArea: null } }
}

function form(entries: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(entries)) data.set(key, value)
  return data
}

describe('owner decision 2026-12-20 (plan §11.1): facility id, area id and price area are optional', () => {
  it('no product or customer kind requires them; the facility address still is required', () => {
    expect(CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT).toBe(FALLBACK)
    for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
        for (const key of OPTIONAL_FACILITY_KEYS) {
          expect(contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS[key], productKey, kind), `${key} ${productKey}/${kind}`).toBe(false)
        }
        expect(contractFieldRequiredIn(CONTRACT_DOCUMENT_FIELDS['anlaggning.adress'], productKey, kind)).toBe(true)
      }
    }
    for (const key of OPTIONAL_FACILITY_KEYS) {
      expect(CONTRACT_DOCUMENT_FIELDS[key]).toMatchObject({ fallback: FALLBACK })
      // A fallback field always prints something, so it needs no {{#om}} condition (a stored company template keeps working).
      expect(CONTRACT_DOCUMENT_FIELDS[key].condition).toBeUndefined()
    }
  })

  it('a company template without the three rows still validates; one that prints them outside a condition is accepted', () => {
    const source = starterSource('kvartspris', 'private')
    const stripped = source.split('\n').filter((line) => !/anlaggning\.(id|omrades_id|elomrade)/.test(line)).join('\n')
    expect(stripped).not.toContain('anlaggning.id')
    expect(validateContractTemplate(templateInput(stripped, 'kvartspris', 'private')).ok).toBe(true)
    expect(validateContractTemplate(templateInput(source, 'kvartspris', 'private')).ok).toBe(true)
  })

  for (const productKey of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
    for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
      it(`${productKey}/${kind}: prints the fallback text when they are missing and the values when present`, () => {
        const source = starterSource(productKey, kind)
        const placeholders = OPTIONAL_FACILITY_KEYS.reduce((sum, key) => sum + occurrences(source, `{{${key}}}`), 0)
        expect(placeholders, 'every starter template prints the three facility values').toBe(3)

        const missingBuild = buildContractDocumentValues(withoutFacilityIds(syntheticFacts(productKey, kind)), { issuedAt: ISSUED_AT })
        expect(missingBuild.missing).toEqual([])
        const missingDoc = renderContractDocument({ template: templateInput(source, productKey, kind), values: missingBuild.values, issuedAt: ISSUED_AT })
        expect(occurrences(text(missingDoc), FALLBACK)).toBe(3)

        const presentBuild = buildContractDocumentValues(syntheticFacts(productKey, kind), { issuedAt: ISSUED_AT })
        const presentDoc = renderContractDocument({ template: templateInput(source, productKey, kind), values: presentBuild.values, issuedAt: ISSUED_AT })
        const printed = text(presentDoc)
        expect(printed).not.toContain(FALLBACK)
        expect(printed).toContain('735999000000000017')
        expect(printed).toContain('TST')
        expect(printed).toContain('SE3')
      })
    }
  }

  it('a missing facility street, postnummer or ort still stops the send with a clear Swedish message', () => {
    for (const [part, label] of [['street', 'gatuadress'], ['postalCode', 'postnummer'], ['city', 'ort']] as const) {
      const facts = syntheticFacts('kvartspris', 'private')
      const parts = { ...facts.site.addressParts, [part]: null }
      const built = buildContractDocumentValues({ ...facts, site: { ...facts.site, address: null, addressParts: parts } }, { issuedAt: ISSUED_AT })
      expect(built.missing).toEqual([expect.objectContaining({ key: 'anlaggning.adress', label: 'Anläggningsadress' })])
      expect(built.missing[0].reason).toContain(`saknar ${label}`)
      expect(built.missing[0].reason).toContain('för att hitta rätt nätägare')
    }
    const facts = syntheticFacts('fastpris', 'business')
    const built = buildContractDocumentValues({
      ...facts, site: { ...facts.site, address: null, addressParts: { street: null, postalCode: null, city: null } },
    }, { issuedAt: ISSUED_AT })
    expect(built.missing.map((item) => item.key)).toEqual(['anlaggning.adress'])
    expect(built.missing[0].reason).toContain('saknar gatuadress, postnummer och ort')
  })
})

describe('§11 seam: the facility values staff enter or confirm when sending', () => {
  it('parses the send form into one typed object; no facility fields means null', () => {
    expect(parseContractSendFacilityForm(form({ request_id: 'x' }))).toBeNull()
    expect(parseContractSendFacilityForm(form({
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.facilityId]: ' 735999000000000020 ',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.gridAreaId]: 'sth',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.priceArea]: 'se4',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.street]: ' Nygatan 5 ',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.postalCode]: '21122',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.city]: 'Malmö',
    }))).toEqual({
      facilityId: '735999000000000020', gridAreaId: 'STH', priceArea: 'SE4',
      address: { street: 'Nygatan 5', postalCode: '211 22', city: 'Malmö' },
    })
    expect(parseContractSendFacilityForm(form({ [CONTRACT_SEND_FACILITY_FORM_FIELDS.facilityId]: '' }))).toEqual({
      facilityId: null, gridAreaId: null, priceArea: null, address: { street: null, postalCode: null, city: null },
    })
  })

  it('refuses invalid entries with Swedish messages instead of printing them', () => {
    const attempt = () => parseContractSendFacilityForm(form({
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.facilityId]: '7359 99',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.gridAreaId]: 'S',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.priceArea]: 'SE5',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.postalCode]: '1234',
      [CONTRACT_SEND_FACILITY_FORM_FIELDS.city]: 'Rad\nbrytning',
    }))
    expect(attempt).toThrow(ContractSendFacilityInputError)
    try {
      attempt()
    } catch (error) {
      const issues = (error as ContractSendFacilityInputError).issues.map((issue) => issue.field)
      expect(issues).toEqual(['facilityId', 'gridAreaId', 'priceArea', 'postalCode', 'city'])
      expect((error as Error).message).toContain('Elområde ska vara SE1, SE2, SE3 eller SE4.')
    }
  })

  it('prefills from the site, overlays entered values into the document and lists what differs from the site', () => {
    const facts = withoutFacilityIds(syntheticFacts('kvartspris', 'private'))
    const incomplete = { ...facts, site: { ...facts.site, address: null, addressParts: { street: 'Kundvägen 2', postalCode: null, city: null } } }
    expect(contractSendFacilityFromFacts(incomplete)).toEqual({
      facilityId: null, gridAreaId: null, priceArea: null, address: { street: 'Kundvägen 2', postalCode: null, city: null },
    })
    expect(buildContractDocumentValues(incomplete, { issuedAt: ISSUED_AT }).missing.map((item) => item.key)).toEqual(['anlaggning.adress'])

    const { facts: effective, facility } = applyContractSendFacility(incomplete, {
      facilityId: '735999000000000020', gridAreaId: null, priceArea: 'SE4',
      address: { street: null, postalCode: '234 56', city: 'Provby' },
    })
    expect(effective.site).toMatchObject({
      facilityId: '735999000000000020', gridAreaId: null, priceArea: 'SE4',
      address: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby', country: 'SE' },
      addressParts: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby' },
    })
    expect(facility).toEqual({
      siteId: facts.site.siteId,
      values: { facilityId: '735999000000000020', gridAreaId: null, priceArea: 'SE4', address: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby' } },
      changes: [
        { field: 'facilityId', stored: null, entered: '735999000000000020' },
        { field: 'priceArea', stored: null, entered: 'SE4' },
        { field: 'postalCode', stored: null, entered: '234 56' },
        { field: 'city', stored: null, entered: 'Provby' },
      ],
    })
    const built = buildContractDocumentValues(effective, { issuedAt: ISSUED_AT })
    expect(built.missing).toEqual([])
    expect(built.values.anlaggning).toMatchObject({ id: '735999000000000020', omrades_id: null, elomrade: 'SE4', adress: 'Kundvägen 2, 234 56 Provby' })
  })

  it('a blank entry keeps the stored value and is never a change; the same value written differently is no change', () => {
    const facts = syntheticFacts('fastpris', 'business')
    const { facts: effective, facility } = applyContractSendFacility(facts, {
      facilityId: null, gridAreaId: 'tst', priceArea: null, address: { street: null, postalCode: '23456', city: null },
    })
    expect(effective.site).toEqual(facts.site)
    expect(facility.changes).toEqual([])
    expect(applyContractSendFacility(facts, null)).toEqual({ facts, facility: { siteId: facts.site.siteId, values: contractSendFacilityFromFacts(facts), changes: [] } })
  })
})
