import { expect, it } from 'vitest'
import { buildAperakDraft } from '@/lib/ediel/ack'
import { utiltsErrGatewayFixture } from './helpers/utiltsErrGatewayFixture'
import { utiltsNativeSourceFixture } from './helpers/utiltsNativeSourceFixture'

const company = '00000000-0000-4000-8000-000000000001'

// OPS04 uses eight random hex digits. The old issuer may occur anywhere
// in the IDE suffix and is never part of the address substitution there.
it.each(['91100abc', 'a91100bc', 'ab91100c', 'abc91100'])('keeps OPS-INC-%s through UTILTS reception and APERAK', suffix => {
  const reference = 'OPS-INC-' + suffix
  const base = utiltsErrGatewayFixture({
    company, issuer: '60000', receiver: '40000', transactions: [{ reference, outcome: 'accepted' }],
  })
  const fresh = utiltsNativeSourceFixture(base.raw_payload!
    .replace('23-DDQ-E66-T', '23-DGI-E66-T').replace("NAD+DDQ'", "NAD+DGI'")
    .replace("STS+7++E88::260'", "STS+7++E23::260'")
    .replace('GRIDEX2607E66MSG001', 'D1234567890abcdef'),
  '00000000-0000-4000-8000-000000000002')
  const sourceMessage = { ...base, id: fresh.id, raw_payload: fresh.raw,
    application_reference: '23-DGI-E66-T', interchange_reference: fresh.parsed.interchangeReference }
  expect(base.sender_ediel_id).toBe('60000')
  expect(fresh.raw).toContain('UNB+UNOC:3+60000:ZZ+40000:ZZ+')
  expect(fresh.raw).toContain("NAD+MS+60000:SVK:260'")
  expect(fresh.raw).toContain("NAD+MR+40000:SVK:260'")
  expect(fresh.raw).toContain("IDE+24+" + reference + "'")
  const draft = (relatedTransactionReference: string) => buildAperakDraft({
    sourceMessage, outcome: 'positive', relatedTransactionReference, ackScope: 'transaction',
  })
  expect(draft(reference).rawPayload).toContain("RFF+ACW:" + reference + "'")
  expect(() => draft(reference.replace('91100', '60000'))).toThrow('utilts_aperak_transaction_reference_not_in_source')
})

it('changes only the two party positions even when a new party is a template ID', () => {
  const transactions = ['OPS-TRIAL-91100abc', 'OPS-TRIAL-21660abc']
    .map(reference => ({ reference, outcome: 'accepted' as const }))
  const fixture = utiltsErrGatewayFixture({ company, issuer: '21660', receiver: '91100', transactions })
  const original = utiltsErrGatewayFixture({ company, transactions })
  expect(fixture.raw_payload).toBe(original.raw_payload!
    .replace('UNB+UNOC:3+91100:ZZ+21660:ZZ+', 'UNB+UNOC:3+21660:ZZ+91100:ZZ+')
    .replace("NAD+MS+91100:SVK:260'", "NAD+MS+21660:SVK:260'")
    .replace("NAD+MR+21660:SVK:260'", "NAD+MR+91100:SVK:260'"))
})
