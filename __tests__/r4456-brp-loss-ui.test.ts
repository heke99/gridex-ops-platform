// r4456: B01
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { interruptBrpLossAction, registerBrpLossAction } from '@/app/admin/ediel/brp-bortfall/actions'
import Page from '@/app/admin/ediel/brp-bortfall/page'

const mocks = vi.hoisted(() => ({ rpc:vi.fn(), guard:vi.fn(), read:vi.fn(), filter:vi.fn(), rows:vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess:mocks.guard, requireAdminPageAccess:mocks.read }))
vi.mock('next/cache', () => ({ revalidatePath:vi.fn() }))
vi.mock('next/navigation', () => ({ redirect:(url:string) => { throw Error(url) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{rpc:mocks.rpc} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => {
  const builder = {
    select:() => builder,
    eq:(column:string, value:string) => { mocks.filter(column,value); return builder },
    in:() => builder, order:() => builder, limit:() => builder, returns:mocks.rows,
  }
  return {from:() => builder}
} }))

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const input = (overrides:Record<string,string> = {}) => {
  const data = new FormData()
  for (const [k,v] of Object.entries({
    companyId:id(1),meteringPointId:id(5),lossId:id(6),environment:'test',notifiedAt:'2027-01-11T09:00',
    sourceReference:'Underlag A',noticeText:'Första beskedet',reason:'liquidation',occurredAt:'2027-01-11T08:30',
    evidenceReference:'Hinder A',...overrides,
  })) data.set(k,v)
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.guard.mockImplementation(async (companyId:string) => ({companyId,userId:id(9)}))
})

it.each(['liquidation','payments_suspended','bankruptcy','waiver'])('registrerar %s tillsammans med första underrättelsen i samma anrop', async reason => {
  mocks.rpc.mockResolvedValue({data:{status:'registered',lossId:id(6),obstacleReason:reason,dueAt:null},error:null})
  await expect(registerBrpLossAction(input({reason}))).rejects.toThrow('status=interrupted')
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('ediel_register_brp_loss_v2',expect.objectContaining({
    p_company_id:id(1),p_actor_user_id:id(9),p_reason:reason,p_notified_at:'2027-01-11T08:00:00.000Z',
    p_occurred_at:'2027-01-11T07:30:00.000Z',p_evidence_reference:'Hinder A',p_source_reference:'Underlag A',
  }))
})

it('avbryter rätt befintligt bortfall per bolag när hindret upptäcks senare', async () => {
  for (const n of [1,2,3]) {
    const lossId = id(n+3)
    mocks.rpc.mockResolvedValue({data:{status:'interrupted',lossId,obstacleReason:'liquidation',dueAt:null},error:null})
    await expect(interruptBrpLossAction(input({companyId:id(n),lossId,occurredAt:'2027-01-12T10:00'}))).rejects.toThrow('status=interrupted')
    expect(mocks.guard).toHaveBeenLastCalledWith(id(n),['communication.write'])
    expect(mocks.rpc).toHaveBeenLastCalledWith('ediel_interrupt_brp_loss_v1',{
      p_company_id:id(n),p_actor_user_id:id(9),p_loss_id:lossId,p_reason:'liquidation',
      p_occurred_at:'2027-01-12T09:00:00.000Z',p_evidence_reference:'Hinder A',
    })
  }
})

const invalid: Record<string,string>[] = [
  {reason:'okänd'}, {reason:''}, {occurredAt:''}, {occurredAt:'2027-02-29T10:00'}, {evidenceReference:' '},
]
it.each(invalid)('stoppar ofullständigt hinder %j utan att skapa en vanlig frist', async patch => {
  await expect(registerBrpLossAction(input(patch))).rejects.toThrow('status=invalid-obstacle')
  await expect(interruptBrpLossAction(input(patch))).rejects.toThrow('status=invalid-obstacle')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('skriver inget när en annan användare saknar ändringsrätt', async () => {
  mocks.guard.mockRejectedValueOnce(Error('Nekad'))
  await expect(interruptBrpLossAction(input())).rejects.toThrow('Nekad')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('visar beviset och hindret utan en missvisande återställningsfrist', async () => {
  mocks.read.mockResolvedValue({companyId:id(1),permissions:['communication.read']})
  mocks.rows.mockResolvedValue({data:[{
    id:id(6),environment:'test',status:'interrupted',notified_at:'2027-01-11T08:00:00Z',
    restore_due_at:'2027-01-25T22:59:59Z',source_reference:'A',obstacle_reason:'bankruptcy',
    obstacle_at:'2027-01-12T09:00:00Z',obstacle_reference:'Hinder B',
  }],error:null})
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}))
  expect(mocks.filter).toHaveBeenCalledWith('company_id',id(1))
  expect(html).toContain('Konkurs')
  expect(html).toContain('Hinder B')
  expect(html).not.toContain('2027-01-25')
  expect(html).not.toContain('<form')
})

it('kräver besked om sommar- eller vintertid när klockslaget är tvetydigt', async () => {
  const form = input({occurredAt:'2027-10-31T02:30'})
  await expect(interruptBrpLossAction(form)).rejects.toThrow('status=invalid-obstacle')
  expect(mocks.rpc).not.toHaveBeenCalled()
  mocks.rpc.mockResolvedValue({data:{status:'existing',lossId:id(6),obstacleReason:'liquidation',dueAt:null},error:null})
  form.set('occurredOffset','60')
  await expect(interruptBrpLossAction(form)).rejects.toThrow('status=interrupted')
  expect(mocks.rpc).toHaveBeenCalledWith('ediel_interrupt_brp_loss_v1',expect.objectContaining({p_occurred_at:'2027-10-31T01:30:00.000Z'}))
})

it('visar konflikt när ett annat hinder finns utan att skriva en ny frist', async () => {
  mocks.rpc.mockResolvedValue({data:null,error:{message:'brp_loss_obstacle_conflict'}})
  await expect(registerBrpLossAction(input())).rejects.toThrow('status=obstacle-conflict')
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
})

import { watchBrpLossDeadlines } from '@/lib/ediel/brpLoss'
it('skriver inga personuppgifter eller meddelandetext vid misslyckad bevakning',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
  const rows=[1,2,3].map(n=>({id:id(n+3),company_id:id(n),notified_at:'2027-01-11T08:00:00Z',restored_at:null,restored_event_id:null}))
  const message='UNB+SYNTHETIC 19000101-0000 Provgränd'
  mocks.rpc.mockResolvedValueOnce({data:rows,error:null}).mockResolvedValue({data:null,error:{message}})
  try{
    expect(await watchBrpLossDeadlines({checkedAt:'2027-01-29T08:00:00Z'})).toEqual({restored:0,overdue:0,failed:3})
    expect(mocks.rpc).toHaveBeenCalledTimes(4)
    expect(warn).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/UNB\+|19000101|Provgränd/)
  }finally{warn.mockRestore()}
})
it('lämnar uppgifter från ett oväntat lagringsfel utanför felmeddelandet',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{message:'UNB+SYNTHETIC 19000101-0000 Provgränd'}})
  await expect(interruptBrpLossAction(input())).rejects.toThrow('Bortfallet kunde inte behandlas.')
  await expect(registerBrpLossAction(input())).rejects.toThrow('Bortfallet kunde inte behandlas.')
})
