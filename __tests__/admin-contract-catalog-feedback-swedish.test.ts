// masterplan: GUI-021 (regression for 1053: administratörens återkoppling på avtalskatalogen är begriplig svenska)
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ offer: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Error('REDIRECT:' + url) },
  unstable_rethrow: (error: unknown) => { if (error instanceof Error && error.message.startsWith('REDIRECT:')) throw error },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceRequestClient: () => ({}),
  supabaseService: {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'order', 'limit']) q[name] = () => q
      q.maybeSingle = async () => ({
        data: table === 'tenant_contract_assignments'
          ? { id: 'a', company_id: 'company-a', contract_product_version_id: 'v' }
          : io.offer,
        error: null,
      })
      return q
    },
  },
}))
vi.mock('@/lib/contracts/permissions', () => ({ requireContractPermissionAction: async () => ({ userId: 'staff-a' }) }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async () => undefined }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/errors/safeActionErrors', () => ({
  toSafeContractErrorPersisted: async (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))

import { updateTenantContractChannelAction } from '@/app/admin/contracts/actions'

beforeEach(() => { io.offer = null })

it('tells the administrator in Swedish, without internal terms, that the agreement version is missing', async () => {
  const form = new FormData()
  form.set('company_id', 'company-a'); form.set('assignment_id', 'a'); form.set('channel', 'website'); form.set('status', 'paused')
  const redirected = await updateTenantContractChannelAction(form).then(() => '', (error: Error) => error.message)
  const message = new URL(redirected.replace('REDIRECT:', ''), 'http://localhost').searchParams.get('error') ?? ''
  expect(message).toBe('Avtalsversionen för tilldelningen saknas.')
  expect(message).not.toMatch(/readiness|canonical|immutable/i)
})
