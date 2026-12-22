// masterplan: G2-DYNPRIS-SAMTYCKE, AVT-033, AVT-045
// Samlad åtgärdsplan 2026-12-19 §8.1 kö (a) and ägarbeslut 2: the online
// signing binds the dynamic-price consent to this signing attempt, so an open
// consent from another attempt never counts, and stores the separate
// early-start choice for the same attempt before the signature.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  contracts: [] as Row[],
  consents: [] as Row[],
  rpc: vi.fn(),
  recordEvent: vi.fn(),
  closeRecord: vi.fn(),
  earlyStart: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: h.rpc, from: () => { throw new Error('unexpected_table_read') } } }))
// The tenant-scoped reads of the consent flow, over in-memory rows of two companies.
vi.mock('@/lib/customer-legal/db', () => ({
  scopedSelect: (companyId: string, table: string) => {
    const filters: Array<(row: Row) => boolean> = [(row) => row.company_id === companyId]
    const rows = () => (table === 'customer_contracts' ? h.contracts : table === 'customer_legal_records' ? h.consents : []).filter(row => filters.every(f => f(row)))
    const q: Record<string, unknown> = {
      eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return q },
      is: (column: string) => { filters.push(row => row[column] == null); return q },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
    }
    return q
  },
}))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: h.recordEvent, closeCustomerLegalRecord: h.closeRecord }))
vi.mock('@/lib/customer-legal/portalWithdrawal', async (original) => ({
  ...await original<typeof import('@/lib/customer-legal/portalWithdrawal')>(),
  recordSigningEarlyStartChoice: h.earlyStart,
}))

import { finalizeOnlineContractSignature, hashOnlineSignatureToken } from '@/lib/customer-contracts/onlineSigning'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { EARLY_START_TEXT_VERSION } from '@/lib/customer-legal/portalWithdrawal'

const token = 'a'.repeat(64)
const pendingReceipt = {
  request_id: 'request-2', company_id: 'tenant-a', customer_id: 'customer-1', contract_id: 'contract-1', contract_number: 'C-1',
  contract_name: 'Timpris', contract_type: 'hourly_spot', status: 'pending_signature', signed_at: null, used_at: null,
  expires_at: '2026-12-20T09:00:00Z', channel: 'internal', customer_name: 'Anna Andersson', customer_email: 'anna@example.test',
  company_name: 'Elbolaget', offer_reference: 'offer-1', pricing_snapshot: {}, pricing_snapshot_sha256: 'a'.repeat(64), legal_versions: [],
  legal_bundle_version_id: 'bundle-1', contract_publication_version_id: 'pub-1', price_plan_version_id: 'price-1',
}

beforeEach(() => {
  h.contracts.length = 0
  h.consents.length = 0
  h.contracts.push(
    { id: 'contract-1', company_id: 'tenant-a', customer_id: 'customer-1', contract_type: 'hourly_spot', contract_publication_version_id: 'pub-1' },
    { id: 'contract-1', company_id: 'tenant-b', customer_id: 'customer-1', contract_type: 'hourly_spot', contract_publication_version_id: 'pub-1' },
  )
  // An open consent stored in an earlier signing attempt of the same contract.
  h.consents.push({ id: 'consent-1', company_id: 'tenant-a', kind: 'dynamic_price_consent', contract_id: 'contract-1', customer_id: 'customer-1',
    closed_at: null, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', offerVersion: 'pub-1' } })
  h.rpc.mockReset().mockImplementation(async (name: string) => name === 'gridex_get_customer_contract_signature_receipt_v1'
    ? { data: pendingReceipt, error: null }
    // No frozen contract document (20261224770000): the existing flow.
    : name === 'gridex_signature_request_contract_document_v1' ? { data: null, error: null }
    // Stop after the pre-signature evidence; the signing itself is covered elsewhere.
    : { data: null, error: new Error('synthetic_stop_before_signing') })
  h.recordEvent.mockReset().mockImplementation(async (input: { companyId: string; contractId: string; customerId: string; details: Row }) => {
    h.consents.push({ id: `consent-${h.consents.length + 1}`, company_id: input.companyId, kind: 'dynamic_price_consent', contract_id: input.contractId,
      customer_id: input.customerId, closed_at: null, details: input.details })
  })
  h.closeRecord.mockReset().mockImplementation(async (input: { recordId: string }) => {
    const row = h.consents.find(consent => consent.id === input.recordId)
    if (row) row.closed_at = '2026-12-19T10:00:00Z'
  })
  h.earlyStart.mockReset().mockResolvedValue(null)
})

const sign = (input: Partial<Parameters<typeof finalizeOnlineContractSignature>[0]> = {}) => finalizeOnlineContractSignature({
  token, dynamicPriceConsentAccepted: true, dynamicPriceRiskVersion: DYNAMIC_PRICE_RISK_VERSION, ...input,
})

describe('kö (a): the dynamic-price consent is bound to this signing attempt', () => {
  it('a consent from another attempt does not count: a new consent for this attempt is stored and the other is replaced', async () => {
    await expect(sign()).rejects.toThrow('synthetic_stop_before_signing')
    expect(h.recordEvent).toHaveBeenCalledOnce()
    expect(h.recordEvent.mock.calls[0][0]).toMatchObject({ companyId: 'tenant-a', contractId: 'contract-1', details: { attemptId: 'request-2' } })
    const open = h.consents.filter(consent => consent.company_id === 'tenant-a' && consent.closed_at == null)
    expect(open.map(consent => (consent.details as Row).attemptId)).toEqual(['request-2'])
  })

  it('a second submit of the same attempt reuses its own consent', async () => {
    await expect(sign()).rejects.toThrow('synthetic_stop_before_signing')
    await expect(sign()).rejects.toThrow('synthetic_stop_before_signing')
    expect(h.recordEvent).toHaveBeenCalledOnce()
  })
})

describe('ägarbeslut 2: the early-start choice is stored for this attempt before the signature', () => {
  it('a ticked box is passed with the signing token hash and the shown text version', async () => {
    await expect(sign({ earlyStartRequested: true, earlyStartTextVersion: EARLY_START_TEXT_VERSION })).rejects.toThrow('synthetic_stop_before_signing')
    expect(h.earlyStart).toHaveBeenCalledExactlyOnceWith({ tokenHash: hashOnlineSignatureToken(token), requested: true, textVersion: EARLY_START_TEXT_VERSION })
    // The choice is stored before the signing call.
    const signing = h.rpc.mock.calls.findIndex(([name]) => name === 'gridex_finalize_customer_contract_signature_v2')
    expect(h.earlyStart.mock.invocationCallOrder[0]).toBeLessThan(h.rpc.mock.invocationCallOrder[signing])
  })

  it('an unticked or absent box is never a request', async () => {
    await expect(sign({ earlyStartTextVersion: EARLY_START_TEXT_VERSION })).rejects.toThrow('synthetic_stop_before_signing')
    await expect(sign()).rejects.toThrow('synthetic_stop_before_signing')
    expect(h.earlyStart.mock.calls.map(([call]) => call.requested)).toEqual([false, false])
    expect(h.earlyStart.mock.calls[1][0].textVersion).toBeNull()
  })
})
