import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rows: [] as unknown[], one: {} as Record<string, unknown>, record: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/db', () => ({ scopedSelect: (_company: string, table: string) => {
  const chain = { eq: () => chain, is: () => chain, limit: async () => ({ data: io.rows, error: null }),
    maybeSingle: async () => ({ data: io.one[table] ?? null, error: null }) }
  return chain
} }))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: io.record }))
import { confirmStaffDynamicPriceConsentForImport, DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning } from '@/lib/customer-legal/dynamicPriceConsent'

const basis = { signatureRequestId: 'begäran', pricingSnapshotSha256: 'a'.repeat(64) }
const save = () => ensureDynamicPriceConsentForSigning({ companyId: 'b', customerId: 'k', contractId: 'a', contractType: 'variable_hourly', accepted: true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: '2027-01-02', basis })
const collideWith = (details: unknown) => io.record.mockImplementation(async () => { io.rows = [{ id: 'r', details }]; throw new Error('duplicate key') })
beforeEach(() => { io.rows = []; io.record.mockReset().mockResolvedValue({}) })

it('två klick samtidigt: det andra finner samma samtycke', async () => {
  collideWith({ ...basis, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION })
  expect(await save()).toBe('existing')
})
it('ett annat samtycke eller ett annat fel döljs inte', async () => {
  collideWith({ ...basis, pricingSnapshotSha256: 'b'.repeat(64), riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION })
  await expect(save()).rejects.toThrow('duplicate key')
  io.rows = []; io.record.mockRejectedValue(new Error('avbrott'))
  await expect(save()).rejects.toThrow('avbrott')
})
it('första klicket sparar', async () => { expect(await save()).toBe('recorded') })

it.each([['låsta pris', { price: { snapshot_json: { interval_resolution: 'hourly' } } }],
  ['kommersiella underlag', { commercial_snapshot: { pricing_snapshot: { interval_resolution: 'quarterly' } } }],
  ['prisbild', { price_snapshot: { pricing: { interval_resolution: 'hourly' } } }], ['priser utan uppgift', {}]])('import av ett mixavtal: avtalets %s avgör om personalen måste bekräfta samtycket', async (_, saved: Record<string, unknown>) => {
  const { price, ...fields } = saved
  const contract = { id: 'a', customer_id: 'k', contract_type: 'mixed', price_snapshot: null, contract_price_snapshot_id: 'p', commercial_snapshot: null }
  const confirm = (confirmed: boolean) => confirmStaffDynamicPriceConsentForImport({ companyId: 'b', customerId: 'k', contractId: 'a', confirmed, actorUserId: 'u', today: '2027-01-02' })
  io.one = { customer_contracts: { ...contract, ...fields }, contract_price_snapshots: price }
  await expect(confirm(false)).rejects.toThrow('dynamic_price_consent_required')
  expect(await confirm(true)).toBe('recorded')
  io.one = { customer_contracts: { ...contract, commercial_snapshot: { interval_resolution: 'monthly' } } }
  expect(await confirm(false)).toBe('not_required')
})
