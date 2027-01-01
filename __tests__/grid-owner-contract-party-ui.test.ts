import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import GridOwnerContracts from '@/app/admin/contracts/grid-owners/page'
import { confirmAgreementParty } from '@/app/admin/contracts/grid-owners/actions'

const io = vi.hoisted(() => ({ actor: { companyId: 'company', userId: 'actor', permissions: ['contracts.read'] },
  page: vi.fn(), action: vi.fn(), select: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: io.page, requireCompanyOperationalActionAccess: io.action }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.select }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url:string) => { throw Error(url) } }))

const agreement = { id: 'one', company_id: 'company', grid_owner_name: 'Provnät', signed_at: '2025-01-01',
  external_agreement_number: 'ABC', party_kind: 'agent', party_name: 'Provbolaget', party_source: 'same_document',
  party_revision: 4, status: 'active' }
const page = async () => renderToStaticMarkup(await GridOwnerContracts({ searchParams: Promise.resolve({}) }))
const read = (rows: unknown[]) => ({ order: () => ({ range: () => ({ data: rows, error: null }) }) })
beforeEach(() => {
  vi.clearAllMocks()
  io.actor.permissions = ['contracts.read']
  io.page.mockResolvedValue(io.actor)
  io.action.mockResolvedValue(io.actor)
  io.select.mockReturnValue(read([agreement]))
  io.rpc.mockResolvedValue({data:'confirmed', error:null})
})

it('visar förval från samma original, men kräver rätt att ändra för att visa formuläret', async () => {
  const view = await page()
  expect(io.page).toHaveBeenCalledWith({anyOf:['contracts.read']})
  expect(io.select).toHaveBeenCalledWith('company','gridex_grid_owner_party_register_v1',expect.any(String))
  expect(view).toContain('Ombud Provbolaget')
  expect(view).toContain('samma original')
  expect(view).not.toContain('Bekräfta uppgifterna')
  io.actor.permissions.push('contracts.write')
  expect(await page()).toContain('Jag har kontrollerat uppgifterna mot originalet.')
  io.select.mockReturnValue(read([{ ...agreement, company_id:'other' }]))
  await expect(page()).rejects.toThrow('Det gick inte att läsa')
})

it('tillåter bara bekräftelse för valt bolag och kontrollerat original', async () => {
  const form = new FormData()
  form.set('kind','party')
  form.set('name',' Provpart ')
  const confirm = (company='company') => confirmAgreementParty(company,'one',4,1,form)
  await expect(confirm()).rejects.toThrow('Välj rätt bolag')
  io.actor.permissions.push('contracts.write')
  await expect(confirm('other')).rejects.toThrow('Välj rätt bolag')
  await expect(confirm()).rejects.toThrow('result=missing')
  expect(io.rpc).not.toHaveBeenCalled()
  form.set('checked','yes')
  await expect(confirm()).rejects.toThrow('result=saved')
  expect(io.action).toHaveBeenCalledWith('company',{allOf:['contracts.read','contracts.write']})
  expect(io.rpc).toHaveBeenCalledWith('gridex_confirm_grid_owner_party_v1',{
    p_company_id:'company',p_actor_user_id:'actor',p_agreement_id:'one',p_revision:4,
    p_kind:'party',p_name:'Provpart',p_original_checked:true,
  })
  io.rpc.mockResolvedValueOnce({data:null,error:{message:'unavailable'}})
  await expect(confirm()).rejects.toThrow('result=failed')
})
