// The production route wizard writes the reference that Ediel requires for a supplier switch.
import { expect, it, vi } from 'vitest'

const posts = vi.hoisted(() => [] as Array<{ table: string; body: Record<string, unknown> }>)
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) }, unstable_rethrow: vi.fn() }))
vi.mock('@/lib/supabase/service', async () => {
  const { PostgrestClient } = await import('@supabase/postgrest-js')
  const company = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const rows: Record<string, unknown[]> = {
    companies: [{ id: company }],
    ediel_actor_settings: [{ id: 'actor', ediel_id: 'SYNTH', actor_role: 'supplier' }],
    ediel_mailboxes: [{ id: 'own', company_id: company, environment: 'production', is_active: true, email_address: 'local@example.invalid', mailbox_name: 'Local', is_shared_platform_mailbox: false }],
  }
  return { supabaseService: new PostgrestClient('http://synthetic.invalid', { retry: false, fetch: async (url, init = {}) => {
    const table = new URL(String(url)).pathname.split('/').at(-1)!
    if ((init.method ?? 'GET') === 'GET') return Response.json(rows[table] ?? [], { headers: { 'content-range': `*/${(rows[table] ?? []).length}` } })
    posts.push({ table, body: JSON.parse(String(init.body)) })
    return Response.json({ id: `new-${table}` })
  } }) }
})

it('writes 23-DDQ-PRODAT on the route profile for PRODAT', async () => {
  const { createProductionRouteFromWizardAction } = await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')
  const form = new FormData()
  form.set('company_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  form.append('message_family', 'PRODAT')
  await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
  expect(posts.filter((post) => post.table === 'ediel_route_profiles').map((post) => post.body.application_reference)).toEqual(['23-DDQ-PRODAT'])
})
