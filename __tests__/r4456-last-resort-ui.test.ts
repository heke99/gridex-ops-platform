// r4456: NY.48, NY.49
import { beforeEach, expect, it, vi } from 'vitest'
import { saveLastResortRoleAction } from '@/app/admin/ediel/last-resort/actions'
import { readFeedback } from '@/app/admin/ediel/last-resort/feedback'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), operational: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: mocks.access }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: mocks.operational }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue({ companyId:id(1),userId:id(9) })
  mocks.operational.mockResolvedValue(id(1))
  mocks.rpc.mockResolvedValue({ data:null,error:null })
})

it('stoppar byte av aktivt bolag innan skrivning', async () => {
  mocks.operational.mockResolvedValue(id(2))
  await expect(saveLastResortRoleAction(new FormData())).rejects.toThrow('Välj rätt bolag')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('visar vad som behöver rättas för ett för tidigt rollbeslut', () => {
  expect(readFeedback({ error:'last_resort_role_too_early' })?.text).toContain('1 juli 2027')
})

function form(overrides: Record<string,string> = {}) {
  const values = {
    publication_id:id(5), grid_owner_id:id(6), grid_areas:'AAA, BBB\nAAA', valid_from:'2027-07-01',
    source_reference:'Beslut A', mode:'enabled', channel:'written', company_id:id(7), environment:'production',
    ...overrides,
  }
  const input = new FormData()
  for (const [field,value] of Object.entries(values)) input.set(field,value)
  return input
}

it('hämtar bolag, miljö och beslutsfattare från servern för alla tre bolag', async () => {
  for (const n of [1,2,3]) {
    const company = id(n)
    mocks.access.mockResolvedValue({ companyId:company,userId:id(9) })
    mocks.operational.mockResolvedValue(company)
    mocks.rpc.mockResolvedValueOnce({ data:{company:{id:company,environment:'test'}},error:null })
    await expect(saveLastResortRoleAction(form())).rejects.toThrow('?ok=role_saved')
    expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_last_resort_set_role_v1', {
      p_company_id:company,p_actor_user_id:id(9),p_environment:'test',
      p_role:{publicationId:id(5),gridOwnerId:id(6),gridAreas:['AAA','BBB'],validFrom:'2027-07-01',
        validUntil:null,sourceReference:'Beslut A',mode:'enabled',channel:'written'},
    })
  }
})

const invalid: Record<string,string>[] = [
  {valid_from:'2027-06-30'}, {valid_until:'2027-07-01'}, {source_reference:' '},
  {publication_id:''}, {grid_areas:' , '}, {grid_areas:'AAA, AB'}, {mode:''}, {channel:''}, {channel:'z26'},
]
it.each(invalid)('stoppar ett ofullständigt rollbeslut %j', async patch => {
  await expect(saveLastResortRoleAction(form(patch))).rejects.toThrow('?error=last_resort_role_')
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('kräver dokumenterad bekräftelse när bolaget aldrig har levererat i området', async () => {
  const data = form({mode:'never',publication_id:'',channel:''})
  await expect(saveLastResortRoleAction(data)).rejects.toThrow('?error=last_resort_role_')
  expect(mocks.rpc).not.toHaveBeenCalled()
  data.set('confirmed_never','yes')
  mocks.rpc.mockResolvedValueOnce({ data:{company:{id:id(1),environment:'production'}},error:null })
  await expect(saveLastResortRoleAction(data)).rejects.toThrow('?ok=role_saved')
  expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_last_resort_set_role_v1', expect.objectContaining({
    p_role:expect.objectContaining({mode:'never',publicationId:null,channel:null}),
  }))
})

it('förklarar nekad aktivering med saknad balansansvarig', async () => {
  mocks.rpc.mockResolvedValueOnce({data:{company:{id:id(1),environment:'test'}},error:null})
    .mockResolvedValueOnce({data:null,error:{message:'last_resort_role_brp'}})
  await expect(saveLastResortRoleAction(form({channel:'z26',confirmed_z26:'yes'}))).rejects.toThrow('?error=last_resort_role_brp')
  expect(readFeedback({error:'last_resort_role_brp'})?.text).toContain('balansansvarig')
})

it('visar avstängd roll och inga förvalda anmälningssätt, med skrivskydd för läsare', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { RolePanel } = await import('@/app/admin/ediel/last-resort/areas/roles')
  const options = {
    company:{ id:id(1),name:'A',orgNumber:null,environment:'test',productionEdielId:null,testEdielId:'11001' },
    responsibles:[],gridOwners:[{id:id(6),name:'Nät',edielId:null}],
  }
  mocks.rpc.mockResolvedValue({data:{roles:[],publications:[
    {id:id(5),supplierName:'A',areaCode:'Område 1',gridOwnerId:id(6),validFrom:'2027-07-01',validUntil:null},
  ]},error:null})
  const render = async (canWrite: boolean) => renderToStaticMarkup(await RolePanel({options,canWrite,userId:id(9)}))
  const html = await render(true)
  expect(html).toContain('Rollen är av')
  expect(html).toContain('Område 1')
  expect(html).toContain('name="mandate_reference"')
  expect(html).not.toContain('selected="" value="enabled"')
  expect(html).not.toContain('selected="" value="z26"')
  expect(await render(false)).not.toContain('<form')
})

it('behåller beslutets id när rollen stängs av', async () => {
  mocks.rpc.mockResolvedValueOnce({data:{company:{id:id(1),environment:'production'}},error:null})
  await expect(saveLastResortRoleAction(form({role_id:id(4),mode:'disabled',channel:''}))).rejects.toThrow('?ok=role_saved')
  expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_last_resort_set_role_v1',expect.objectContaining({
    p_role:expect.objectContaining({id:id(4),mode:'disabled',channel:null}),
  }))
})
