import { expect, it, vi } from 'vitest'
import { createFakeSupabase } from './helpers/supabaseMock'
import { runNightlyReadinessTasks } from '@/lib/operations/readinessTaskSweep'

const io = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const night = new Date('2027-01-03T02:01:00Z')
const run = (now = night) => runNightlyReadinessTasks({ actorUserId:id(100), now })

function setup(failure?: string) {
  const scope = {company_id:id(1),customer_id:id(2),site_id:id(3)}
  const task = (n: number, type: string, code = type) => ({
    ...scope, id:id(n), task_type:type, status:'in_progress', metering_point_id:null as string|null,
    updated_at:night.toISOString(), metadata:{readinessCode:code}, 'metadata->>readinessCode':code,
  })
  const tasks = [task(10,'grid_owner_missing'), task(11,'power_of_attorney_missing'),
    task(12,'grid_owner_missing','manual'), task(13,'invoice_review_required'),
    task(14,'meter_point_id_missing'), task(15,'metering_point_missing'),
    {...task(16,'grid_owner_missing'),company_id:id(9)},
    {...task(17,'grid_owner_missing'),customer_id:id(5)},
    {...task(18,'grid_owner_missing'),metering_point_id:id(7)}]
  const points = [{ ...scope,id:id(4), status:'active',grid_owner_id:id(6),meter_point_id:null }]
  const powers = [{ ...scope,id:id(5), scope:'supplier_switch', signed_scope_snapshot:[],
    status:'pending_verification',created_at:'2026-01-01' }]
  const requests = [{ ...scope,id:id(32),status:'queued',request_type:'switch',metering_point_id:id(4),
    contract_id:id(33),power_of_attorney_id:id(34) }]
  const tables = {
    supplier_switch_requests:requests,
    companies:[{id:id(1),is_active:true,is_paused:false,status:"active",lifecycle_status:'active',suspended_at:null},
      {id:id(9),is_active:false,is_paused:false,status:"active",lifecycle_status:'suspended',suspended_at:null}],
    customer_operation_tasks:tasks,
    customer_sites:[{company_id:id(1),customer_id:id(2),id:id(3)}],
    metering_points:points, powers_of_attorney:powers,
  }
  const db = createFakeSupabase({ tables, errorsByTable: failure ? { [failure]:{code:'test'} } : {} })
  io.from.mockImplementation(db.client.from)
  return { tasks,points,powers,requests,companies:tables.companies,calls:db.calls }
}

it('repeats the actual site check and closes only the verified issue on the same customer and point', async () => {
  const {tasks,calls} = setup()
  expect(await run()).toMatchObject({closed:2,failed:0})
  expect(tasks.filter(t => t.status==='done').map(t => t.id)).toEqual([id(10),id(15)])
  expect(await run()).toMatchObject({closed:0})
  for (const call of calls.filter(c => c.operation==='update')) {
    expect(call.filters.map(f => f.column)).toEqual(expect.arrayContaining(
      ['company_id','customer_id','site_id','task_type','status','updated_at','metadata->>readinessCode']))
  }
})
it('keeps dependent tasks open if the candidate is gone and never substitutes another point', async () => {
  const {points} = setup()
  points.length=0
  expect(await run()).toMatchObject({closed:0})
})
it.each(['customer_sites','metering_points'])('holds all affected tasks on %s read failure', async name => {
  const {tasks} = setup(name)
  const result = await run()
  expect(result.failed).toBeGreaterThan(0)
  expect(tasks.every(t => t.status==='in_progress')).toBe(true)
})
it('runs in the first five minutes of the Swedish 03 hour in winter and summer', async () => {
  const {calls} = setup()
  expect(await run(new Date('2027-01-03T02:06:00Z'))).toMatchObject({closed:0})
  expect(calls).toEqual([])
  expect(await run(new Date('2027-07-03T01:01:00Z'))).toMatchObject({closed:2})
})

it.each(['power_of_attorney_missing','power_of_attorney_not_signed'])(
  'never replaces the queued switch mandate or closes a task without a binding for %s', async code => {
    const {powers,requests,tasks} = setup()
    Object.assign(tasks[1],{task_type:code,metering_point_id:id(4),metadata:{readinessCode:code},'metadata->>readinessCode':code})
    Object.assign(powers[0],{status:'signed',signed_at:'2026-03-01',metering_point_id:id(4),contract_id:id(33)})
    await run()
    expect(tasks[1].status).toBe('in_progress')
    requests.length=0
    await run()
    expect(tasks[1].status).toBe('in_progress')
  })

it('leaves paused companies untouched',async()=>{
  const { companies,tasks } = setup()
  companies[0].is_paused=true
  expect(await run()).toMatchObject({checked:0,closed:0})
  expect(tasks.every(t=>t.status==='in_progress')).toBe(true)
})
