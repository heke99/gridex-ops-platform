// r443: B05, G19, R23
//
// Ett ärende om sistahandsleverans och dess uppgifter avslutas bara i ärendet, där steget och
// underlaget registreras. De allmänna genvägarna i driften får inte stänga dem.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ taskType: '', updated: [] as string[], filters: [] as string[], process: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'handläggare', companyId: 'bolag' }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: 'bolag' }) }))
vi.mock('@/lib/tenant/governance', async original => ({ ...await original<object>(), requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { company_id: 'bolag', task_type: io.taskType }, error: null }) }
  return { from: () => query }
} }))
vi.mock('@/lib/operations/db', async original => ({
  ...await original<object>(),
  canWriteOperationTaskCompany: async () => true,
  updateOperationTaskStatus: async (_db: unknown, input: { status: string }) => { io.updated.push(input.status); return { id: 'uppgift', customer_id: null, site_id: null } },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let blocked = false
  const query = {
    insert: async () => ({ error: null }), update: () => query, eq: () => query, not: () => query, select: () => query,
    // Samma innebörd som PostgREST: raden träffas om processen saknas eller är en annan.
    or: (filter: string) => {
      io.filters.push(filter)
      const [missing, other] = filter.split(',')
      expect(missing).toBe('source_business_process.is.null')
      blocked = io.process !== null && io.process === /^source_business_process\.neq\.(\w+)$/.exec(other)?.[1]
      return query
    },
    maybeSingle: async () => ({ data: blocked ? null : { id: table }, error: null }),
  }
  return query
} } }))

import { updateOperationTaskStatusFromAdminAction } from '@/app/admin/operations/actions'
import { resolveBatch2CQueueItem } from '@/lib/operations/batch2cAutomation'

const set = (status: string) => {
  const form = new FormData()
  form.set('task_id', 'uppgift')
  form.set('status', status)
  return updateOperationTaskStatusFromAdminAction(form)
}
beforeEach(() => { io.updated.length = 0; io.filters.length = 0; io.process = null })

it.each(['last_resort_urgent_review', 'last_resort_information', 'last_resort_contract_followup'])('stänger inte uppgiften %s vid sidan av ärendet', async type => {
  io.taskType = type
  for (const status of ['done', 'cancelled']) await expect(set(status)).rejects.toThrow('Registrera resultatet i ärendet.')
  expect(io.updated).toEqual([])
  await set('in_progress')
  io.taskType = 'metering_point_missing'
  await set('done')
  // Uppgiften om en mottagen anmälan har inget ärende ännu och får stängas av den som kontrollerat den.
  io.taskType = 'last_resort_notice'
  await set('cancelled')
  expect(io.updated).toEqual(['in_progress', 'done', 'cancelled'])
})

it('låter driftöversikten lösa vanliga kundärenden men inte ett ärende om sistahandsleverans', async () => {
  const resolve = () => resolveBatch2CQueueItem({ companyId: 'bolag', actorUserId: 'handläggare', queueType: 'customer_case', sourceId: 'ärende' })
  await expect(resolve()).resolves.toBeUndefined()
  io.process = 'last_resort_supply'
  await expect(resolve()).rejects.toThrow('Kundärendet är inte längre tillgängligt för åtgärden.')
  expect(io.filters).toHaveLength(2)
})
