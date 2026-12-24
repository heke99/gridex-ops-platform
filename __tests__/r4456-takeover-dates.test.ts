// r4456: NY.51, NY.52, J05, J06
import { expect, it, vi, beforeEach, afterEach } from 'vitest'
import { openLastResortCase } from '@/lib/ediel/lastResort/caseService'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{ rpc } }))
const actor = { companyId:'company', actorUserId:'staff' }
const input = {
  kind:'takeover', section:27, pointReference:'point', day:'2027-08-10',
  sourceMessageId:'message', basis:{ source:'ediel', reference:'message' },
  notifyingGridOwnerId:'grid', forecast:null, compensationReference:null,
  responsibleUserId:'responsible', dueOn:'2027-08-15',
} as const
const answer = { enabled:true, documentDay:'2027-08-10', startDay:'2027-08-11' }

beforeEach(() => {
  vi.useFakeTimers({ toFake:['Date'] })
  vi.setSystemTime(new Date('2027-08-12'))
  rpc.mockReset().mockResolvedValueOnce({ data:{
    company:{ id:'company', environment:'production' }, point:{ id:'point', direction:'withdrawal', customerId:'customer', gridAreaCode:'ABC' },
    links:[], publications:[], offers:[],
  } }).mockResolvedValueOnce({ data:answer }).mockResolvedValueOnce({ data:{status:'created'} })
})
afterEach(() => { vi.useRealTimers() })

it('stoppar fel anmälningsdag även med motivering', async () => {
  await expect(openLastResortCase(actor, { ...input, day:'2027-08-11', dateDecision:'Kontrollerat' })).rejects.toThrow('last_resort_notice_day')
})
it('kräver besked för olika dagar', async () => {
  await expect(openLastResortCase(actor, input)).rejects.toThrow('last_resort_date_decision')
})
it('binder prövningen till bolag och mätpunkt och sparar båda dagarna', async () => {
  await openLastResortCase(actor, { ...input, dateDecision:'Kontrollerat med nätföretaget' })
  expect(rpc.mock.calls[1]).toEqual(['gridex_last_resort_takeover_v1', {
    p_company_id:'company', p_actor_user_id:'staff', p_message_id:'message', p_day:input.day,
    p_metering_point_id:'point', p_environment:'production', p_grid_area:'ABC', p_grid_owner_id:'grid',
  }])
  expect(rpc.mock.calls[2][1].p_case.state).toMatchObject({
    day:input.day, noticeStartDay:answer.startDay, dateDecision:'Kontrollerat med nätföretaget',
  })
})
