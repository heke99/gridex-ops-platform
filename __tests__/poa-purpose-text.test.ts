// masterplan: AVT-026, AVT-067 (owner decision 2026-12-19)
// A fullmakt for the supplier switch also covers getting information: customer
// and facility data from the grid owner (including requesting the
// anläggnings-id) and the current contract from the current supplier
// (binding, notice end, earliest switch date). The text must say so: one shared
// list of purpose labels, printed by the fullmakt PDF, the confirmation mails,
// the signing-link page, the contract PDF's fullmakt section and the staff
// register. Earlier archived PDFs (layouts 1, 2 and 3) still verify byte for byte.
// Owner decision 2026-12-19 (20261219590000): a move-out fullmakt lists the
// move-out and the same information purposes, with when the customer can move
// instead of switch; never the switch. Layout 4 prints that; layout 3 is kept.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  POA_MOVE_OUT_CONTRACT_LABEL,
  POA_PURPOSE_LABELS,
  POA_PURPOSE_ORDER,
  poaCoverageFromScopes,
  poaPurposeKeysFromScopes,
  poaPurposeLabels,
  poaPurposeSentence,
  poaPurposeTextContradictions,
  storedPoaScopes,
} from '@/lib/customers/poaPurposes'
import { powerOfAttorneyCoverageFromScopes } from '@/lib/operations/powerOfAttorneyWorkflow'
import { buildFullmaktPdfLines, FULLMAKT_PDF_LAYOUTS, renderFullmaktPdf } from '@/lib/email/fullmaktPdf'
import { buildAgreementPdfLines, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { fullmaktTermRows } from '@/app/sign/fullmakt/[token]/fullmaktTerms'
import { poaConfirmationPurposeNote } from '@/lib/customers/poaSigningLinkModel'
import {
  companiesWithContradictingPoaLegalText,
  companiesWithPoaPurposeTemplateFindings,
  poaPurposeTemplateFindings,
} from '@/lib/customers/poaConfirmationTemplate'
import { contractConfirmationPdfNote } from '@/lib/customer-contracts/contractDocumentTerms'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const BOTH = ['supplier_switch', 'facility_information_lookup']
const MOVE = ['move_out']
const MOVE_LOOKUP = ['move_out', 'facility_information_lookup']
const flat = (lines: string[]) => lines.join(' ').replace(/\s+/g, ' ')

const SWITCH = 'Byta elleverantör för din räkning'
const GRID = 'anläggnings-id'
const CONTRACT = 'nuvarande elavtal'
const BINDING = 'bindningstid'
const NOTICE = 'uppsägningstid'
const EARLIEST = 'tidigast kan byta'

function expectEveryPurpose(text: string) {
  for (const fragment of [SWITCH, GRID, 'nätägaren', CONTRACT, 'nuvarande elleverantör', BINDING, NOTICE, EARLIEST]) {
    expect(text).toContain(fragment)
  }
}

const MOVE_OUT = 'Anmäla din flytt'
const CAN_MOVE = 'när du kan flytta'
/** A move-out fullmakt: the move-out and the information purposes, never the switch. */
function expectEveryMoveOutPurpose(text: string, metering = false) {
  for (const fragment of [MOVE_OUT, GRID, 'nätägaren', CONTRACT, 'nuvarande elleverantör', BINDING, NOTICE, CAN_MOVE]) {
    expect(text).toContain(fragment)
  }
  expect(text).not.toContain(SWITCH)
  expect(text).not.toContain(EARLIEST)
  if (metering) expect(text).toContain(POA_PURPOSE_LABELS.metering_data)
  else expect(text).not.toContain(POA_PURPOSE_LABELS.metering_data)
}

describe('shared purpose labels', () => {
  it('derives the same coverage as the database rule and every TS grant path', () => {
    for (const scopes of [['supplier_switch'], BOTH, ['facility_information_lookup'], ['grid_owner_data'],
      ['current_supplier_contract'], ['metering_data'], ['move_out'], []]) {
      expect(powerOfAttorneyCoverageFromScopes(scopes)).toEqual(poaCoverageFromScopes(scopes))
    }
    expect(poaCoverageFromScopes(['supplier_switch'])).toEqual({
      coversGridOwnerData: true, coversCurrentSupplierContract: true, coversMeteringData: false })
  })

  it('lists switch, grid-owner information and current-contract information for a supplier-switch fullmakt', () => {
    expect(poaPurposeKeysFromScopes(['supplier_switch'])).toEqual(['supplier_switch', 'grid_owner_data', 'current_supplier_contract'])
    expect(poaPurposeKeysFromScopes(BOTH)).toEqual(['supplier_switch', 'grid_owner_data', 'current_supplier_contract', 'metering_data'])
    expect(poaPurposeKeysFromScopes(['facility_information_lookup'])).toEqual(['grid_owner_data', 'metering_data'])
    expect(POA_PURPOSE_ORDER.filter((key) => key !== 'move_out').map((key) => POA_PURPOSE_LABELS[key]))
      .toEqual(poaPurposeLabels(['supplier_switch', 'metering_data']))
    expectEveryPurpose(flat(poaPurposeLabels(['supplier_switch'])))
  })

  it('never names a purpose the signed scopes do not give', () => {
    expect(flat(poaPurposeLabels(['facility_information_lookup']))).not.toContain(SWITCH)
    expect(flat(poaPurposeLabels(['facility_information_lookup']))).not.toContain(CONTRACT)
    expect(flat(poaPurposeLabels(['supplier_switch']))).not.toContain('mätvärden')
    expect(poaPurposeSentence([])).toBeNull()
    expect(poaPurposeSentence(['other_scope'])).toBeNull()
  })

  it('a move-out fullmakt gives grid-owner data and the current contract, facility lookup adds metering data; never the switch', () => {
    expect(poaCoverageFromScopes(MOVE)).toEqual({ coversGridOwnerData: true, coversCurrentSupplierContract: true, coversMeteringData: false })
    expect(poaCoverageFromScopes(MOVE_LOOKUP)).toEqual({ coversGridOwnerData: true, coversCurrentSupplierContract: true, coversMeteringData: true })
    expect(poaPurposeKeysFromScopes(MOVE)).toEqual(['move_out', 'grid_owner_data', 'current_supplier_contract'])
    expect(poaPurposeKeysFromScopes(MOVE_LOOKUP)).toEqual(['move_out', 'grid_owner_data', 'current_supplier_contract', 'metering_data'])
    expect(poaPurposeLabels(MOVE)).toEqual([POA_PURPOSE_LABELS.move_out, POA_PURPOSE_LABELS.grid_owner_data, POA_MOVE_OUT_CONTRACT_LABEL])
    expectEveryMoveOutPurpose(flat(poaPurposeLabels(MOVE)))
    expectEveryMoveOutPurpose(flat(poaPurposeLabels(MOVE_LOOKUP)), true)
    // The switch keeps its own wording.
    expect(poaPurposeLabels(['supplier_switch'])).toContain(POA_PURPOSE_LABELS.current_supplier_contract)
    expect(poaPurposeLabels(['supplier_switch', 'move_out'])).toContain(POA_PURPOSE_LABELS.current_supplier_contract)
  })

  it('reads stored scopes from the immutable snapshot first, then the legacy summary', () => {
    expect(storedPoaScopes({ signed_scope_snapshot: ['supplier_switch'], scope_summary: { scopes: BOTH } })).toEqual(['supplier_switch'])
    expect(storedPoaScopes({ signed_scope_snapshot: [], scope_summary: { scopes: BOTH } })).toEqual(BOTH)
    expect(storedPoaScopes({ scope: 'supplier_switch' })).toEqual([])
    expect(storedPoaScopes(null)).toEqual([])
  })
})

describe('fullmakt PDF', () => {
  const input = {
    reference: 'POA-1', customerName: 'Synthetic Kund', representativeName: 'Alpha El AB', representativeOrganizationNumber: '559999-9984',
    validFrom: '2027-01-15', validTo: '2028-01-14', legalText: 'Godkänd text.', signedScopes: BOTH, verificationReference: 'poa_verification_1',
    validToRule: 'default_12_months' as const, validityText: 'Fullmakten gäller från och med 2027-01-15 till och med 2028-01-14.',
  }

  it('lists every purpose the fullmakt covers in the default layout', () => {
    const text = flat(buildFullmaktPdfLines(input))
    expect(text).toContain('Fullmakten omfattar:')
    expectEveryPurpose(text)
    expect(text).toContain('gentemot nätägaren och kundens nuvarande elleverantör')
  })

  it('lists the move-out purposes in the default layout, and who the holder acts towards', async () => {
    for (const [scopes, metering] of [[MOVE, false], [MOVE_LOOKUP, true]] as const) {
      const text = flat(buildFullmaktPdfLines({ ...input, signedScopes: [...scopes] }))
      expect(text).toContain('Fullmakten omfattar:')
      expectEveryMoveOutPurpose(text, metering)
      expect(text).toContain('gentemot nätägaren och kundens nuvarande elleverantör')
      expect(text).not.toContain('Ytterligare behörighet')
      expect(flat(buildFullmaktPdfLines({ ...input, signedScopes: [...scopes], layout: 4 }))).toBe(text)
    }
  })

  it('keeps layout 3 byte for byte, also for a move-out list, so archives made before the move-out rights still verify', async () => {
    expect(FULLMAKT_PDF_LAYOUTS).toEqual([4, 3, 2, 1])
    const digest = async (signedScopes: string[], layout: 3 | 4) => createHash('sha256').update(await renderFullmaktPdf({ ...input, signedScopes, layout })).digest('hex')
    // Computed before this change.
    expect(await digest(BOTH, 3)).toBe('eb5bf392178893dbd932c0ba64bd2bae1b0c50319cb74d37a110c07239e74f49')
    expect(await digest(MOVE, 3)).toBe('17808e038b1a836bbcae8d0e34bd3eca5d2310c5fd885e6220943a6ee91c23e2')
    expect(await digest(MOVE_LOOKUP, 3)).toBe('2ad550ed0ebbea77a4c2ff57f6e52b224a5b5fe99b6c9e02e22fdbb50cf0e886')
    expect(await digest(['supplier_switch', 'move_out'], 3)).toBe('05196b6e9d73ca80df76cdb71c7c352109d57c7ce06ec88644a6a0dd017e29b6')
    // A switch document is the same in layouts 3 and 4; a move-out document is not.
    expect(await digest(BOTH, 4)).toBe(await digest(BOTH, 3))
    expect(await digest(MOVE, 4)).not.toBe(await digest(MOVE, 3))
    expect(flat(buildFullmaktPdfLines({ ...input, signedScopes: MOVE, layout: 3 }))).toContain('Ytterligare behörighet enligt godkänd fullmaktstext.')
  })

  it('keeps layouts 1 and 2 byte for byte so earlier archives still verify', async () => {
    const old2 = flat(buildFullmaktPdfLines({ ...input, layout: 2 }))
    expect(old2).toContain('Hantering av leverantörsbyte')
    expect(old2).toContain('Inhämtning av anläggningsuppgifter')
    expect(old2).not.toContain('Fullmakten omfattar:')
    expect(old2).toContain('företräder kunden gentemot nätägaren.')
    // Pinned digests of the earlier layouts (the bytes archived before this change).
    const digest = async (layout: 1 | 2 | 3) => createHash('sha256').update(await renderFullmaktPdf({ ...input, layout })).digest('hex')
    const [one, two, three] = [await digest(1), await digest(2), await digest(3)]
    expect(one).toBe(LAYOUT_1_SHA256)
    expect(two).toBe(LAYOUT_2_SHA256)
    expect(new Set([one, two, three]).size).toBe(3)
  })

  it('falls back to the approved text when no scopes were stored', () => {
    expect(flat(buildFullmaktPdfLines({ ...input, signedScopes: [] }))).toContain('Omfattning framgår av den godkända fullmaktstexten.')
  })
})

describe('signing-link page', () => {
  it('lists every purpose from the scopes frozen in the link terms', () => {
    const rows = fullmaktTermRows({ scopes: BOTH, purpose: 'Byte av elleverantör och inhämtning.', holder: { name: 'Alpha El AB' } })
    const purpose = rows.find((row) => row.label === 'Fullmakten omfattar')
    expect(purpose).toBeTruthy()
    expectEveryPurpose(purpose!.value)
    expect(rows.find((row) => row.label === 'Ändamål')).toBeUndefined()
  })

  it('lists the move-out purposes from the scopes frozen in the link terms', () => {
    const purpose = fullmaktTermRows({ scopes: MOVE, purpose: 'Flytt.' }).find((row) => row.label === 'Fullmakten omfattar')
    expectEveryMoveOutPurpose(purpose!.value)
    expect(purpose!.items).toEqual(poaPurposeLabels(MOVE))
  })

  it('keeps the frozen purpose sentence when the terms have no scopes', () => {
    const rows = fullmaktTermRows({ purpose: 'Byte av elleverantör.' })
    expect(rows.find((row) => row.label === 'Ändamål')?.value).toBe('Byte av elleverantör.')
  })
})

describe('confirmation mails', () => {
  it('the fullmakt-link confirmation names every purpose next to the attached PDF', () => {
    const note = poaConfirmationPurposeNote({ signed_scope_snapshot: BOTH })
    expect(note.startsWith('Din fullmakt bifogas som PDF.')).toBe(true)
    expectEveryPurpose(note)
    expect(poaConfirmationPurposeNote({})).toBe('Din fullmakt bifogas som PDF.')
  })

  it('a move-out fullmakt confirmation names the move-out purposes, never the switch', () => {
    expectEveryMoveOutPurpose(poaConfirmationPurposeNote({ signed_scope_snapshot: MOVE }))
    expectEveryMoveOutPurpose(poaConfirmationPurposeNote({ signed_scope_snapshot: MOVE_LOOKUP }), true)
    expectEveryMoveOutPurpose(contractConfirmationPdfNote(MOVE))
  })

  it('the contract confirmation names every purpose only when a fullmakt is attached', () => {
    const note = contractConfirmationPdfNote(BOTH)
    expect(note.startsWith('Din avtalsbekräftelse och din fullmakt bifogas som PDF-filer.')).toBe(true)
    expectEveryPurpose(note)
    expect(contractConfirmationPdfNote(null)).toBe('Din avtalsbekräftelse bifogas som PDF.')
  })
})

describe('contract PDF fullmakt section', () => {
  const base: AgreementPdfInput = {
    companyName: 'Alpha El AB', customerName: 'Synthetic Kund', contractNumber: 'A-1', signedAt: '2027-01-15T10:00:00Z',
    offerReference: 'offer-1', legalVersions: [{ id: 'doc-poa', title: 'Fullmakt', version: 'v1', type: 'power_of_attorney' }],
    powerOfAttorney: 'given', powerOfAttorneyValidity: { validFrom: '2027-01-15', validTo: '2028-01-14' },
  } as AgreementPdfInput

  it('lists every purpose of the given fullmakt', () => {
    const text = flat(buildAgreementPdfLines({ ...base, powerOfAttorneyScopes: BOTH }).map((line) => line.text))
    expect(text).toContain('Fullmakten omfattar:')
    expectEveryPurpose(text)
  })

  it('lists the move-out purposes of a given move-out fullmakt', () => {
    expectEveryMoveOutPurpose(flat(buildAgreementPdfLines({ ...base, powerOfAttorneyScopes: MOVE }).map((line) => line.text)))
  })

  it('prints no purposes when no fullmakt was given', () => {
    const text = flat(buildAgreementPdfLines({ ...base, powerOfAttorney: 'not_given', powerOfAttorneyScopes: BOTH }).map((line) => line.text))
    expect(text).not.toContain('Fullmakten omfattar:')
  })
})

describe('saved company templates', () => {
  it('reports a template that contradicts the purposes, and one that cannot show them; never rewrites', () => {
    const rows = [
      { company_id: A, template_key: 'poa.signing_link_confirmation', is_active: true,
        body_text: 'Fullmakten gäller endast för leverantörsbytet. {{agreement_pdf_note}}' },
      { company_id: B, template_key: 'contract.confirmation_sent', is_active: true, body_text: 'Tack för ditt avtal.' },
      { company_id: B, template_key: 'poa.signing_link_confirmation', is_active: true, body_text: 'Hej {{agreement_pdf_note}}' },
      { company_id: 'c', template_key: 'poa.signing_link_confirmation', is_active: false, body_text: 'endast leverantörsbyte' },
    ]
    const snapshot = JSON.stringify(rows)
    expect(poaPurposeTemplateFindings(rows[0])).toEqual(['contradicts'])
    expect(poaPurposeTemplateFindings(rows[1])).toEqual(['missing_purpose_note'])
    expect(poaPurposeTemplateFindings(rows[2])).toEqual([])
    expect(poaPurposeTemplateFindings(rows[3])).toEqual([])
    expect(companiesWithPoaPurposeTemplateFindings(rows)).toEqual([
      { companyId: A, templateKey: 'poa.signing_link_confirmation', findings: ['contradicts'] },
      { companyId: B, templateKey: 'contract.confirmation_sent', findings: ['missing_purpose_note'] },
    ])
    expect(JSON.stringify(rows)).toBe(snapshot)
  })

  it('reports a company whose own fullmakt text limits it to the switch, per company', () => {
    expect(companiesWithContradictingPoaLegalText([
      { company_id: B, module_key: 'power_of_attorney', status: 'published', body: 'Fullmakten gäller enbart leverantörsbyte.' },
      { company_id: A, module_key: 'power_of_attorney', status: 'published', body: 'Fullmakten omfattar byte och uppgifter.' },
      { company_id: A, module_key: 'power_of_attorney', status: 'draft', body: 'Endast leverantörsbyte.' },
      { company_id: A, module_key: 'terms', status: 'published', body: 'Endast leverantörsbyte.' },
    ])).toEqual([B])
  })

  it('finds a fullmakt text that limits the fullmakt to the switch only', () => {
    expect(poaPurposeTextContradictions('Fullmakten ger endast rätt att genomföra leverantörsbyte.')).toHaveLength(1)
    expect(poaPurposeTextContradictions('Fullmakten ger inte rätt att hämta uppgifter om ditt nuvarande avtal.')).toHaveLength(1)
    expect(poaPurposeTextContradictions('Fullmakten omfattar byte och inhämtning av uppgifter.')).toEqual([])
  })
})

// Bytes of the earlier layouts for the input above, computed before this change.
const LAYOUT_1_SHA256 = 'c317a8f7a3fe0aa9d60bf54923c694190a151d8fa8ee5c4e0e9ce287df67dbfc'
const LAYOUT_2_SHA256 = '804a20fd296608a656a81fca67bb8e28ca096056f24052b874685820afb774bf'
