// 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
// online contract signing sends the raw signer IP next to its HMAC, and in
// production refuses to sign without its own SIGNATURE_EVIDENCE_SECRET (at
// least 32 characters, never the service-role key) before anything is stored.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'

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
        return { data: {
          request_id: 'request-a', company_id: 'company-a', customer_id: 'customer-a', contract_id: 'contract-a',
          contract_name: 'Fast', contract_type: 'fixed', status: 'pending_signature', signed_at: null,
          expires_at: '2027-01-01T00:00:00Z', channel: 'internal', customer_name: 'Anna', company_name: 'A AB',
          offer_reference: 'offer-a', pricing_snapshot: {}, pricing_snapshot_sha256: 'a'.repeat(64), legal_versions: [],
          legal_bundle_version_id: 'bundle-a', contract_publication_version_id: 'publication-a', price_plan_version_id: 'plan-a',
        }, error: null }
      }
      // A request without a frozen contract document (20261231770000): the existing flow.
      if (name === 'gridex_signature_request_contract_document_v1') return { data: null, error: null }
      if (name === 'gridex_finalize_customer_contract_signature_v2') return { data: null, error: { message: 'synthetic_stop' } }
      throw new Error(`unexpected rpc ${name}`)
    },
    from: () => { throw new Error('unexpected table read') },
  },
}))

import {
  assertSignatureEvidenceReady,
  evidenceIpHash,
  finalizeOnlineContractSignature,
  onlineSignatureFailureCode,
  signatureEvidenceSecret,
} from '@/lib/customer-contracts/onlineSigning'

const SECRET = 'synthetic-signature-evidence-secret-0123456789abcdef'
const SERVICE_KEY = 'service-role-key-not-for-evidence-000000000000'
const token = 'a'.repeat(64)

beforeEach(() => {
  h.consent.mockReset().mockResolvedValue('recorded')
  h.earlyStart.mockReset().mockResolvedValue(null)
  h.rpcCalls = []
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY)
})
afterEach(() => { vi.unstubAllEnvs() })

describe('the contract signing sends the raw IP next to its HMAC', () => {
  it('passes the HMAC of the evidence secret and the raw IP; the user agent is capped', async () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
    vi.stubEnv('VERCEL_ENV', 'production')
    await expect(finalizeOnlineContractSignature({ token, ipAddress: '192.0.2.8', userAgent: 'u'.repeat(1200) }))
      .rejects.toMatchObject({ message: 'synthetic_stop' })
    const call = h.rpcCalls.find((entry) => entry.name === 'gridex_finalize_customer_contract_signature_v2')!
    expect(call.args).toMatchObject({
      p_signer_ip: '192.0.2.8',
      p_signed_ip_hash: createHmac('sha256', SECRET).update('192.0.2.8', 'utf8').digest('hex'),
    })
    expect(String(call.args.p_signed_user_agent)).toHaveLength(1000)
  })
})

describe('production refuses signing without its own evidence secret', () => {
  for (const [label, value] of [['missing', ''], ['blank', '   '], ['shorter than 32 characters', 'short-secret']] as const) {
    it(`${label}: nothing is read, consented or signed, even without an IP`, async () => {
      vi.stubEnv('VERCEL_ENV', 'production')
      vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', value)
      for (const ipAddress of ['192.0.2.8', null]) {
        await expect(finalizeOnlineContractSignature({ token, ipAddress, dynamicPriceConsentAccepted: true }))
          .rejects.toThrow('signature_evidence_secret_missing')
      }
      expect(h.rpcCalls).toEqual([])
      expect(h.consent).not.toHaveBeenCalled()
      expect(h.earlyStart).not.toHaveBeenCalled()
      expect(() => evidenceIpHash('192.0.2.8')).toThrow('signature_evidence_secret_missing')
      expect(() => assertSignatureEvidenceReady()).toThrow('signature_evidence_secret_missing')
    })
  }

  it('the secret is never the service-role key, and the failure code is safe to log', () => {
    expect(() => signatureEvidenceSecret({ VERCEL_ENV: 'production', SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY })).toThrow('signature_evidence_secret_missing')
    expect(signatureEvidenceSecret({ VERCEL_ENV: 'production', SIGNATURE_EVIDENCE_SECRET: ` ${SECRET} ` })).toBe(SECRET)
    expect(onlineSignatureFailureCode(new Error('signature_evidence_secret_missing'))).toBe('signature_evidence_secret_missing')
  })

  it('outside production a configured secret is used and the check does not block', () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
    expect(() => assertSignatureEvidenceReady()).not.toThrow()
    expect(evidenceIpHash('192.0.2.8')).toBe(createHmac('sha256', SECRET).update('192.0.2.8', 'utf8').digest('hex'))
  })
})
