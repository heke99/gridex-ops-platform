// PROD-302: självfakturan lämnas utanför urvalet, så att övriga fakturor kan läggas i filen.
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), holds: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/billing/selfBillingInvoiceHolds', () => ({ listSelfBillingInvoiceHolds: mocks.holds }))
import { previewInvoiceFileSelection } from '@/lib/billing/invoiceFileExport'

const item = (n: number) => ({ itemId: `88000000-0000-4000-8000-00000000000${n}`, reviewHash: 'a'.repeat(64), approvedAt: '2026-12-01T10:00:00.000Z', approvedBy: '88000000-0000-4000-8000-000000000009' })
const scope = { companyId: 'bolag', billingMonth: '2026-11', provider: 'file_export', environment: 'test' } as const

it('tar bort bara självfakturan ur urvalet och stannar om den inte kan läsas', async () => {
  mocks.rpc.mockResolvedValue({ data: [item(1), item(2)], error: null })
  mocks.holds.mockResolvedValue([{ invoiceExportItemId: item(1).itemId }])
  expect(await previewInvoiceFileSelection(scope)).toEqual([item(2)])
  mocks.holds.mockResolvedValue([])
  expect(await previewInvoiceFileSelection(scope)).toHaveLength(2)
  mocks.holds.mockRejectedValue(new Error('nere'))
  await expect(previewInvoiceFileSelection(scope)).rejects.toThrow('nere')
})
