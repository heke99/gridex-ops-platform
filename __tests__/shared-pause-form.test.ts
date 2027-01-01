import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const fake = vi.hoisted(() => ({ cookie: vi.fn(), guard: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: fake.cookie }) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: fake.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: fake.rpc }) }))
vi.mock('next/cache', () => ({ revalidatePath: fake.refresh }))
import { changePause } from '@/app/admin/platform/go-live/shared-pause-actions'
import { sharedPausePanel } from '@/app/admin/platform/go-live/SharedPausePanel'

function form(reason='  Fel i underlaget  ', confirm='yes') {
  const request = new FormData()
  request.set('confirm',confirm)
  request.set('reason',reason)
  return request
}
beforeEach(() => {
  vi.resetAllMocks()
  fake.guard.mockResolvedValue({ roles:['super_admin'] })
})
it('kräver rätt roll, vy, orsak och bekräftelse', async () => {
  fake.guard.mockResolvedValueOnce({roles:['platform_admin']})
  expect(await changePause(true,0,'',form())).toContain('superadministratör')
  expect(await changePause(true,0,'',form('   '))).toContain('orsak')
  expect(await changePause(true,0,'',form('Fel',''))).toContain('Bekräfta')
  fake.cookie.mockReturnValue({ value:'company_view' })
  expect(await sharedPausePanel()).toBeNull()
  expect(await changePause(true,0,'',form())).toContain('plattformsvyn')
  expect(fake.rpc).not.toHaveBeenCalled()
})
it('bekräftar först när ändringen är sparad med rätt löpnummer', async () => {
  fake.rpc.mockResolvedValueOnce({data:5}).mockResolvedValueOnce({data:6})
  expect(await changePause(false,5,'',form())).toContain('Ladda om')
  expect(fake.refresh).not.toHaveBeenCalled()
  expect(await changePause(false,5,'',form())).toBe('')
  expect(fake.rpc).toHaveBeenLastCalledWith('gridex_set_outbound_pause_v1',{
    p_stop:false,p_expected:5,p_confirm:true,p_reason:'Fel i underlaget',
  })
  expect(fake.refresh).toHaveBeenCalledTimes(1)
})
it('visar historik, lämnar bekräftelsen tom och döljer knappen vid läsfel', async () => {
  fake.rpc.mockResolvedValueOnce({data:{revision:1,stopped:true,history:[
    {revision:1,stopped:true,actor:'Anna',reason:'Fel i underlaget',changed_at:'2027-01-01T10:00:00Z'},
  ]}}).mockResolvedValueOnce({error:true})
  const html = renderToStaticMarkup(await sharedPausePanel())
  expect(html).toContain('Häv det gemensamma stoppet')
  expect(html).toContain('Fel i underlaget')
  expect(html).not.toContain('checked=')
  expect(renderToStaticMarkup(await sharedPausePanel())).not.toContain('<button')
})
