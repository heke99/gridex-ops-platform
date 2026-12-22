// Uppgiften om ånger stängs bara av beslutet: aldrig av beredskapskontrollen, och ett försök för hand ger ett begripligt svar.
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { syncOperationTasksFromReadiness, updateOperationTaskStatus } from '@/lib/operations/db.part-2'

let updated: string[], failure: { message: string } | null
const client = () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'staff' } }, error: null }) },
  from: () => {
    let id = '', writes = false
    const query: Record<string, unknown> = {}
    const result = () => {
      if (!writes) return { data: [{ id: 'hold', task_type: 'customer_withdrawal_followup' }, { id: 'old', task_type: 'grid_owner_missing' }], error: null }
      if (!failure) updated.push(id)
      return { data: failure ? null : { id }, error: failure }
    }
    for (const method of ['select', 'in', 'order', 'limit']) query[method] = () => query
    query.update = () => { writes = true; return query }
    query.eq = (column: string, value: string) => { if (column === 'id') id = value; return query }
    query.single = async () => result()
    query.maybeSingle = async () => ({ data: null, error: null })
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
    return query
  },
}) as unknown as SupabaseClient

beforeEach(() => { updated = []; failure = null })

describe('uppgiften Pröva ånger', () => {
  it('beredskapskontrollen stänger inaktuella uppgifter men aldrig ångern', async () => {
    await syncOperationTasksFromReadiness(client(), { customerId: 'c', siteId: 's', issues: [], candidateMeteringPointId: null } as never, 'company-a')
    expect(updated).toEqual(['old'])
  })

  it('Klar utan beslut förklarar var ångern beslutas', async () => {
    failure = { message: 'withdrawal_followup_requires_decision' }
    await expect(updateOperationTaskStatus(client(), { taskId: 'hold', companyId: 'company-a', status: 'done' })).rejects.toThrow(/beslutat om ångern gäller eller inte.*under Ånger/)
  })
})
