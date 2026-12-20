// Plan row 23v: the information-assignment heading and exclusion sentence lived
// in lib/legal/customerDocumentPackage.ts and the three assignment headings in
// lib/customer-portal/publicDto.ts. They now come from one place,
// lib/customers/poaPurposes.ts, with every existing output byte-identical. The
// assignment type (switch, move-out, information-only) is decided by one rule.
// A move-out fullmakt is no longer described as "endast inhämtning av uppgifter".
// Two companies: references never coincide.
import { describe, expect, it } from 'vitest'
import {
  POA_ASSIGNMENT_HEADINGS,
  POA_INFORMATION_ONLY_EXCLUSION,
  poaAssignmentForScopes,
} from '@/lib/customers/poaPurposes'
import {
  buildCustomerLegalDocuments,
  customerLegalAssignmentForScopes,
  renderCustomerLegalDocumentBody,
} from '@/lib/legal/customerDocumentPackage'
import { POWER_OF_ATTORNEY_ASSIGNMENT_HEADINGS, powerOfAttorneyAssignment, publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'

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

describe('one source for the assignment wording', () => {
  it('keeps the exact texts', () => {
    expect(POA_ASSIGNMENT_HEADINGS).toEqual({
      supplier_switch: 'Fullmakt för leverantörsbyte',
      move_out: 'Fullmakt för utflyttning',
      information_only: 'Fullmakt för inhämtning av uppgifter',
    })
    expect(POA_INFORMATION_ONLY_EXCLUSION).toBe('Fullmakten ger inte rätt att byta elleverantör eller att ingå avtal för din räkning.')
    expect(POWER_OF_ATTORNEY_ASSIGNMENT_HEADINGS).toEqual(POA_ASSIGNMENT_HEADINGS)
  })

  it('the information-only package output is byte-identical', () => {
    const [document] = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly,
      assignment: 'information_only', scopes: ['grid_owner_data'] })
    expect(document.title).toBe('Fullmakt för inhämtning av uppgifter')
    expect(document.description).toBe('Fullmakt att hämta uppgifter för din räkning: Hämta dina kunduppgifter och uppgifter om anläggningen från nätägaren, '
      + 'inklusive att begära anläggnings-id. Fullmakten ger inte rätt att byta elleverantör eller att ingå avtal för din räkning.')
    const body = renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', assignment: 'information_only', scopes: ['grid_owner_data'],
      modules: [{ title: 'Fullmakt', body: 'Text.' }] })
    expect(body).toBe([
      'Fullmakt för inhämtning av uppgifter',
      'Denna fullmakt gäller endast inhämtning av uppgifter för din räkning. Fullmakten ger inte rätt att byta elleverantör eller att ingå avtal för din räkning.',
      'Fullmakten omfattar: 1) Hämta dina kunduppgifter och uppgifter om anläggningen från nätägaren, inklusive att begära anläggnings-id.',
      '1. Fullmakt',
      'Text.',
    ].join('\n\n'))
  })
})

describe('one rule for the assignment type', () => {
  it.each([
    [['supplier_switch'], 'supplier_switch'],
    [['supplier_switch', 'move_out'], 'supplier_switch'],
    [['move_out'], 'move_out'],
    [['move_out', 'facility_information_lookup'], 'move_out'],
    [['facility_information_lookup'], 'information_only'],
    [['grid_owner_data'], 'information_only'],
  ])('%j is %s in the portal and in the package', (scopes, expected) => {
    expect(poaAssignmentForScopes(scopes)).toBe(expected)
    expect(customerLegalAssignmentForScopes(scopes)).toBe(expected)
    expect(powerOfAttorneyAssignment({ signed_at: '2026-12-01T10:00:00Z', signed_scope_snapshot: scopes })).toBe(expected)
  })

  it('no purpose gives no assignment', () => {
    expect(poaAssignmentForScopes([])).toBeNull()
    expect(poaAssignmentForScopes(['unknown'])).toBeNull()
  })
})

describe('a move-out assignment in the package', () => {
  it('is not described as information only, and keeps the earlier package unchanged', () => {
    for (const modules of [poaOnly, switchPackage]) {
      const moveOut = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules, assignment: 'move_out', scopes: ['move_out'] })
      const earlier = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules })
      expect(moveOut).toEqual(earlier)
      for (const document of moveOut) expect(document.title).not.toBe(POA_ASSIGNMENT_HEADINGS.information_only)
    }
    expect(renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', assignment: 'move_out', modules: [] }))
      .toBe(renderCustomerLegalDocumentBody({ kind: 'power_of_attorney', modules: [] }))
  })

  it('an information-only package refuses move-out scopes', () => {
    expect(() => buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly,
      assignment: 'information_only', scopes: ['move_out'] })).toThrow('customer_legal_document_information_assignment_has_move_out')
  })

  it('references differ between two companies', () => {
    const a = buildCustomerLegalDocuments({ companyId: COMPANY_A, legalBundleVersionId: BUNDLE, modules: poaOnly, assignment: 'move_out' })[0]
    const b = buildCustomerLegalDocuments({ companyId: COMPANY_B, legalBundleVersionId: BUNDLE, modules: poaOnly, assignment: 'move_out' })[0]
    expect(a.document_reference).not.toBe(b.document_reference)
  })
})

describe('the portal heading for each assignment', () => {
  it('uses the shared headings', () => {
    const dto = publicPortalPowerOfAttorney('company-a', { id: 'x', status: 'signed', signed_at: '2026-12-01T10:00:00Z',
      accepted_at: '2026-12-01T10:00:00Z', scope: 'move_out', signed_scope_snapshot: ['move_out'] })
    expect(dto).toMatchObject({ assignment: 'move_out', heading: 'Fullmakt för utflyttning' })
  })
})
