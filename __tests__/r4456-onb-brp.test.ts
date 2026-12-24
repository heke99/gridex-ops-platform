// r4456: NY.53, PB.03, NY.63
import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), company: 'A' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: () => io.company }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: () => ({ companyId: io.company, userId: 'registrar' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
import { registerCompanyBrpAction } from '@/app/admin/ediel/signed-brp-declarations/actions'

const result = { data: { status: 'registered', registrationId: '00000000-0000-4000-8000-000000000001', sourceSha256: createHash('sha256').update('prov').digest('hex') }, error: null }
beforeEach(() => {
  io.company = 'A'
  io.rpc.mockReset().mockResolvedValue(result)
})
function input(codes: string[], brp: string, direction: string) {
  const form = new FormData()
  for (const [k,v] of Object.entries({ expectedCompanyId: io.company, dsoEdielId: '10001', brpEdielId: brp, environment: 'test', direction, validFrom: '2027-01-01', sourceReference: 'prov', sourceVersion: '1' })) form.set(k,v)
  for (const code of codes) form.append('gridAreaCode',code)
  form.set('source', new File(['prov'], 'prov.txt', { type:'text/plain' }))
  return form
}

it('registrerar varje valt nätområde en gång för rätt bolag och riktning, utan att godkänna', async () => {
  for (const [company,brp,direction] of [['A','10002','consumption'],['B','10003','production'],['Gridex','10004','consumption']]) {
    io.company = company
    await expect(registerCompanyBrpAction(input(['AAA', 'BBB\nCCC', ' AAA '],brp,direction))).rejects.toThrow('ok=registered')
    expect(io.rpc).toHaveBeenCalledTimes(3)
    for (const [i,gridAreaCode] of ['AAA','BBB','CCC'].entries()) expect(io.rpc).toHaveBeenNthCalledWith(i+1, 'ediel_register_company_brp_v1', {
      p_company_id: company, p_actor_user_id:'registrar', p_registration: expect.objectContaining({ gridAreaCode, brpEdielId:brp, direction }),
    })
    io.rpc.mockClear()
  }
})
it('avvisar ogiltiga val innan första skrivning', async () => {
  for (const areas of [[],['AAA','x'.repeat(36)]]) await expect(registerCompanyBrpAction(input(areas,'10002','consumption'))).rejects.toThrow('company_brp_registration_invalid')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('stoppar ett gammalt formulär efter bolagsbyte', async () => {
  const form = input(['AAA','BBB'],'10002','production')
  io.company = 'B'
  await expect(registerCompanyBrpAction(form)).rejects.toThrow('Välj rätt bolag')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('visar att en del av uppgifterna sparats om nästa anrop misslyckas', async () => {
  io.rpc.mockResolvedValueOnce(result).mockResolvedValueOnce({ error: { message:'company_brp_forbidden' } })
  await expect(registerCompanyBrpAction(input(['AAA','BBB'],'10002','production'))).rejects.toThrow('company_brp_partial')
})
