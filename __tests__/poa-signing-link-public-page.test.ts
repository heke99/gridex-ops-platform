// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
// The public token page: what the customer reads, and the accept action.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  acceptPoaSigningLink: vi.fn(),
  headers: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: mocks.headers }))
vi.mock('next/navigation', () => ({
  redirect: (target: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target }) },
  unstable_rethrow: (error: unknown) => { if ((error as { target?: string }).target) throw error },
}))
vi.mock('@/lib/customers/poaSigningLink', () => ({
  acceptPoaSigningLink: mocks.acceptPoaSigningLink,
  POA_SIGNING_LINK_TOKEN_PATTERN: /^[0-9a-f]{64}$/,
}))

import { acceptFullmaktAction } from '@/app/sign/fullmakt/[token]/actions'
import {
  fullmaktRefusalText,
  fullmaktSignerStatement,
  fullmaktSubmitErrorText,
  fullmaktTermRows,
  fullmaktValidityText,
} from '@/app/sign/fullmakt/[token]/fullmaktTerms'

const token = 'a'.repeat(64)
const terms = {
  contract_number: 'A-1', contract_name: 'Rörligt elavtal',
  holder: { name: 'Alpha El AB', organization_number: '5599999984' },
  executor: { name: 'Alpha Nord', organization_number: null },
  customer: { name: 'Synthetic Consumer', identity: '199001011239' },
  facility: { facility_id: '735999000000000017', street: 'Approved Street 1', postal_code: '11122', city: 'Stockholm' },
  metering_point: { metering_point_id: '735999000000000017' },
  purpose: 'Byte av elleverantör och inhämtning av anläggnings- och mätuppgifter.',
  validity: { months: 12, starts: 'on_acceptance' },
  signer: { kind: 'customer', name: 'Synthetic Consumer' },
}

async function redirectTarget(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as { target: string }).target }
  throw new Error('expected a redirect')
}
function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.headers.mockResolvedValue(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1', 'user-agent': 'UA' }))
})

describe('the fullmakt text', () => {
  it('shows holder, executing workspace, customer (masked), facility, metering point, purpose and 12 month validity', () => {
    expect(fullmaktTermRows(terms)).toEqual([
      { label: 'Fullmaktshavare', value: 'Alpha El AB (org.nr 5599999984)' },
      { label: 'Utförs av', value: 'Alpha Nord, som arbetar för fullmaktshavaren' },
      { label: 'Kund', value: 'Synthetic Consumer (19900101-****)' },
      { label: 'Anläggning', value: 'Approved Street 1, 11122 Stockholm' },
      { label: 'Anläggnings-ID', value: '735999000000000017' },
      { label: 'Mätpunkt', value: '735999000000000017' },
      { label: 'Avtal', value: 'A-1 · Rörligt elavtal' },
      { label: 'Ändamål', value: 'Byte av elleverantör och inhämtning av anläggnings- och mätuppgifter.' },
      { label: 'Giltighet', value: 'Fullmakten gäller i 12 månader från godkännandet, till och med dagen före samma datum.' },
    ])
  })

  it('states the validity staff froze in the link (owner decision 2026-12-19)', () => {
    const choice = { schema: 'gridex_poa_validity_choice_v1', starts: 'fixed_date', start_date: '2027-01-15', ends: 'months', months: 12, end_date: null }
    expect(fullmaktValidityText({ ...terms, validity: choice })).toBe('Fullmakten gäller från och med 2027-01-15 till och med 2028-01-14. '
      + 'Signerar du senare än startdagen gäller den från den dag du signerar.')
    expect(fullmaktValidityText({ ...terms, validity: { ...choice, starts: 'on_signing', start_date: null, ends: 'end_date', months: null,
      end_date: '2027-06-30' } })).toBe('Fullmakten gäller från den dag du signerar till och med 2027-06-30.')
    expect(fullmaktValidityText({ ...terms, validity: { ...choice, start_date: null } })).toBe('Giltighetstiden kunde inte läsas. Kontakta din elhandlare.')
    expect(fullmaktSubmitErrorText('validity_elapsed')).toMatch(/sista giltighetsdag har redan passerat/)
  })

  it('states who signs for a company, a sole trader and a consumer', () => {
    expect(fullmaktSignerStatement({ ...terms, customer: { name: 'B AB', identity: '5566778899' }, signer: { kind: 'authorized_representative',
      name: 'Rita R', role_label: 'Firmatecknare', identity_masked: '19850505-****', signs_for: 'B AB', signs_for_organization_number: '5566778899' } }))
      .toBe('Du godkänner fullmakten som firmatecknare för B AB (org.nr 5566778899). Undertecknare: Rita R, personnummer 19850505-****. '
        + 'Genom att godkänna intygar du att du har rätt att företräda bolaget.')
    expect(fullmaktSignerStatement({ ...terms, sole_trader: true })).toMatch(/innehavare av den enskilda firman/)
    expect(fullmaktSignerStatement(terms)).toBe('Du godkänner fullmakten för egen räkning. Undertecknare: Synthetic Consumer.')
  })

  it('explains each refusal and submit problem', () => {
    expect(fullmaktRefusalText('expired').title).toBe('Länken har gått ut')
    expect(fullmaktRefusalText('superseded').title).toBe('Länken har ersatts')
    expect(fullmaktRefusalText('revoked').title).toBe('Länken har återkallats')
    expect(fullmaktRefusalText('anything').title).toBe('Länken kan inte användas')
    expect(fullmaktSubmitErrorText('consent_required')).toMatch(/Markera rutan/)
    expect(fullmaktSubmitErrorText(undefined)).toBeNull()
  })
})

describe('accepting from the page', () => {
  it('submits the shown terms with the signer IP and user agent, then shows the accepted link', async () => {
    mocks.acceptPoaSigningLink.mockResolvedValue({ read: { ok: true }, followUp: null })
    expect(await redirectTarget(acceptFullmaktAction(form({ token, terms_sha256: 't'.repeat(64), consent: 'yes' }))))
      .toBe(`/sign/fullmakt/${token}?accepted=1`)
    expect(mocks.acceptPoaSigningLink).toHaveBeenCalledWith({ token, termsSha256: 't'.repeat(64), ipAddress: '203.0.113.7', userAgent: 'UA' })
  })

  it('requires the consent box and a well-formed token before anything is submitted', async () => {
    expect(await redirectTarget(acceptFullmaktAction(form({ token, terms_sha256: 'x' })))).toBe(`/sign/fullmakt/${token}?error=consent_required`)
    expect(await redirectTarget(acceptFullmaktAction(form({ token: '../admin', consent: 'yes' })))).toBe('/sign/fullmakt/invalid?error=not_found')
    expect(mocks.acceptPoaSigningLink).not.toHaveBeenCalled()
  })

  it('reports a refusal with its code and an unknown outcome as unknown, never as accepted', async () => {
    mocks.acceptPoaSigningLink.mockResolvedValueOnce({ read: { ok: false, code: 'expired' }, followUp: null })
    expect(await redirectTarget(acceptFullmaktAction(form({ token, consent: 'yes' })))).toBe(`/sign/fullmakt/${token}?error=expired`)
    mocks.acceptPoaSigningLink.mockRejectedValueOnce(new Error('network'))
    expect(await redirectTarget(acceptFullmaktAction(form({ token, consent: 'yes' })))).toBe(`/sign/fullmakt/${token}?error=outcome_unknown`)
  })
})
