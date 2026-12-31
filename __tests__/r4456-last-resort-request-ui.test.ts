// r4456: NY.50, J07, J08
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { openLastResortCaseAction, reviewLastResortCaseAction } from '@/app/admin/ediel/last-resort/actions'
import CasePage from '@/app/admin/ediel/last-resort/[caseId]/page'
import { readFeedback } from '@/app/admin/ediel/last-resort/feedback'

const mocks = vi.hoisted(() => ({ open:vi.fn(), review:vi.fn(), read:vi.fn(), access:vi.fn(), operational:vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default:() => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess:mocks.access, requireAdminPageAccess:mocks.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId:mocks.operational }))
vi.mock('next/navigation', () => ({ redirect:(url: string) => { throw Error(url) } }))
vi.mock('next/cache', () => ({ revalidatePath:vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{} }))
vi.mock('@/lib/ediel/lastResort/caseService', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/lastResort/caseService')>(),
  openLastResortCase:mocks.open, reviewStoredCase:mocks.review, readLastResortCase:mocks.read,
}))

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const day = '2027-07-02'
const form = (fields: Record<string,string>) => {
  const data = new FormData()
  for (const [k,v] of Object.entries(fields)) data.set(k,v)
  return data
}
const review = {case_id:id(6),revision:'1',responsible_user_id:id(9),due_on:day}
const request = {event:'request',basis_source:'letter',basis_reference:'Brev',day,point_reference:'Provpunkt',
  responsible_user_id:id(9),due_on:day,grid_agreement_reference:' Nätavtal A '}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue({ companyId:id(1),userId:id(9),isPlatformAdmin:true })
  mocks.operational.mockResolvedValue(id(1))
  mocks.open.mockResolvedValue({caseId:id(6),status:'created'})
})

it('sparar betalningsvillkor och nätavtal enligt bolaget i inloggningen', async () => {
  for (const [n,condition] of ['none','security','advance'].entries()) {
    mocks.access.mockResolvedValue({companyId:id(n+1),userId:id(9)})
    mocks.operational.mockResolvedValue(id(n+1))
    await expect(openLastResortCaseAction(form({...request,credit_condition:condition,company_id:id(8)}))).rejects.toThrow('?ok=created')
    expect(mocks.open).toHaveBeenLastCalledWith({companyId:id(n+1),actorUserId:id(9)},expect.objectContaining({
      kind:'request',creditCondition:condition,gridAgreementReference:'Nätavtal A',
    }))
  }
})

it('nekar avslag som kreditvillkor även vid omprövning', async () => {
  await expect(openLastResortCaseAction(form({...request,credit_condition:'deny'}))).rejects.toThrow('last_resort_credit_condition_invalid')
  await expect(reviewLastResortCaseAction(form({...review,credit_condition:'deny'}))).rejects.toThrow('last_resort_credit_condition_invalid')
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.review).not.toHaveBeenCalled()
})

it('kompletterar nätavtal och villkor utan att tömma dem vid en senare omprövning', async () => {
  await expect(reviewLastResortCaseAction(form({...review,grid_agreement_reference:'A',credit_condition:'advance'}))).rejects.toThrow('?ok=reviewed')
  expect(mocks.review.mock.calls[0][3]).toMatchObject({gridAgreementReference:'A',creditCondition:'advance'})
  await expect(reviewLastResortCaseAction(form(review))).rejects.toThrow('?ok=reviewed')
  expect(mocks.review.mock.calls[1][3]).not.toHaveProperty('gridAgreementReference')
  expect(mocks.review.mock.calls[1][3]).not.toHaveProperty('creditCondition')
})

it('visar både det sparade utbudet och alla valbara avtal samt nästa steg', async () => {
  mocks.read.mockResolvedValue({
    case:{status:'open',title:'Prov',state:{
      kind:'request',day,environment:'test',direction:'withdrawal',basis:{source:'letter',reference:'A'},
      revision:1,gridAgreementReference:'Nätavtal A',creditCondition:'security',
      choice:{offerId:id(4),offeredIds:[id(4),id(5)],selectedOn:day,reference:'Kundval'},
      steps:{},review:{effect:'deliver_on_request',reasons:[],decision:{agreementChoice:{status:'matched'}},edition:{}},
    }},
    point:{reference:'Provpunkt'},responsibles:[],gridOwners:[],links:[],publications:[],tasks:[],events:[],contracts:[],
    offers:[{id:id(4),name:'Avtal A',version:1},{id:id(5),name:'Avtal B',version:2}],
  })
  const html = renderToStaticMarkup(await CasePage({params:Promise.resolve({caseId:id(6)}),searchParams:Promise.resolve({})}))
  expect(html).toContain('Nätavtal A')
  expect(html).toContain('Säkerhet')
  expect(html).toContain('Anmäl sedan leveransen som vanligt innan leveransen startar. Inget skickas här.')
  expect(html).not.toContain('Z03L')
  expect(html).toContain('Erbjudna avtal')
  for (const name of ['Avtal A','Avtal B']) expect(html.split(name).length).toBeGreaterThanOrEqual(3)
  expect(html).not.toContain('value="deny"')
})

it('förklarar att kunden måste erbjudas hela utbudet', () => {
  expect(readFeedback({error:'last_resort_offers_invalid'})?.text).toContain('alla')
})
