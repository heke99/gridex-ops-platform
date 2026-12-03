// ops-finding: OPS-1711-45
// The sweep result reports work held for review and the oldest due date from the native sweep.
// Native selection proof (round-robin per company, review holds keyed to the request fingerprint):
// supabase/migrations/20261201220100_supplier_switch_activation_sweep_holds.sql, run in an isolated
// container with 50 blocked company-A rows and one later company-B row (B activated in the first run).
import { describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({ resolveAutomationActorId: (actorUserId: string) => actorUserId }))
vi.mock('@/lib/operations/db', () => ({ syncCustomerOperationsForCustomer: async () => undefined }))

import { processReadySupplierSwitchActivations } from '@/lib/operations/supplierSwitchActivationSweep'

describe('OPS-1711-45 sweep result', () => {
  it('surfaces held work and the oldest due date', async () => {
    io.rpc.mockResolvedValueOnce({ data: { marketDate: '2026-12-01', scanned: 1, blocked: 1, held: 49, oldestDueDate: '2026-01-02' }, error: null })
    await expect(processReadySupplierSwitchActivations({ actorUserId: 'actor', limit: 50 }))
      .resolves.toMatchObject({ held: 49, oldestDueDate: '2026-01-02', blocked: 1 })
  })

  it('reads an older native result without the new fields as nothing held', async () => {
    io.rpc.mockResolvedValueOnce({ data: { marketDate: '2026-12-01', scanned: 0 }, error: null })
    await expect(processReadySupplierSwitchActivations({ actorUserId: 'actor', limit: 50 }))
      .resolves.toMatchObject({ held: 0, oldestDueDate: null })
  })
})
