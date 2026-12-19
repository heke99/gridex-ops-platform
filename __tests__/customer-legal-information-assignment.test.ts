// AVT-093 (Ops part): a pure information assignment is a package of its own,
// separate from the supplier switch package. The purpose sentences come from
// lib/customers/poaPurposes.ts. Two companies: references never coincide.
import { describe, expect, it } from 'vitest'
import {
  buildCustomerLegalDocuments,
  customerLegalAssignmentForScopes,
  renderCustomerLegalDocumentBody,
} from '@/lib/legal/customerDocumentPackage'
import { POA_PURPOSE_LABELS } from '@/lib/customers/poaPurposes'

const COMPANY_A = '00000000-0000-4000-8000-0000000000a1'
const COMPANY_B = '00000000-0000-4000-8000-0000000000b1'
const BUNDLE = '00000000-0000-4000-8000-000000000020'

const moduleVersion = (moduleKey: string, index: number) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  module_key: moduleKey, version: `v${index}`, title: moduleKey, published_at: '2026-12-01T10:00:00.000Z',
  content_sha256: String(index).padStart(64, 'a').slice(-64), legal_bundle_version_id: BUNDLE,
})
const poaOnly = [moduleVersion('power_of_attorney', 5)]
const switchPackage = [moduleVersion('agreement_confirmation', 1), moduleVersion('power_of_attorney', 5), moduleVersion('withdrawal_right', 6)]

describe('which assignment the scopes describe', () => {
  it.each([
    [['supplier_switch'], 'supplier_switch'],
    [['supplier_switch', 'grid_owner_data'], 'supplier_switch'],
    [['grid_owner_data'], 'information_only'],
    [['facility_information_lookup'], 'information_only'],
    [['current_supplier_contract'], 'information_only'],
  ])('%j is %s', (scopes, expected) => {
    expect(customerLegalAssignmentForScopes(scopes)).toBe(expected)
  })
})

describe('an information-only package', () => {
  it('holds only the fullmakt, says it gives no switch right and names the information purposes from poaPurposes', () => {
    const [document, ...rest] = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly,
      assignment: 'information_only', scopes: ['grid_owner_data', 'current_supplier_contract'] })
    expect(rest).toEqual([])
    expect(document.requirement_code).toBe('power_of_attorney')
    expect(document.title).toBe('Fullmakt för inhämtning av uppgifter')
    expect(document.description).toContain(POA_PURPOSE_LABELS.grid_owner_data)
    expect(document.description).toContain(POA_PURPOSE_LABELS.current_supplier_contract)
    expect(document.description).not.toContain(POA_PURPOSE_LABELS.metering_data)
    expect(document.description).toContain('ger inte rätt att byta elleverantör')
    expect(document.description).not.toContain(POA_PURPOSE_LABELS.supplier_switch)
  })

  it('gets its own reference, version and hash, never those of the switch package', () => {
    const info = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly, assignment: 'information_only' })[0]
    const switchPoa = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly })[0]
    expect(info.document_reference).not.toBe(switchPoa.document_reference)
    expect(info.document_version).not.toBe(switchPoa.document_version)
    expect(info.document_hash).not.toBe(switchPoa.document_hash)
    const otherCompany = buildCustomerLegalDocuments({ companyId: COMPANY_B, legalBundleVersionId: BUNDLE, modules: poaOnly, assignment: 'information_only' })[0]
    expect(otherCompany.document_reference).not.toBe(info.document_reference)
  })

  it('without scopes names every information purpose', () => {
    const [document] = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly, assignment: 'information_only' })
    for (const key of ['grid_owner_data', 'current_supplier_contract', 'metering_data'] as const) expect(document.description).toContain(POA_PURPOSE_LABELS[key])
  })

  it.each([
    ['an agreement or withdrawal module', switchPackage, undefined, 'customer_legal_document_information_assignment_mixed'],
    ['no fullmakt module', [moduleVersion('withdrawal_right', 6)], undefined, 'customer_legal_document_information_assignment_mixed'],
    ['a switch scope', poaOnly, ['supplier_switch'], 'customer_legal_document_information_assignment_has_switch'],
  ])('is refused with %s', (_name, modules, scopes, code) => {
    expect(() => buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules, assignment: 'information_only', scopes }))
      .toThrow(code)
  })

  it('renders a body that names only the information purposes and the exclusion', () => {
    const body = renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', assignment: 'information_only', scopes: ['facility_information_lookup'],
      modules: [{ title: 'Fullmakt', body: 'Kunden ger fullmakt.' }] })
    expect(body.split('\n\n')[0]).toBe('Fullmakt för inhämtning av uppgifter')
    expect(body).toContain('ger inte rätt att byta elleverantör')
    expect(body).toContain(`1) ${POA_PURPOSE_LABELS.grid_owner_data} 2) ${POA_PURPOSE_LABELS.metering_data}`)
    expect(body).not.toContain(POA_PURPOSE_LABELS.supplier_switch)
    expect(body).toContain('Kunden ger fullmakt.')
    expect(() => renderCustomerLegalDocumentBody({ kind: 'agreement', assignment: 'information_only', modules: [] }))
      .toThrow('customer_legal_document_information_assignment_mixed')
  })
})

describe('the switch package is unchanged', () => {
  it('keeps its three documents, titles and the earlier hash and reference when no assignment is given', () => {
    const implicit = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: switchPackage })
    const explicit = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: switchPackage, assignment: 'supplier_switch' })
    expect(explicit).toEqual(implicit)
    expect(implicit.map((document) => document.title)).toEqual(['Elhandelsavtal och fullständiga villkor', 'Fullmakt', 'Information om ångerrätt och ångerblankett'])
    expect(renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', modules: [] }))
      .toBe(renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', assignment: 'supplier_switch', modules: [] }))
  })
})
