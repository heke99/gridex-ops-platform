import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ failure: { message: 'ediel_answer_missing: internt fel' } }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'handläggare', companyId: 'bolag' }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: 'bolag' }) }))
vi.mock('@/lib/tenant/governance', async original => ({ ...await original<object>(), requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { company_id: 'bolag', task_type: 'ediel_answer_review' }, error: null }) }
  return { from: () => query }
} }))
vi.mock('@/lib/operations/db', async original => ({
  ...await original<object>(),
  canWriteOperationTaskCompany: async () => true,
  updateOperationTaskStatus: async () => { throw io.failure },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { updateOperationTaskStatusFromAdminAction } from '@/app/admin/operations/actions'

it('stopp för obesvarat meddelande visas i klartext, övriga fel skickas vidare', async () => {
  const save = () => {
    const form = new FormData()
    form.set('task_id', 'uppgift')
    form.set('status', 'done')
    return updateOperationTaskStatusFromAdminAction(form)
  }
  await expect(save()).rejects.toThrow('Nätägaren har inget svar. Svara eller ange hur nätägaren fick svaret.')
  io.failure = { message: 'annat fel' }
  await expect(save()).rejects.toBe(io.failure)
})
