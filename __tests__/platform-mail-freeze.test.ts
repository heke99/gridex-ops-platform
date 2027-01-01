import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const mocks = vi.hoisted(() => ({ cookie: vi.fn(), guard: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: mocks.cookie }) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: mocks.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.refresh }))
import { changeMailFreeze } from '@/app/admin/platform/go-live/mail-freeze-actions'
import { platformMailPanel } from '@/app/admin/platform/go-live/PlatformMailPanel'

const updatedAt = '2027-01-01T10:00:00.123456+00:00'
const state = { globallyFrozen:true, updatedAt, reason:'Prov', frozenChannels:[] }
function request() {
  const form = new FormData()
  form.set('confirmation','yes')
  form.set('reason','  Efter kontroll  ')
  return form
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.guard.mockResolvedValue({ isPlatformAdmin:true })
  mocks.rpc.mockResolvedValue({ data:state, error:null })
})
it('visar spärren, kräver orsak och har ingen förvald bekräftelse', async () => {
  const html = renderToStaticMarkup(await platformMailPanel())
  expect(html).toContain('Utskick av mejl är stoppade för hela plattformen')
  expect(html).toContain('Öppna för mejl')
  expect(html).toContain('Orsak')
  expect(html).not.toContain('checked=')
})
it('visar kvarstående kanalspärr när den globala spärren är av', async () => {
  mocks.rpc.mockResolvedValue({data:{...state,globallyFrozen:false,frozenChannels:['manual_email']}})
  const html = renderToStaticMarkup(await platformMailPanel())
  expect(html).toContain('Stoppa mejl')
  expect(html).toContain('nätägarmejl')
})
it('erbjuder ingen ändring om läsningen inte fungerar', async () => {
  mocks.rpc.mockResolvedValue({data:null,error:{message:'unavailable'}})
  expect(renderToStaticMarkup(await platformMailPanel())).not.toContain('<form')
})
it.each(['confirmation','reason'])('avvisar utan %s', async key => {
  const form = request()
  form.delete(key)
  expect(await changeMailFreeze(false,updatedAt,'',form)).toBeTruthy()
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it('prövar rollen på nytt', async () => {
  mocks.guard.mockRejectedValue(new Error('nekad'))
  await expect(changeMailFreeze(false,updatedAt,'',request())).rejects.toThrow('nekad')
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it.each([true,false])('skickar rätt bekräftelse och behåller mikrosekunder, stopp %s', async frozen => {
  mocks.rpc.mockResolvedValue({data:{...state,globallyFrozen:frozen}})
  expect(await changeMailFreeze(frozen,updatedAt,'',request())).toBe('')
  expect(mocks.rpc).toHaveBeenCalledWith('gridex_set_platform_mail_freeze_v1',{
    p_frozen:frozen,p_confirmed:true,p_reason:'Efter kontroll',p_expected_updated_at:updatedAt,
  })
  expect(mocks.refresh).toHaveBeenCalledWith('/admin/platform/go-live')
})
it('begär omläsning om en annan superadmin redan ändrat läget', async () => {
  mocks.rpc.mockResolvedValue({error:{message:'mail_freeze_changed'}})
  expect(await changeMailFreeze(false,updatedAt,'',request())).toContain('Ladda om')
  expect(mocks.refresh).not.toHaveBeenCalled()
})

it('visar ingen global knapp i bolagsvy och stoppar ett öppet formulär efter vybyte', async () => {
  mocks.cookie.mockReturnValue({ value: 'company_view' })
  expect(await platformMailPanel()).toBeNull()
  expect(await changeMailFreeze(false,updatedAt,'',request())).toContain('plattformsvyn')
  expect(mocks.rpc).not.toHaveBeenCalled()
})
