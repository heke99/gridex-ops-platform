// Rättningsplanen: G2-D-Z18-UTLOSARE (rättningsplanen steg 11)
// När uppdraget avslutas och tillståndet inte delas skapas en uppgift att sända Z18V.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ coordinate: vi.fn(), task: vi.fn(), filters: [] as [string, unknown][] }))
vi.mock('@/lib/supabase/service', () => {
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => { ports.filters.push([column, value]); return chain },
    maybeSingle: async () => ({ data: { customer_id: 'kund-1' }, error: null }),
  }
  return { supabaseService: { from: () => chain, rpc: vi.fn() } }
})
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn(async () => undefined) }))
vi.mock('@/lib/ediel/services/commands', () => ({ coordinateEdielServicePermission: ports.coordinate }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: ports.task }))
vi.mock('@/lib/ediel/flows/prodatServicePermission', () => ({ prepareAndQueueServicePermissionZ13: vi.fn(), prepareAndQueueServicePermissionZ18: vi.fn() }))

import { executeEdielServiceAdministration } from '@/lib/ediel/services/administration'

const company = '00000000-0000-4000-8000-000000000001'
const actor = '00000000-0000-4000-8000-000000000002'
const assignmentId = '00000000-0000-4000-8000-000000000003'

describe('Z18 får en utlösare (G2-D-Z18-UTLOSARE)', () => {
  beforeEach(() => { vi.clearAllMocks(); ports.filters.length = 0 })

  it('market_termination_required skapar en uppgift med hög prioritet för rätt bolag och kund', async () => {
    ports.coordinate.mockResolvedValue({ status: 'market_termination_required', permissionId: 'perm-1' })
    await expect(executeEdielServiceAdministration({ companyId: company, actorUserId: actor, command: { action: 'end_assignment', assignmentId, expectedVersion: 1 } }))
      .resolves.toMatchObject({ status: 'market_termination_required' })
    // Uppgiftens uppslag är först; M-06-ombearbetningen läser sedan samma uppdrag, också i bolaget.
    expect(ports.filters.slice(0, 2)).toEqual([['company_id', company], ['id', assignmentId]])
    expect(ports.filters.filter(([column]) => column === 'company_id').every(([, value]) => value === company)).toBe(true)
    expect(ports.task).toHaveBeenCalledTimes(1)
    expect(ports.task.mock.calls[0][0]).toMatchObject({ companyId: company, customerId: 'kund-1', taskType: 'send_z18_market_termination', priority: 'high', requirePersisted: true })
    expect(ports.task.mock.calls[0][0].description).toContain('perm-1')
  })

  it('ett avslutat uppdrag med delat tillstånd skapar ingen uppgift', async () => {
    ports.coordinate.mockResolvedValue({ status: 'assignment_ended', permissionId: 'perm-1' })
    await executeEdielServiceAdministration({ companyId: company, actorUserId: actor, command: { action: 'end_assignment', assignmentId, expectedVersion: 1 } })
    expect(ports.task).not.toHaveBeenCalled()
  })
})
