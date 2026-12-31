// Superadminens val om månadsjobbet får begära mätvärden. Databasen avgör om personen får ändra.
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ rpc: vi.fn(), redirect: vi.fn((url: string) => { throw new Error(decodeURIComponent(url)) }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: m.rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: m.redirect }))
import { setAutomaticMeteringRequestsAction } from '@/app/admin/companies/[id]/metering-request-actions'

const send = (enabled: string) => {
  const form = new FormData()
  form.set('company_id', 'company'); form.set('enabled', enabled)
  return setAutomaticMeteringRequestsAction(form)
}
beforeEach(() => { m.rpc.mockReset().mockResolvedValue({ error: null }) })

it.each([['on', true], ['off', false]])('sparar valet %s för bolaget', async (value, enabled) => {
  await expect(send(value)).rejects.toThrow('?success=')
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith('gridex_metering_request_set_sending_v1', { p_company_id: 'company', p_actor_user_id: 'admin', p_enabled: enabled })
})

it('säger att bara superadmin får ändra när databasen nekar', async () => {
  m.rpc.mockResolvedValue({ error: { code: '42501' } })
  await expect(send('on')).rejects.toThrow('?error=Bara superadmin får ändra inställningen.')
})

it('sparar inget vid ett okänt val', async () => {
  await expect(send('kanske')).rejects.toThrow('?error=Välj på eller av.')
  expect(m.rpc).not.toHaveBeenCalled()
})
