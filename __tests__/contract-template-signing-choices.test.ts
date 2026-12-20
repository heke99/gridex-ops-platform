// Plan 20261219 avtalsmallar, step C: each checkbox of a frozen contract document maps to its
// existing evidence; the fullmakt scopes are exactly the ticked boxes; required boxes are enforced.
import { describe, expect, it } from 'vitest'

import { renderContractDocument, type RenderedContractDocument } from '@/lib/contract-documents/render'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { buildContractDocumentValues } from '@/lib/customer-contracts/templateDocumentValues'
import {
  signedTemplateCheckboxStates,
  templateContractPdfNote,
  templateEarlyStartTextVersion,
  templateSignatureEvidence,
  templateSigningChoices,
  TemplateSigningChoiceError,
  templateSigningErrorText,
} from '@/lib/customer-contracts/templateSigningChoices'
import { ISSUED_AT, starterSource, templateInput } from './helpers/contractDocumentFixtures'
import { syntheticFacts } from './helpers/contractTemplateFacts'

function doc(productKey: ContractDocumentProductKey, kind: ContractDocumentCustomerKind, soleTrader = false): RenderedContractDocument {
  const facts = syntheticFacts(productKey, kind, { soleTrader })
  const built = buildContractDocumentValues(facts, { issuedAt: ISSUED_AT })
  return renderContractDocument({ template: templateInput(starterSource(productKey, kind), productKey, kind), values: built.values, issuedAt: ISSUED_AT })
}

function required(d: RenderedContractDocument): string[] {
  return d.checkboxes.filter((checkbox) => checkbox.required).map((checkbox) => checkbox.key)
}

function refusal(run: () => unknown): TemplateSigningChoiceError {
  try {
    run()
  } catch (error) {
    if (error instanceof TemplateSigningChoiceError) return error
    throw error
  }
  throw new Error('expected a refusal')
}

describe('template signing choices', () => {
  it('kvartspris private: consent, terms, fullmakt and early start each map to their evidence', () => {
    const d = doc('kvartspris', 'private')
    const keys = d.checkboxes.map((checkbox) => checkbox.key)
    expect(keys).toEqual(expect.arrayContaining(['fullmakt.information', 'fullmakt.byte', 'samtycke.kvartspris', 'villkor.accept', 'anger.tidig_start']))
    const all = templateSigningChoices(d, keys, { powerOfAttorneyRequired: true })
    expect(all.powerOfAttorneyAccepted).toBe(true)
    expect(all.powerOfAttorneyScopes).toEqual(['supplier_switch', 'facility_information_lookup'])
    expect(all.dynamicPriceConsentAccepted).toBe(true)
    const earlyStartText = d.checkboxes.find((checkbox) => checkbox.key === 'anger.tidig_start')!.text
    expect(all.earlyStart).toEqual({ requested: true, textVersion: templateEarlyStartTextVersion(earlyStartText) })
    expect(all.earlyStart!.textVersion).toMatch(/^avtalsmall-tidig-start\+sha256:[0-9a-f]{64}$/)
    expect(all.checkboxKeys).toEqual(keys)
    expect(Object.values(all.states).every(Boolean)).toBe(true)

    // Only the switch fullmakt: one scope. Early start left unticked is a stored "no".
    const minimal = templateSigningChoices(d, [...required(d), 'fullmakt.byte'], { powerOfAttorneyRequired: true })
    expect(minimal.powerOfAttorneyScopes).toEqual(['supplier_switch'])
    expect(minimal.earlyStart?.requested).toBe(false)
    expect(minimal.states['anger.tidig_start']).toBe(false)
    expect(minimal.states['fullmakt.information']).toBe(false)
  })

  it('refuses an unticked required box, naming it in Swedish', () => {
    const d = doc('kvartspris', 'private')
    const error = refusal(() => templateSigningChoices(d, ['villkor.accept', 'fullmakt.byte'], { powerOfAttorneyRequired: false }))
    expect(error.code).toBe('contract_checkbox_required')
    expect(error.checkboxKey).toBe('samtycke.kvartspris')
    expect(error.message).toContain('Särskilt samtycke till dynamiskt elpris (kvartspris)')
  })

  it('refuses a key that is not in the document', () => {
    const d = doc('rorligt_manadspris', 'private')
    expect(refusal(() => templateSigningChoices(d, [...required(d), 'samtycke.kvartspris'], { powerOfAttorneyRequired: false })).code)
      .toBe('contract_checkbox_unknown')
  })

  it('refuses the information fullmakt without the switch fullmakt, and a required fullmakt not given', () => {
    const d = doc('rorligt_manadspris', 'private')
    expect(refusal(() => templateSigningChoices(d, [...required(d), 'fullmakt.information'], { powerOfAttorneyRequired: false })).code)
      .toBe('contract_poa_information_without_switch')
    expect(refusal(() => templateSigningChoices(d, required(d), { powerOfAttorneyRequired: true })).code).toBe('contract_poa_required')
    const optional = templateSigningChoices(d, required(d), { powerOfAttorneyRequired: false })
    expect(optional.powerOfAttorneyAccepted).toBe(false)
    expect(optional.powerOfAttorneyScopes).toEqual([])
    expect(optional.dynamicPriceConsentAccepted).toBe(false)
  })

  it('fastpris requires its product confirmation (product_confirmation evidence)', () => {
    const d = doc('fastpris', 'private')
    const confirmation = d.checkboxes.find((checkbox) => checkbox.evidence === 'product_confirmation')
    expect(confirmation?.required).toBe(true)
    expect(refusal(() => templateSigningChoices(d, required(d).filter((key) => key !== confirmation!.key), { powerOfAttorneyRequired: false })).checkboxKey)
      .toBe(confirmation!.key)
  })

  it('an AB has no early-start choice; an enskild firma has it', () => {
    const ab = doc('kvartspris', 'business')
    expect(ab.checkboxes.some((checkbox) => checkbox.evidence === 'early_start_request')).toBe(false)
    expect(templateSigningChoices(ab, required(ab), { powerOfAttorneyRequired: false }).earlyStart).toBeNull()
    const soleTrader = doc('kvartspris', 'business', true)
    const choices = templateSigningChoices(soleTrader, [...required(soleTrader), 'anger.tidig_start'], { powerOfAttorneyRequired: false })
    expect(choices.earlyStart?.requested).toBe(true)
  })

  it('reads the signed states back only when they match the document', () => {
    const d = doc('kvartspris', 'private')
    const choices = templateSigningChoices(d, [...required(d), 'fullmakt.byte'], { powerOfAttorneyRequired: false })
    const snapshot = d.checkboxes.map((checkbox) => ({ key: checkbox.key, evidence: checkbox.evidence, required: checkbox.required, checked: choices.states[checkbox.key] }))
    expect(signedTemplateCheckboxStates(d, snapshot)).toEqual(choices.states)
    expect(signedTemplateCheckboxStates(d, snapshot.slice(1))).toBeNull()
    expect(signedTemplateCheckboxStates(d, [...snapshot, snapshot[0]])).toBeNull()
    expect(signedTemplateCheckboxStates(d, snapshot.map((entry) => entry.required ? { ...entry, checked: false } : entry))).toBeNull()
    expect(signedTemplateCheckboxStates(d, null)).toBeNull()
  })

  it('the package note names one signed contract PDF and the fullmakt when given', () => {
    expect(templateContractPdfNote(null)).toBe('Ditt signerade avtal med alla villkor bifogas som PDF.')
    expect(templateContractPdfNote(['supplier_switch'])).toMatch(/^Ditt signerade avtal och din fullmakt bifogas som PDF-filer\. Fullmakten omfattar/)
    expect(templateContractPdfNote(null)).not.toContain('avtalsbekräftelse')
  })

  it('the signing page explains a refusal with the same Swedish text as the refusal itself', () => {
    const d = doc('kvartspris', 'private')
    const refused = refusal(() => templateSigningChoices(d, [], { powerOfAttorneyRequired: false }))
    expect(templateSigningErrorText(refused.code, refused.checkboxKey)).toBe(refused.message)
    const poa = refusal(() => templateSigningChoices(d, required(d), { powerOfAttorneyRequired: true }))
    expect(templateSigningErrorText(poa.code, poa.checkboxKey)).toBe(poa.message)
    const information = refusal(() => templateSigningChoices(d, [...required(d), 'fullmakt.information'], { powerOfAttorneyRequired: false }))
    expect(templateSigningErrorText(information.code, null)).toBe(information.message)
    expect(templateSigningErrorText('contract_document_changed', null)).toBe('Avtalet har ändrats sedan sidan visades. Läs in sidan igen innan du signerar.')
  })

  it('a query string never puts its own text on the page: unknown codes and keys get no or a generic text', () => {
    expect(templateSigningErrorText('<script>', null)).toBeNull()
    expect(templateSigningErrorText(undefined, undefined)).toBeNull()
    expect(templateSigningErrorText('contract_checkbox_required', '<b>okänd</b>')).toBe('Kryssa i alla rutor som krävs för att kunna signera avtalet.')
    expect(templateSigningErrorText('contract_checkbox_required', 'villkor.accept')).toMatch(/^Kryssa i rutan "[^<>]+" för att kunna signera avtalet\.$/)
  })

  it('the signer is the private customer, or the representative printed in a business document', () => {
    const base = { customerName: 'Cecilia Exempel', identityPersonalNumber: '198112189876', signedAt: '2027-02-03T13:05:00.000Z', signatureSnapshotSha256: 'a'.repeat(64) }
    expect(templateSignatureEvidence(doc('fastpris', 'private'), base)).toEqual({
      signerName: 'Cecilia Exempel', signedAt: base.signedAt, method: 'email_link', personalNumber: '198112189876', verificationNumber: 'a'.repeat(64),
    })
    const business = templateSignatureEvidence(doc('fastpris', 'business'), { ...base, customerName: 'Exempelbolaget AB' })
    expect(business).toMatchObject({ signerName: 'Bertil Exempel', method: 'email_link', verificationNumber: 'a'.repeat(64) })
    expect(business.personalNumber).not.toBe('198112189876')
  })
})
