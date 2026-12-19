// 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
// the signing page shows only the masked personal number, with "Stämmer inte".
// The button's server path takes nothing but the token: the company and
// contract are resolved in the database, so it cannot reach another company's
// contract (the SQL side is proven in contract-signature-evidence-sql.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, createHmac } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  selects: [] as Array<{ companyId: string; table: string; columns: string; filters: Array<[string, unknown]> }>,
  customerRow: null as Record<string, unknown> | null,
  headers: new Headers(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: h.rpc, from: () => { throw new Error('unexpected unscoped table access') } },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string, columns: string) => {
    const entry = { companyId, table, columns, filters: [] as Array<[string, unknown]> }
    h.selects.push(entry)
    const query = {
      eq: (column: string, value: unknown) => { entry.filters.push([column, value]); return query },
      maybeSingle: async () => ({ data: h.customerRow, error: null }),
    }
    return query
  },
  tenantUpdate: () => { throw new Error('unexpected update') },
  tenantInsert: () => { throw new Error('unexpected insert') },
}))
vi.mock('next/headers', () => ({ headers: async () => h.headers }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  unstable_rethrow: (error: unknown) => { if ((error as Error)?.message === 'NEXT_REDIRECT') throw error },
}))

import {
  disputeSigningIdentity,
  loadSigningIdentityView,
  signingIdentityDisputeFailureCode,
  signingIdentityView,
} from '@/lib/customer-contracts/signingIdentity'
import { disputeSigningIdentityAction } from '@/app/sign/contract/[token]/identityDisputeAction'
import SigningIdentityCheck, { showsSigningIdentityStop, signingIdentityNotice, SigningIdentityStopped } from '@/app/sign/contract/[token]/SigningIdentityCheck'

const SECRET = 'synthetic-signature-evidence-secret-0123456789abcdef'
const token = 'c'.repeat(64)
const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
const okReceipt = { replayed: false, task_id: 'task-a', company_id: 'company-a', contract_id: 'contract-a', signature_request_id: 'request-a',
  contract_status: 'signature_failed' }

beforeEach(() => {
  h.rpc.mockReset().mockResolvedValue({ data: okReceipt, error: null })
  h.selects = []
  h.customerRow = null
  h.headers = new Headers({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1', 'user-agent': 'Vitest UA' })
  vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
  vi.stubEnv('VERCEL_ENV', 'production')
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('the masked personal number view-model', () => {
  it('masks the identity the contract will freeze and offers "Stämmer inte" only before signing', () => {
    expect(signingIdentityView({ customer_type: 'private', personal_number: '199001011234', identity_number: null }, false))
      .toEqual({ maskedPersonalNumber: '19900101-****', canDispute: true })
    expect(signingIdentityView({ customer_type: 'private', personal_number: ' ', identity_number: '900101-1234' }, false))
      .toEqual({ maskedPersonalNumber: '900101-****', canDispute: true })
    expect(signingIdentityView({ customer_type: 'private', personal_number: '199001011234', identity_number: null }, true))
      .toEqual({ maskedPersonalNumber: '19900101-****', canDispute: false })
    expect(signingIdentityView({ customer_type: 'business', personal_number: null, identity_number: '5560000001' }, false))
      .toEqual({ maskedPersonalNumber: null, canDispute: false })
    expect(signingIdentityView(null, false)).toEqual({ maskedPersonalNumber: null, canDispute: false })
  })

  it('reads the receipt\'s customer in the receipt\'s company only, and never returns the full number', async () => {
    h.customerRow = { customer_type: 'private', personal_number: '19850202-3456', identity_number: null }
    const view = await loadSigningIdentityView({ company_id: 'company-b', customer_id: 'customer-b', signed_at: null })
    expect(view).toEqual({ maskedPersonalNumber: '19850202-****', canDispute: true })
    expect(JSON.stringify(view)).not.toContain('3456')
    expect(h.selects).toEqual([{ companyId: 'company-b', table: 'customers', columns: 'customer_type,personal_number,identity_number',
      filters: [['company_id', 'company-b'], ['id', 'customer-b']] }])
  })
})

describe('"Stämmer inte" service', () => {
  it('a replay (and a receipt from before 20261219500000) is accepted; the failed status is passed on when present', async () => {
    h.rpc.mockResolvedValueOnce({ data: { ...okReceipt, replayed: true }, error: null })
    expect(await disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' }))
      .toMatchObject({ replayed: true, taskId: 'task-a', contractStatus: 'signature_failed' })
    const legacy: Record<string, unknown> = { ...okReceipt }
    delete legacy.contract_status
    h.rpc.mockResolvedValueOnce({ data: legacy, error: null })
    expect(await disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' })).toMatchObject({ contractStatus: null })
  })

  it('sends only the token hash, the reason, the comment and the evidence HMAC; company and contract come from the database', async () => {
    const result = await disputeSigningIdentity({ token, reasonCode: 'other', comment: '  Fel person  ', ipAddress: '198.51.100.4', userAgent: 'u'.repeat(1200) })
    expect(result).toEqual({ replayed: false, taskId: 'task-a', companyId: 'company-a', contractId: 'contract-a', contractStatus: 'signature_failed' })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    const [name, args] = h.rpc.mock.calls[0]
    expect(name).toBe('gridex_dispute_contract_signature_identity_v1')
    expect(Object.keys(args).sort()).toEqual(['p_comment', 'p_ip_hash', 'p_reason_code', 'p_token_hash', 'p_user_agent'])
    expect(args).toMatchObject({ p_token_hash: tokenHash, p_reason_code: 'other', p_comment: 'Fel person',
      p_ip_hash: createHmac('sha256', SECRET).update('198.51.100.4', 'utf8').digest('hex') })
    expect(String(args.p_user_agent)).toHaveLength(1000)
    expect(JSON.stringify(args)).not.toContain('198.51.100.4')
  })

  it('refuses before the database: unknown reason, "Annat" without comment, too long comment, bad token, missing secret in production', async () => {
    await expect(disputeSigningIdentity({ token, reasonCode: 'company-b' })).rejects.toThrow('signature_identity_dispute_reason_invalid')
    await expect(disputeSigningIdentity({ token, reasonCode: 'other', comment: '  ' })).rejects.toThrow('signature_identity_dispute_comment_required')
    await expect(disputeSigningIdentity({ token, reasonCode: 'other', comment: 'x'.repeat(1001) })).rejects.toThrow('signature_identity_dispute_comment_too_long')
    await expect(disputeSigningIdentity({ token: 'not-a-token', reasonCode: 'personal_number_wrong' })).rejects.toThrow('online_signature_token_invalid')
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', '')
    await expect(disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' })).rejects.toThrow('signature_evidence_secret_missing')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('a database refusal (for example a chain into another company) is passed on, and an unexpected receipt is refused', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'signature_exact_locked_chain_invalid' } })
    await expect(disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' })).rejects.toMatchObject({ message: 'signature_exact_locked_chain_invalid' })
    h.rpc.mockResolvedValueOnce({ data: { replayed: false }, error: null })
    await expect(disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' })).rejects.toThrow('signature_identity_dispute_receipt_invalid')
    h.rpc.mockResolvedValueOnce({ data: { ...okReceipt, contract_status: 7 }, error: null })
    await expect(disputeSigningIdentity({ token, reasonCode: 'personal_number_wrong' })).rejects.toThrow('signature_identity_dispute_receipt_invalid')
    expect(signingIdentityDisputeFailureCode({ message: 'signature_exact_locked_chain_invalid' })).toBe('signature_identity_dispute_failed')
    expect(signingIdentityDisputeFailureCode(new Error('signature_link_already_used'))).toBe('signature_link_already_used')
  })
})

describe('"Stämmer inte" server action', () => {
  const form = (reason: string, comment?: string) => {
    const data = new FormData()
    data.set('token', token.toUpperCase())
    data.set('identity_dispute_reason', reason)
    if (comment !== undefined) data.set('identity_dispute_comment', comment)
    return data
  }
  const run = (data: FormData) => disputeSigningIdentityAction(data).then(() => null, (error: { url?: string }) => error.url ?? null)

  it('uses the first forwarded IP for the HMAC and returns to the signing page with the stop', async () => {
    expect(await run(form('personal_number_wrong'))).toBe(`/sign/contract/${token}?identity=disputed`)
    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_token_hash: tokenHash, p_reason_code: 'personal_number_wrong', p_user_agent: 'Vitest UA',
      p_ip_hash: createHmac('sha256', SECRET).update('198.51.100.4', 'utf8').digest('hex') })
  })

  it('a refusal returns to the open page with a safe notice and logs only a code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await run(form('other', ''))).toBe(`/sign/contract/${token}?identity=comment_required`)
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'signature_exact_locked_chain_invalid' } })
    expect(await run(form('personal_number_wrong'))).toBe(`/sign/contract/${token}?identity=failed`)
    expect(JSON.stringify(log.mock.calls)).not.toContain(token)
    expect(JSON.stringify(log.mock.calls)).toContain('signature_identity_dispute_failed')
  })
})

describe('mountable components', () => {
  it('shows only the masked number and the "Stämmer inte" form before signing', () => {
    const html = renderToStaticMarkup(SigningIdentityCheck({ token, view: { maskedPersonalNumber: '19900101-****', canDispute: true } }))
    expect(html).toContain('19900101-****')
    expect(html).toContain('Stämmer inte')
    expect(html).toContain('name="identity_dispute_reason"')
    expect(html).toContain(`value="${token}"`)
    expect(html).toContain('signeringen misslyckas')
    const signed = renderToStaticMarkup(SigningIdentityCheck({ token, view: { maskedPersonalNumber: '19900101-****', canDispute: false } }))
    expect(signed).not.toContain('Stämmer inte')
    expect(SigningIdentityCheck({ token, view: { maskedPersonalNumber: null, canDispute: false } })).toBeNull()
  })

  it('the stop page is shown only when the receipt read proves a revoked link', () => {
    const revoked = { code: '55000', message: 'signature_link_revoked' }
    expect(showsSigningIdentityStop('disputed', revoked)).toBe(true)
    expect(showsSigningIdentityStop(undefined, revoked)).toBe(false)
    expect(showsSigningIdentityStop('disputed', { code: '55000', message: 'signature_link_expired' })).toBe(false)
    expect(showsSigningIdentityStop('disputed', null)).toBe(false)
    const stopped = renderToStaticMarkup(SigningIdentityStopped())
    expect(stopped).toContain('Signeringen misslyckades')
    expect(stopped).toContain('ny signeringslänk')
    expect(stopped).not.toContain('stoppad')
    expect(signingIdentityNotice('failed')).toBe('failed')
    expect(signingIdentityNotice('disputed')).toBeNull()
  })
})
