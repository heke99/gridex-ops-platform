import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rows: [] as unknown[], record: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/db', () => ({ scopedSelect: () => {
  const chain = { eq: () => chain, is: () => chain, limit: async () => ({ data: io.rows, error: null }) }
  return chain
} }))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: io.record }))
import { DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning } from '@/lib/customer-legal/dynamicPriceConsent'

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
