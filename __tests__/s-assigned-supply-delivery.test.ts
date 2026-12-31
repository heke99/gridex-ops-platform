// FL-03: kvartalsuppgiften stängs först när mejlet har skickats. PROD-03: information som inte kunde startas försöks igen.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/poaMailFakeDb').createFakeDb>, rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: (...args: unknown[]) => io.rpc(...args) } }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: vi.fn() }))

import { sendAssignedSupplyQuarterlyInformation } from '@/lib/customer-notifications/assignedSupplyInformation'
import { reconcileAssignedSupplyDeliveries, startAssignedSupplyInformationDurably } from '@/lib/customer-notifications/assignedSupplyDelivery'

const C = 'bolag', K = 'kund', T = 'uppgift'
const task = () => io.db.tables.customer_operation_tasks.find((row) => row.id === T)!
const send = () => sendAssignedSupplyQuarterlyInformation({ companyId: C, taskId: T, customerId: K, sentAt: '2027-01-10T09:00:00Z', stillAssigned: true, actorUserId: 'u' })
const mail = (status: string, event = `assigned_supply_quarterly:${T}`) => io.db.tables.communication_logs.push({ id: `m${io.db.tables.communication_logs.length}`, company_id: C, status,
  sent_at: '2027-01-11T08:00:00Z', created_at: `2027-01-11T0${io.db.tables.communication_logs.length}:00:00Z`, metadata: { source_event_id: event } })

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
  io.db = createFakeDb({ customer_operation_tasks: [{ id: T, company_id: C, customer_id: K, task_type: 'assigned_supply_quarterly_info', status: 'open', metadata: { sequence: 1 }, updated_at: '2027-01-01T00:00:00Z' }],
    customer_operation_jobs: [], communication_logs: [] })
  io.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === 'gridex_complete_assigned_supply_info_v1') Object.assign(task(), { status: 'completed', resolved_at: new Date().toISOString() })
    return { data: name === 'gridex_schedule_assigned_supply_info_v1' ? 'created' : { task_id: T, taskId: T, next_task_id: null, on_time: true }, error: null }
  })
})
const completions = () => io.rpc.mock.calls.filter(([name]) => name === 'gridex_complete_assigned_supply_info_v1')

describe('FL-03', () => {
  it('uppgiften är öppen tills mejlet är skickat och stängs då med utskickets tid', async () => {
    await send()
    expect(task()).toMatchObject({ status: 'in_progress', metadata: { sequence: 1, delivery: { state: 'queued', attempt: 1, stillAssigned: true, actorUserId: 'u' } } })
    expect(completions()).toEqual([])
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'waiting' }])
    mail('queued')
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'waiting' }])
    expect(completions()).toEqual([])
    io.db.tables.communication_logs[0].status = 'sent'
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'completed' }])
    expect(completions()).toHaveLength(1)
    expect(JSON.stringify(completions()[0][1])).toContain('2027-01-11T08:00:00')
  })
  it.each(['failed', 'bounced'])('mejl med läget %s öppnar uppgiften igen, och nästa försök får en egen nyckel', async (status) => {
    await send(); mail(status)
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'reopened' }])
    expect(task()).toMatchObject({ status: 'open', metadata: { delivery: { state: 'failed' } } })
    await send()
    expect(io.db.tables.customer_operation_jobs.map((job) => job.idempotency_key)).toEqual([
      `lifecycle_notification:assigned_supply_quarterly:${T}:supply.assigned_quarterly_information`,
      `lifecycle_notification:assigned_supply_quarterly:${T}:2:supply.assigned_quarterly_information`])
    // Det gamla mejlet avgör inte det nya försöket.
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'waiting' }])
  })
  it('jobb som stoppats utan mejl öppnar uppgiften igen', async () => {
    await send(); io.db.tables.customer_operation_jobs[0].status = 'needs_review'
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'reopened' }])
    expect(JSON.stringify(task().metadata)).toContain('Kontrollera kundens e-postadress')
  })
  it('retur efter att uppgiften stängts ger en ny uppgift, en gång', async () => {
    await send(); mail('sent'); await reconcileAssignedSupplyDeliveries()
    expect((await reconcileAssignedSupplyDeliveries()).results).toEqual([{ taskId: T, state: 'delivered' }])
    io.db.tables.communication_logs[0].status = 'bounced'
    await reconcileAssignedSupplyDeliveries(); await reconcileAssignedSupplyDeliveries()
    expect(io.db.tables.customer_operation_tasks.filter((row) => row.task_type === 'assigned_supply_info_bounced')).toMatchObject([{ company_id: C, customer_id: K, status: 'open' }])
  })
})

describe('PROD-03', () => {
  const start = { companyId: C, customerId: K, sourceMessageId: 'brev', assignedAt: '2027-01-15T10:00:00+01:00' }
  const failed = () => io.db.tables.customer_operation_tasks.filter((row) => row.task_type === 'assigned_supply_info_not_started')
  it('ett fel sparas som en uppgift och görs klart av nästa körning', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'tillfälligt fel' } })
    await startAssignedSupplyInformationDurably(start)
    await startAssignedSupplyInformationDurably(start)
    expect(failed()).toMatchObject([{ company_id: C, customer_id: K, status: 'open', priority: 'urgent' }])
    await reconcileAssignedSupplyDeliveries()
    expect(failed()[0].status).toBe('open')
    io.rpc.mockResolvedValue({ data: 'created', error: null })
    await reconcileAssignedSupplyDeliveries()
    expect(failed()[0].status).toBe('done')
    expect(io.db.tables.customer_operation_jobs).toHaveLength(1)
  })
  it('utan fel skapas ingen uppgift', async () => {
    await startAssignedSupplyInformationDurably(start)
    expect(failed()).toEqual([])
  })
})
