// finding: K23
// Ägarbeslut: i OPS får bara handläggare (customers.move_out.register) registrera
// en utflytt. masterdata.write ensamt räcker inte.
import { beforeEach, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({ permissions: [] as string[], requirements: [] as unknown[], dbReads: 0 }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: vi.fn(async (requirement: string[] | PermissionRequirement) => {
    io.requirements.push(requirement)
    const normalized = Array.isArray(requirement) ? { allOf: requirement } : requirement
    if (!hasPermissionRequirement(io.permissions, normalized)) throw new Error('Forbidden')
    return { userId: 'actor', companyId: 'company-A', permissions: io.permissions }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => { io.dbReads += 1; throw new Error('stop-after-authorization') },
    rpc: () => { throw new Error('Unexpected lifecycle write') },
  },
}))

import { closeCustomerLifecycleAction } from '@/app/admin/customers/[id]/profile-actions.part-1'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import { getPermissionMeta } from '@/lib/rbac/catalog'

function form(mode: 'move_out' | 'terminate') {
  const data = new FormData()
  data.set('customer_id', 'customer-1')
  data.set('confirm_close', 'AVSLUTA')
  data.set('lifecycle_mode', mode)
  data.set('move_out_date', '2026-12-31')
  return data
}

beforeEach(() => { io.permissions = []; io.requirements.length = 0; io.dbReads = 0 })

it('K23: masterdata.write utan handläggarbehörighet får inte registrera utflytt', async () => {
  io.permissions = ['masterdata.write']
  await expect(closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out')))
    .resolves.toMatchObject({ status: 'error', code: 'forbidden' })
  expect(io.dbReads).toBe(0)
  expect(io.requirements).toEqual([{ allOf: ['masterdata.write', 'customers.move_out.register'] }])
})

it('K23: handläggarbehörighet utan masterdata.write räcker inte heller', async () => {
  io.permissions = ['customers.move_out.register']
  await expect(closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out')))
    .resolves.toMatchObject({ status: 'error', code: 'forbidden' })
  expect(io.dbReads).toBe(0)
})

it('K23: handläggaren passerar behörighetskontrollen och kommandot fortsätter till tenantläsningen', async () => {
  io.permissions = ['masterdata.write', 'customers.move_out.register']
  await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('move_out'))
  expect(io.dbReads).toBe(1)
})

it('negativ kontroll: avslut utan flytt behåller sin befintliga behörighet', async () => {
  io.permissions = ['masterdata.write']
  await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form('terminate'))
  expect(io.requirements).toEqual([['masterdata.write']])
  expect(io.dbReads).toBe(1)
})

it('K23: behörigheten finns i katalogen så att den kan tilldelas handläggare', () => {
  expect(getPermissionMeta('customers.move_out.register')).toMatchObject({
    label: 'Registrera utflytt (handläggare)', area: 'Kunder', risk: 'high',
  })
})
