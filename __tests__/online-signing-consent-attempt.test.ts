// AVT-032/033: the dynamic-price consent is bound to the exact signing attempt
// (signature request) and its company/customer/contract, and stored before
// the signature. 6B: production requires its own SIGNATURE_EVIDENCE_SECRET.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ consent: vi.fn(), earlyStart: vi.fn(), rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({ ensureDynamicPriceConsentForSigning: h.consent }))
vi.mock('@/lib/customer-legal/portalWithdrawal', async (original) => ({
  ...(await original<typeof import('@/lib/customer-legal/portalWithdrawal')>()),
  recordSigningEarlyStartChoice: h.earlyStart,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ name, args })
      if (name === 'gridex_get_customer_contract_signature_receipt_v1') {
        // The token of company B's attempt: never company A's contract.
        return { data: {
          request_id: 'request-b-2', company_id: 'company-b', customer_id: 'customer-b', contract_id: 'contract-b',
          contract_name: 'Timpris', contract_type: 'variable_hourly', status: 'pending_signature', signed_at: null,
          expires_at: '2027-01-01T00:00:00Z', channel: 'internal', customer_name: 'Bo', company_name: 'B AB',
          offer_reference: 'offer-b', pricing_snapshot: {}, pricing_snapshot_sha256: 'a'.repeat(64), legal_versions: [],
          legal_bundle_version_id: 'bundle-b', contract_publication_version_id: 'publication-b', price_plan_version_id: 'plan-b',
        }, error: null }
      }
      // A request without a frozen contract document (20261219770000): the existing flow.
      if (name === 'gridex_signature_request_contract_document_v1') return { data: null, error: null }
      if (name === 'gridex_finalize_customer_contract_signature_v2') return { data: null, error: { message: 'synthetic_stop' } }
      throw new Error(`unexpected rpc ${name}`)
    },
    from: () => { throw new Error('unexpected table read') },
  },
}))

import { finalizeOnlineContractSignature, signatureEvidenceSecret } from '@/lib/customer-contracts/onlineSigning'

beforeEach(() => { h.consent.mockReset(); h.earlyStart.mockReset(); h.rpcCalls = [] })

describe('AVT-032/033: consent bound to the attempt', () => {
  it('passes the attempt, company, customer and contract of the token to the consent before signing', async () => {
    h.consent.mockResolvedValue('recorded')
    h.earlyStart.mockResolvedValue(null)
    await expect(finalizeOnlineContractSignature({
      token: 'b'.repeat(64), dynamicPriceConsentAccepted: true, dynamicPriceRiskVersion: 'risk-v',
    })).rejects.toMatchObject({ message: 'synthetic_stop' })
    expect(h.consent).toHaveBeenCalledTimes(1)
    expect(h.consent.mock.calls[0][0]).toMatchObject({
      companyId: 'company-b', customerId: 'customer-b', contractId: 'contract-b', contractType: 'variable_hourly',
      accepted: true, riskInformationVersion: 'risk-v', signatureRequestId: 'request-b-2',
    })
    // The consent is stored before the signing function runs.
    expect(h.rpcCalls.map((call) => call.name)).toEqual([
      'gridex_get_customer_contract_signature_receipt_v1', 'gridex_signature_request_contract_document_v1',
      'gridex_finalize_customer_contract_signature_v2',
    ])
  })

  it('a refused consent stops the signing', async () => {
    h.consent.mockRejectedValue(new Error('dynamic_price_consent_required'))
    await expect(finalizeOnlineContractSignature({ token: 'b'.repeat(64) })).rejects.toThrow('dynamic_price_consent_required')
    expect(h.rpcCalls.map((call) => call.name)).not.toContain('gridex_finalize_customer_contract_signature_v2')
  })
})

describe('6B: SIGNATURE_EVIDENCE_SECRET', () => {
  it('uses the configured secret', () => {
    const own = 'own-signature-evidence-secret-0123456789'
    expect(signatureEvidenceSecret({ SIGNATURE_EVIDENCE_SECRET: ` ${own} `, VERCEL_ENV: 'production' })).toBe(own)
    // Production requires at least 32 characters, as lib/security/signatureEvidence.ts.
    expect(() => signatureEvidenceSecret({ SIGNATURE_EVIDENCE_SECRET: 'own-secret', VERCEL_ENV: 'production' })).toThrow('signature_evidence_secret_missing')
  })
  it('production refuses to fall back to the service-role key', () => {
    expect(() => signatureEvidenceSecret({ VERCEL_ENV: 'production' })).toThrow('signature_evidence_secret_missing')
  })
})
