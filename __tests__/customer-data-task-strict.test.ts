import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'

const io = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))

const first = 'customer_data_tasks'
const fallback = 'customer_operation_tasks'
const input = {
  companyId: 'company-A', customerId: 'customer-A', customerSiteId: 'site-A', meteringPointId: 'point-A',
  description: 'Mätlucka 2026-11', taskType: 'invoice_review_required', actorUserId: 'agent-A',
  priority: 'high', matchDescription: true, requirePersisted: true,
} as const
const strict = { ...input, onWriteError: 'stop' } as const
const empty = { status: 200, data: [], error: null }
const saved = { status: 201, data: { id: 'one' }, error: null }
const found = { status: 200, data: [saved.data], error: null }
const lost = { status: 0, data: null, error: { code: 'network' } }
const missing = { status: 404, data: null, error: { code: 'PGRST205' } }
const reads: unknown[] = []
const writes: unknown[] = []
const write = vi.fn()
const read = vi.fn()
const returning = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  reads.length = writes.length = 0
  io.from.mockImplementation((table: string) => ({
    select: (columns: string) => {
      const query = Object.assign(Promise.resolve(reads.shift()), {
        eq(key: string, value: string) { read(table, key, value); return this },
        in(key: string, value: string[]) { read(table, key, value); return this },
        limit(n: number) { read(table, 'limit', n); return this },
      })
      read(table, 'select', columns)
      return query
    },
    insert: (row: unknown) => {
      write(table, row)
      const reply = writes.shift()
      if (reply instanceof Error) throw reply
      return Object.assign(Promise.resolve(reply), {
        select: (columns: string) => ({ single: async () => { returning(table, columns); return reply } }),
      })
    },
  }))
})

describe('kundärenden med uttryckligt stopp vid oklart utfall', () => {
  it.each([first, fallback])('återanvänder ett öppet ärende i %s', async table => {
    if (table === fallback) reads.push(empty)
    reads.push(found)
    await createCustomerDataTask(strict)
    expect(write).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledWith(table, 'company_id', input.companyId)
    expect(read).toHaveBeenCalledWith(table, 'customer_id', input.customerId)
    expect(read).toHaveBeenCalledWith(table, 'metering_point_id', input.meteringPointId)
    expect(read).toHaveBeenCalledWith(table, table === first ? 'customer_site_id' : 'site_id', input.customerSiteId)
    expect(read).toHaveBeenCalledWith(table, 'task_type', input.taskType)
    expect(read).toHaveBeenCalledWith(table, 'description', input.description)
  })

  for (const table of [first, fallback]) {
    it.each([lost, missing, { ...empty, data: null }, { ...empty, data: [{}] },
      { ...empty, status: 503 }, { ...empty, error: undefined }])('stoppar utan skrivning vid läsfel i ' + table + ' %#', async response => {
      if (table === fallback) reads.push(empty)
      reads.push(response)
      await expect(createCustomerDataTask(strict)).rejects.toThrow()
      expect(write).not.toHaveBeenCalled()
    })
  }

  it.each([lost, missing, { ...saved, status: 202 }, { ...saved, data: null }, { ...saved, data: { id: '' } },
    { ...saved, error: undefined }, new Error('avbrott')])('gör ingen reservskrivning efter försök %#', async response => {
    reads.push(empty, empty)
    writes.push(response)
    await expect(createCustomerDataTask(strict)).rejects.toThrow()
    expect(write).toHaveBeenCalledExactlyOnceWith(first, expect.objectContaining({ company_id: input.companyId }))
  })

  it('hittar det sparade ärendet efter ett tappat svar', async () => {
    reads.push(empty, empty, found)
    writes.push(lost)
    await expect(createCustomerDataTask(strict)).rejects.toThrow()
    await createCustomerDataTask(strict)
    expect(write).toHaveBeenCalledTimes(1)
    expect(returning).toHaveBeenCalledExactlyOnceWith(first, 'id')
    expect(io.from.mock.calls.map(([table]) => table)).toEqual([first, fallback, first, first])
  })

  it.each([200, 201])('godtar ett entydigt skrivkvitto med status %s', async status => {
    reads.push(empty, empty)
    writes.push({ ...saved, status })
    await createCustomerDataTask(strict)
    expect(returning).toHaveBeenCalledExactlyOnceWith(first, 'id')
    expect(write).toHaveBeenCalledExactlyOnceWith(first, {
      company_id: input.companyId, customer_id: input.customerId, customer_site_id: input.customerSiteId,
      metering_point_id: input.meteringPointId, status: 'open', task_type: input.taskType,
      priority: input.priority, description: input.description, created_by: input.actorUserId, updated_by: input.actorUserId,
    })
  })

  it('behåller tidigare reservväg när inget strikt val gjorts', async () => {
    reads.push(missing, empty)
    writes.push(missing, { error: null })
    await createCustomerDataTask(input)
    expect(write.mock.calls.map(([table]) => table)).toEqual([first, fallback])
    expect(returning).not.toHaveBeenCalled()
  })
})

describe('uppgifter om tillstånd vid avslut', () => {
  it.each(['send_z18_market_termination', 'energy_sharing_end_review', 'cancelled_permission_request'] as const)(
    'skriver %s direkt i driftuppgifterna och använder samma uppgift vid omprov', async taskType => {
      reads.push(empty, empty, empty, found)
      writes.push(saved)
      const task = { ...input, taskType }
      await createCustomerDataTask(task)
      await createCustomerDataTask(task)
      expect(write).toHaveBeenCalledExactlyOnceWith(fallback, expect.objectContaining({
        company_id: input.companyId, customer_id: input.customerId, site_id: input.customerSiteId,
        priority: 'high', description: input.description, task_type: taskType, status: 'open',
      }))
      expect(read).toHaveBeenCalledWith(fallback, 'description', input.description)
    })

  it('gör ingen alternativ skrivning efter ett oklart besked om en uppsägning', async () => {
    reads.push(empty, empty, empty, found)
    writes.push(lost)
    const task = { ...strict, taskType: 'send_z18_market_termination' } as const
    await expect(createCustomerDataTask(task)).rejects.toThrow('kunde inte bekräftas')
    await createCustomerDataTask(task)
    expect(write).toHaveBeenCalledExactlyOnceWith(fallback, expect.objectContaining({ company_id: input.companyId }))
  })
})
