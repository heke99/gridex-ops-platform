// r4456: NY.53, NY.63, PB.03
import { createHash } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), company: 'A' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: () => io.company }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: () => ({ companyId: io.company, userId: 'registrar' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
import { Areas } from '@/app/admin/ediel/ny-elhandlare/areas'
import CompanyBrpRegister, { companyBrpDefaults } from '@/app/admin/ediel/signed-brp-declarations/company-register'
import { registerCompanyBrpAction } from '@/app/admin/ediel/signed-brp-declarations/actions'

const receipt = {
  status: 'registered', registrationId: '00000000-0000-4000-8000-000000000001',
  sourceSha256: createHash('sha256').update('prov').digest('hex'),
}
beforeEach(() => {
  io.company = 'A'
  io.rpc.mockReset().mockResolvedValue({ data: receipt })
})
function form(direction: string) {
  const values = new FormData()
  for (const [k,v] of Object.entries({
    expectedCompanyId: io.company, environment: 'test', gridAreaCode: 'AAA\nBBB\nAAA', direction,
    dsoEdielId: '10001', brpEdielId: '10002', validFrom: '2026-01-01', sourceReference: 'Prov', sourceVersion: '1',
  })) values.set(k, v)
  values.set('source', new File(['prov'], 'prov.txt', { type: 'text/plain' }))
  return values
}

it('återanvänder ett uttryckligen gemensamt underlag och begär fyra separata granskningar', async () => {
  await expect(registerCompanyBrpAction(form('both'))).rejects.toThrow('ok=registered')
  expect(io.rpc).toHaveBeenCalledTimes(4)
  for (const code of ['AAA', 'BBB']) for (const direction of ['consumption', 'production']) {
    expect(io.rpc).toHaveBeenCalledWith('ediel_register_company_brp_v1', {
      p_company_id: 'A', p_actor_user_id: 'registrar',
      p_registration: expect.objectContaining({ gridAreaCode: code, direction, brpEdielId: '10002', sourceBase64: 'cHJvdg==' }),
    })
  }
})

it('lämnar inga nya uppgifter vid saknad riktning eller bytt bolag', async () => {
  await expect(registerCompanyBrpAction(form(''))).rejects.toThrow('company_brp_registration_invalid')
  const stale = form('both')
  io.company = 'B'
  await expect(registerCompanyBrpAction(stale)).rejects.toThrow('Välj rätt bolag')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('skiljer på ofullständig registrering och omförsök där båda redan finns', async () => {
  io.rpc.mockResolvedValueOnce({ data: receipt }).mockResolvedValueOnce({ error: { message: 'company_brp_forbidden' } })
  await expect(registerCompanyBrpAction(form('both'))).rejects.toThrow('company_brp_partial')
  expect(io.rpc).toHaveBeenCalledTimes(2)
  io.rpc.mockResolvedValue({ data: { ...receipt, status: 'existing' } })
  await expect(registerCompanyBrpAction(form('both'))).rejects.toThrow('ok=existing')
})

it('visar förslag för rätt bolag från sparade nätområden, utan att förvälja riktning', async () => {
  io.rpc.mockResolvedValue({ data: {
    expected: ['AAA'], ready: false, areas: [
      { code: 'AAA', expected: true, consumption: null, production: null },
      { code: 'BBB', expected: false, consumption: null, production: null },
    ],
  } })
  const html = renderToStaticMarkup(await Areas({ company: 'A', env: 'production' }))
  expect(html).toContain('companyId=A&amp;environment=production&amp;gridAreaCode=AAA#balansansvariga')
  expect(html).not.toContain('gridAreaCode=BBB')
  const params = { companyId: 'A', environment: 'production', gridAreaCode: 'AAA' }
  const defaults = companyBrpDefaults('A', params)
  const register = renderToStaticMarkup(CompanyBrpRegister({
    companyId: 'A', rows: [], userId: 'registrar', canWrite: true, canReview: false, feedback: null, defaults,
  }))
  expect(register).toContain('>AAA</textarea>')
  expect(register).toMatch(/value="production" selected=""/)
  expect(register).toContain('value="both"')
  expect(register).not.toContain('value="both" selected')
  expect(companyBrpDefaults('B', params)).toBeUndefined()
  for (const gridAreaCode of ['AAA\nBBB', ['AAA'], 'x'.repeat(36)]) {
    expect(companyBrpDefaults('A', { ...params, gridAreaCode })).toBeUndefined()
  }
})

it('registrerar ett underlag för Sverige utan nätägarval eller förvalda datum', async () => {
  const values = form('both')
  values.delete('gridAreaCode')
  values.delete('dsoEdielId')
  values.set('scope', 'national')
  await expect(registerCompanyBrpAction(values)).rejects.toThrow('ok=registered')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('ediel_register_company_brp_v1', {
    p_company_id:'A', p_actor_user_id:'registrar', p_registration:expect.objectContaining({
      gridAreaCode:null, dsoEdielId:null, direction:'both', brpEdielId:'10002',
      validFrom:'2026-01-01', validThrough:null, sourceBase64:'cHJvdg==',
    }),
  })
  io.rpc.mockClear()
  for (const key of ['gridAreaCode','dsoEdielId','scope']) {
    values.append(key,'XXX')
    await expect(registerCompanyBrpAction(values)).rejects.toThrow('company_brp_registration_invalid')
    values.delete(key)
  }
  expect(io.rpc).not.toHaveBeenCalled()
})

it('avvisar otydligt eller föråldrat bolagsval och kräver båda riktningarna för gemensam registrering', async () => {
  const values = form('consumption')
  values.delete('gridAreaCode')
  values.delete('dsoEdielId')
  values.set('scope','national')
  await expect(registerCompanyBrpAction(values)).rejects.toThrow('company_brp_registration_invalid')
  values.set('direction','both')
  values.delete('expectedCompanyId')
  await expect(registerCompanyBrpAction(values)).rejects.toThrow('Välj rätt bolag')
  values.set('expectedCompanyId','B')
  await expect(registerCompanyBrpAction(values)).rejects.toThrow('Välj rätt bolag')
  expect(io.rpc).not.toHaveBeenCalled()
})
