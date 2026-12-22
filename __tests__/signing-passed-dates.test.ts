// Plan 20261219 §4 Signering (3v): eget besked när avtalets valda slutdatum eller startdatum har passerat.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt, loadOnlineSignaturePoaTerms: vi.fn(async () => ({ required: false, available: false, siteAddress: '', facilityId: null })), loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  loadOnlineSignaturePriceConsent: vi.fn(async () => ({ required: false, consent: null })),
  ONLINE_POA_SCOPES: [], ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/customer-contracts/signingIdentity', () => ({ loadSigningIdentityView: vi.fn(async () => ({ maskedPersonalNumber: null, canDispute: false })) }))
vi.mock('@/lib/customer-contracts/signingPageContractDocument', () => ({ loadSigningPageContractDocument: vi.fn(async () => ({ status: 'none' })) }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', null, 'TECKNA') }))
vi.mock('@/lib/customer-contracts/salesChannelStore', () => ({ loadSigningSalesChannel: vi.fn(async () => ({ status: 'none' })) }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: vi.fn() } }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { passedSigningDate } from '@/lib/customer-contracts/signingDates'

const receipt = (extra: Record<string, unknown>) => ({
  request_id: 'r', company_id: 'c', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1', contract_name: 'A', contract_number: '2',
  contract_type: 'fixed', price_area: 'SE3', starts_at: null, ends_at: null, expires_at: '2030-01-01T00:00:00Z', signed_at: null,
  signature_snapshot_sha256: null, legal_versions: [], ...extra })
const render = async (extra: Record<string, unknown>) => {
  io.receipt.mockResolvedValue(receipt(extra))
  return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))
}
beforeEach(() => { vi.stubGlobal('React', React); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00Z') }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('valt datum har passerat', () => {
  it('ett passerat slutdatum stoppar signeringen med datum och vad kunden gör', async () => {
    const html = await render({ starts_at: '2025-12-01', ends_at: '2026-12-21' })
    expect(html).toContain('Avtalets slutdatum har passerat')
    expect(html).toContain('21 december 2026')
    expect(html).toContain('Kontakta Elbolaget')
    expect(html).not.toContain('TECKNA')
  })
  it('sista dagen går det fortfarande att signera', async () => {
    const html = await render({ ends_at: '2026-12-22' })
    expect(html).not.toContain('har passerat')
    expect(html).toContain('TECKNA')
  })
  it('ett passerat startdatum förklaras, men avtalet kan signeras', async () => {
    const html = await render({ starts_at: '2026-12-01' })
    expect(html).toContain('Den planerade leveransstarten den 1 december 2026 har passerat')
    expect(html).toContain('TECKNA')
  })
  it('ett signerat avtal visas utan besked', async () => {
    expect(await render({ ends_at: '2026-12-01', signed_at: '2026-11-01T10:00:00Z' })).not.toContain('har passerat')
  })
  it('dygnet räknas i svensk tid', () => {
    expect(passedSigningDate({ ends_at: '2026-12-21T23:00:00Z' }, '2026-12-22')).toBeNull()
    expect(passedSigningDate({ ends_at: '2026-12-21T22:59:00Z' }, '2026-12-22')).toEqual({ kind: 'end', date: '2026-12-21' })
  })
})

describe('servern signerar inte heller', () => {
  it('ett passerat slutdatum stoppar innan något sparas', async () => {
    const signing = await vi.importActual<typeof import('@/lib/customer-contracts/onlineSigning')>('@/lib/customer-contracts/onlineSigning')
    const row = { ...receipt({ ends_at: '2026-12-21' }), ok: true, customer_id: 'k', contract_id: 'a', status: 'sent', recipient_email: 'a@b.se', recipient_name: 'K',
      offer_reference: 'o', contract_publication_version_id: 'p', legal_bundle_version_id: 'l', price_plan_version_id: 'v', pricing_snapshot: {}, pricing_snapshot_sha256: 'h', channel: 'email' }
    io.rpc.mockResolvedValue({ data: row, error: null })
    await expect(signing.finalizeOnlineContractSignature({ token: 'a'.repeat(64) })).rejects.toThrow('signature_contract_end_date_passed')
    expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_finalize_customer_contract_signature_v2')
  })
})
