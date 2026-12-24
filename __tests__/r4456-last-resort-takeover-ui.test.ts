// r4456: NY.51, NY.52, J05, J06
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { openLastResortCaseAction, recordLastResortStepAction } from '@/app/admin/ediel/last-resort/actions'
import CasePage from '@/app/admin/ediel/last-resort/[caseId]/page'
import { readFeedback } from '@/app/admin/ediel/last-resort/feedback'

const mocks = vi.hoisted(() => ({ open:vi.fn(), step:vi.fn(), read:vi.fn(), access:vi.fn(), operational:vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default:() => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess:mocks.access, requireAdminPageAccess:mocks.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId:mocks.operational }))
vi.mock('next/navigation', () => ({ redirect:(url: string) => { throw Error(url) } }))
vi.mock('next/cache', () => ({ revalidatePath:vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{} }))
vi.mock('@/lib/ediel/lastResort/caseService', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/lastResort/caseService')>(),
  openLastResortCase:mocks.open, recordStep:mocks.step, readLastResortCase:mocks.read,
}))

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const actor = {companyId:id(1),actorUserId:id(9)}
const on = '2027-07-02'
const form = (fields: Record<string,string>) => {
  const data = new FormData()
  for (const [k,v] of Object.entries(fields)) data.set(k,v)
  return data
}
const notice = {event:'takeover_26',basis_source:'ediel',basis_reference:id(4),day:on,
  point_reference:'Provpunkt',notifying_grid_owner_id:id(5),responsible_user_id:id(9),due_on:on}
const confirmation = {case_id:id(6),revision:'1',step:'takeover',on,reference:'Kvitto A'}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue({ companyId:id(1),userId:id(9),isPlatformAdmin:true })
  mocks.operational.mockResolvedValue(id(1))
  mocks.open.mockResolvedValue({caseId:id(6),status:'created'})
})

it('lämnar handläggarens datumbeslut med rätt meddelande och bolag', async () => {
  for (const n of [1,2,3]) {
    mocks.access.mockResolvedValue({companyId:id(n),userId:id(9)})
    mocks.operational.mockResolvedValue(id(n))
    await expect(openLastResortCaseAction(form({...notice,date_decision:' Kontrollerat med nätföretaget ',company_id:id(8)}))).rejects.toThrow('?ok=created')
    expect(mocks.open).toHaveBeenLastCalledWith({...actor,companyId:id(n)},expect.objectContaining({
      kind:'takeover',sourceMessageId:id(4),dateDecision:'Kontrollerat med nätföretaget',day:on,
    }))
  }
})

it('tar emot skriftlig anmälan men nekar muntlig anmälan', async () => {
  await expect(openLastResortCaseAction(form({...notice,basis_source:'letter',basis_reference:'Brev A'}))).rejects.toThrow('?ok=created')
  await expect(openLastResortCaseAction(form({...notice,basis_source:'phone'}))).rejects.toThrow('?error=last_resort_notice_source')
  expect(mocks.open).toHaveBeenCalledTimes(1)
})

it('kräver och sparar separat referens till informationen till balansansvarig', async () => {
  await expect(recordLastResortStepAction(form(confirmation))).rejects.toThrow('?error=last_resort_brp_reference')
  expect(mocks.step).not.toHaveBeenCalled()
  await expect(recordLastResortStepAction(form({...confirmation,brp_reference:' BRP A '}))).rejects.toThrow('?ok=step')
  expect(mocks.step).toHaveBeenCalledWith(actor,id(6),1,{step:'takeover',on,reference:'Kvitto A',brpReference:'BRP A'})
})

it('visar valt datum, motivering, BRP-bevis och kundinformation på ärendet', async () => {
  mocks.read.mockResolvedValue({
    case:{status:'closed',title:'Prov',state:{
      kind:'takeover',section:26,day:on,environment:'test',direction:'withdrawal',basis:{source:'ediel',reference:id(4)},
      dateDecision:'Bekräftat med nätföretaget',noticeStartDay:'2027-07-03',
      steps:{takeover:{confirmedOn:on,reference:'Kvitto A',brpReference:'BRP A'},
        information:{informedOn:on,channel:'Brev',reference:'Kundinformation A'}},
      review:{effect:'takeover',reasons:[],decision:{},edition:{}},
    }},
    point:{reference:'Provpunkt'},responsibles:[],gridOwners:[],links:[],publications:[],tasks:[],events:[],
  })
  const html = renderToStaticMarkup(await CasePage({params:Promise.resolve({caseId:id(6)}),searchParams:Promise.resolve({})}))
  for (const value of ['Bekräftat med nätföretaget','2027-07-03','BRP A','Kundinformation A']) expect(html).toContain(value)
})

it('förklarar att rollens giltighet prövas på anmälningsdagen', () => {
  expect(readFeedback({error:'last_resort_role_inactive'})?.text).toContain('anmälningsdagen')
})

it.each(['withdrawal','injection'])('visar rätt informationskrav för %s', async direction => {
  mocks.read.mockResolvedValue({
    case:{status:'open',title:'Prov',state:{
      kind:'takeover',section:27,day:on,environment:'test',direction,basis:{source:'letter',reference:'A'},
      revision:1,steps:{},review:{effect:'takeover',reasons:[],decision:{},edition:{}},
    }},
    point:{reference:'Provpunkt'},responsibles:[],gridOwners:[],links:[],publications:[],tasks:[],events:[],offers:[],contracts:[],
  })
  const html = renderToStaticMarkup(await CasePage({params:Promise.resolve({caseId:id(6)}),searchParams:Promise.resolve({})}))
  expect(html).toContain('name="brp_reference"')
  expect(html).toContain('name="channel"')
  expect(html.includes('name="contract_by"')).toBe(direction === 'withdrawal')
  expect(html).toContain(direction === 'withdrawal' ? 'valfri leverantör' : 'Informera elproducenten')
})
