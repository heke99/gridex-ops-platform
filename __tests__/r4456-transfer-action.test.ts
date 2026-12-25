// r4456: NY.58
import { expect, it, vi } from 'vitest'
import { transferAgent } from '@/app/admin/ediel/ny-elhandlare/transfer-action'

const io = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn(), refresh: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('next/cache', () => ({ revalidatePath: io.refresh }))

const id = '00000000-0000-4000-8000-000000000033'
it('hämtar handläggaren från sessionen och visar första möjliga bytesdag', async () => {
  const form = new FormData()
  form.set('company_id',id)
  form.set('environment','production')
  form.set('change_on','2026-03-30')
  form.set('notice_on','2026-03-17')
  io.guard.mockResolvedValue({ userId:'registrar' })
  io.rpc.mockResolvedValueOnce({error:{message:'agent_first_possible_day 2026-03-31'}})
  expect((await transferAgent(null,form)).message).toContain('2026-03-31')
  expect(io.rpc).toHaveBeenCalledWith('gridex_admin_transfer_agent_v1',{
    p_company_id:id,p_environment:'production',p_change_on:'2026-03-30',p_notice_on:'2026-03-17',p_actor_user_id:'registrar',
  })
  form.set('change_on','2026-03-31')
  io.rpc.mockResolvedValueOnce({error:null})
  expect((await transferAgent(null,form)).ok).toBe(true)
  expect(io.refresh).toHaveBeenCalledWith('/admin/ediel/ny-elhandlare')
  form.set('environment','')
  expect((await transferAgent(null,form)).ok).toBe(false)
  expect(io.rpc).toHaveBeenCalledTimes(2)
})
