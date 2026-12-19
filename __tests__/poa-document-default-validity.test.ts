// Owner decision D5 (2026-12-19): a fullmakt without an end date is valid for 12
// months from the acceptance, through the day before the same date 12 months
// later (one standard with the explicit validity choice), and the PDF prints that last valid day. Calls the
// real rule, the evidence helpers and the archive/renderer over the in-memory
// Supabase port.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))

import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { defaultPowerOfAttorneyLastValidDay, POA_DEFAULT_VALIDITY_MONTHS } from '@/lib/customers/poaReadiness'
import { lastDayAfterMonths, normalizePoaValidityChoice, resolvePoaValidity } from '@/lib/customers/poaValidity'
import { buildFullmaktPdfLines } from '@/lib/email/fullmaktPdf'
import { poaApprovedValidity, poaEvidenceFingerprintV2, poaPrintedValidity } from '@/lib/email/poaMailEvidence'

const A = '11111111-1111-4111-8111-111111111111'
const B = '55555555-5555-4555-8555-555555555555'
const P = '33333333-3333-4333-8333-333333333333'
const acceptedAt = '2026-10-01T10:00:00Z'
const RULE = { schema: 'gridex_poa_default_validity_v1', rule: '12_months_from_acceptance_inclusive', calendar: 'Europe/Stockholm', accepted_at: acceptedAt, valid_to: '2027-09-30' }

function frozen(validity: Row): Row {
  return {
    schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger', captured_at: acceptedAt, accepted_at: acceptedAt,
    holder: { company_id: A, name: 'Approved Holder AB', organization_number: '559999-9984' }, executor: null,
    customer: { customer_id: 'customer-a', found: true, name: 'Synthetic Alpha', identity: '19900101-0000' },
    facility: { site_id: null, found: false }, metering_point: { id: null, found: false }, validity,
  }
}
function poaRow(overrides: Row = {}, evidence: Row = {}): Row {
  return {
    id: P, company_id: A, customer_id: 'customer-a', status: 'signed', source: 'website_api', reference: 'POA-D5', method: 'website_acceptance',
    accepted_at: acceptedAt, signer_name: 'Synthetic Alpha', signer_identity_number: '19900101-0000', signed_scope_snapshot: ['supplier_switch'],
    fullmakt_snapshot: { legal_text: { body: 'Exact approved authorization text.', title: 'Fullmakt', version: 'v1' } },
    evidence_payload: { verification_reference: 'verification-d5', ip_address: '192.0.2.10', ip_address_source: 'signer_reported', ...evidence },
    metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z', ...overrides,
  }
}
const seed = (poa: Row) => createFakeDb({
  companies: [{ id: A, name: 'Approved Holder AB', legal_name: 'Approved Holder AB', org_number: '559999-9984' },
    { id: B, name: 'Other Tenant AB', legal_name: 'Other Tenant AB', org_number: '559999-9976' }],
  customers: [{ id: 'customer-a', company_id: A, full_name: 'Synthetic Alpha', personal_number: '19900101-0000' }],
  customer_sites: [], powers_of_attorney: [poa],
})
const printedText = async (companyId = A) => (await ensurePoaPdfArchive({ companyId, customerId: 'customer-a', powerOfAttorneyId: P })).pdf
  .toString('latin1').replace(/\\([()])/g, '$1')
// The PDF wraps long lines into separate text operators; join them back to read the sentence.
const printedSentence = async (companyId = A) => [...(await printedText(companyId)).matchAll(/\((.*)\) Tj/g)].map((m) => m[1].trim()).join(' ')
const printedLine = async (companyId = A) => (await printedText(companyId)).split('\n').find((line) => line.includes('Sista giltighetsdag'))
const COUNTED_NO_START = 'Fullmakten g\xe4ller i 12 m\xe5nader fr\xe5n godk\xe4nnandet, till och med dagen f\xf6re samma datum (till och med 2027-09-30).'
const COUNTED = 'Fullmakten g\xe4ller i 12 m\xe5nader fr\xe5n godk\xe4nnandet, till och med dagen f\xf6re samma datum (fr\xe5n och med 2026-10-01 till och med 2027-09-30).'

beforeEach(() => { io.db = seed(poaRow()) })

describe('the 12-month rule', () => {
  it('counts from the Stockholm acceptance day, like the database trigger', () => {
    expect(defaultPowerOfAttorneyLastValidDay('2026-10-01T10:00:00Z')).toBe('2027-09-30')
    expect(defaultPowerOfAttorneyLastValidDay('2026-12-31T23:30:00Z')).toBe('2027-12-31')
    // Clamp first, then the day before: 2028-02-29 + 12 months = 2029-02-28.
    expect(defaultPowerOfAttorneyLastValidDay('2028-02-29T10:00:00Z')).toBe('2029-02-27')
    expect(defaultPowerOfAttorneyLastValidDay('2026-03-31T21:59:00Z')).toBe('2027-03-30')
    expect(defaultPowerOfAttorneyLastValidDay('2027-01-15T10:00:00Z')).toBe('2028-01-14')
    expect(defaultPowerOfAttorneyLastValidDay(null)).toBeNull()
    expect(defaultPowerOfAttorneyLastValidDay('not a date')).toBeNull()
  })
})

describe('one standard for 12 months', () => {
  it('the default and an explicit 12-month choice end on the same last day for the same start', () => {
    for (const [acceptedAt, start] of [['2027-01-15T10:00:00Z', '2027-01-15'], ['2028-02-29T10:00:00Z', '2028-02-29'],
      ['2026-03-31T21:59:00Z', '2026-03-31'], ['2026-12-31T23:30:00Z', '2027-01-01'], ['2026-10-25T00:30:00Z', '2026-10-25']] as const) {
      const explicit = resolvePoaValidity(normalizePoaValidityChoice({ starts: 'on_signing', ends: 'months', months: 12 }, start), start).validTo
      expect(defaultPowerOfAttorneyLastValidDay(acceptedAt), acceptedAt).toBe(explicit)
      expect(resolvePoaValidity(null, start).validTo, start).toBe(explicit)
      expect(lastDayAfterMonths(start, POA_DEFAULT_VALIDITY_MONTHS)).toBe(explicit)
    }
    expect(defaultPowerOfAttorneyLastValidDay('2027-01-15T10:00:00Z')).toBe('2028-01-14')
  })
})

describe('the PDF prints the last valid day', () => {
  it('prints the day stored by the database rule and says it is the 12-month rule', async () => {
    io.db = seed(poaRow({ valid_to: '2027-09-30', valid_until: '2027-09-30' },
      { validity_default: RULE, acceptance_parties: frozen({ valid_from: null, valid_to: '2027-09-30', valid_until: '2027-09-30' }) }))
    expect(await printedLine()).toContain('Sista giltighetsdag: 2027-09-30')
    expect(await printedLine()).not.toContain('ingen sista dag angavs')
    expect(await printedSentence()).toContain(COUNTED_NO_START)
  })

  it('computes the day for an acceptance frozen without an end date', async () => {
    io.db = seed(poaRow({}, { acceptance_parties: frozen({ valid_from: '2026-10-01', valid_to: null, valid_until: null }) }))
    expect(await printedLine()).toContain('Sista giltighetsdag: 2027-09-30')
    expect(await printedSentence()).toContain(COUNTED)
  })

  it('computes the day for a legacy capture and a signing snapshot without an end', async () => {
    expect(await printedSentence()).toContain(COUNTED_NO_START)
    const snapshot = poaRow({ fullmakt_snapshot: { valid_from: '2026-10-01', legal_text: { body: 'Text.', title: 'Fullmakt', version: 'v1' } } })
    expect(poaPrintedValidity(snapshot)).toEqual({ validFrom: '2026-10-01', validTo: '2027-09-30', validToRule: 'default_12_months' })
  })

  it('prints an approved end date as approved', async () => {
    io.db = seed(poaRow({ valid_to: '2027-03-31' }, { acceptance_parties: frozen({ valid_from: null, valid_to: '2027-03-31', valid_until: null }) }))
    const line = await printedLine()
    expect(line).toContain('Sista giltighetsdag: 2027-03-31')
    expect(line).not.toContain('12 m\xe5nader')
    expect(await printedSentence()).not.toContain('12 m\xe5nader')
    // A forged rule record that does not match the rule is not believed.
    expect(poaPrintedValidity(poaRow({ valid_to: '2027-03-31' }, { validity_default: { ...RULE, valid_to: '2027-03-31' } })).validToRule).toBe('approved')
  })

  it('without an acceptance there is no rule to print', () => {
    expect(poaPrintedValidity(poaRow({ accepted_at: null, signed_at: null }))).toMatchObject({ validTo: null, validToRule: null })
    expect(buildFullmaktPdfLines({ validTo: null }).join('\n')).toContain('Sista giltighetsdag: ingen sista dag angavs vid godk\xe4nnandet')
    // Layout 1 is kept byte-for-byte so archives rendered before the period text was added still rebind.
    expect(buildFullmaktPdfLines({ validTo: '2027-09-30', validToRule: 'default_12_months', layout: 1 }).join('\n'))
      .toContain('Sista giltighetsdag: 2027-09-30 (12 m\xe5nader fr\xe5n godk\xe4nnandet, ingen sista dag angavs)')
  })

  it('does not move the stored evidence binding', () => {
    const legacy = poaRow()
    expect(poaApprovedValidity(legacy)).toEqual({ validFrom: null, validTo: null, frozen: false })
    const before = poaEvidenceFingerprintV2(legacy)
    poaPrintedValidity(legacy)
    expect(poaEvidenceFingerprintV2(legacy)).toBe(before)
  })

  it('another company cannot render the fullmakt', async () => {
    await expect(printedLine(B)).rejects.toThrow()
    expect(io.db.storageUploads).toHaveLength(0)
  })
})
