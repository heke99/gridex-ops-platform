// En rättelse som redan är uttagen fäller bara den egna raden, med en text som säger vad handläggaren ska göra.
import { expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc, from: vi.fn() } }))
import { lockPricingPreview } from '@/lib/pricing/engine'
import { ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE, PricingLockRefusedError } from '@/lib/pricing/lockRefusal'

it('nekad rättelse blir ett radfel, ett okänt databasfel gör det inte', async () => {
  const lock = () => lockPricingPreview({ companyId: 'a', pricingRunId: 'p' })
  rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'estimate_correction_already_applied' } })
  await expect(lock()).rejects.toThrow(new PricingLockRefusedError(ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE))
  await expect(lock()).rejects.toBeInstanceOf(PricingLockRefusedError)
  expect(ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE).toMatch(/Räkna om priset/)
  rpc.mockResolvedValue({ data: null, error: { code: '08006', message: 'connection failure' } })
  await expect(lock()).rejects.not.toBeInstanceOf(PricingLockRefusedError)
})
