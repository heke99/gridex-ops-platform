// scenario: K01, K16
// K01: a portal invoice link opened before login lands on a customer login
// ("Mina sidor"), not the internal Gridex CIS entry, and keeps the exact path.
// K16: "Byt inloggning" deliberately ends the local session and returns to the
// customer login, instead of bouncing the still-signed-in user to /dashboard.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  signOut: vi.fn(),
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }) }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { signOut: io.signOut } }),
}))
vi.mock('@/app/login/actions', () => ({ loginAction: async () => undefined }))

import LoginPage from '@/app/login/page'
import { switchPortalAccountAction } from '@/app/portal/actions'

beforeEach(() => { io.signOut.mockReset(); io.redirect.mockClear() })

async function login(next: string) {
  return renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next }) }))
}

it('shows the customer entry for a portal invoice destination and keeps the exact path', async () => {
  const html = await login('/portal/fakturor/5c3e0001-0000-4000-8000-000000000123')
  expect(html).toContain('Logga in på Mina sidor')
  expect(html).not.toContain('Intern inloggning')
  expect(html).not.toContain('Gridex CIS')
  expect(html).toContain('name="next" value="/portal/fakturor/5c3e0001-0000-4000-8000-000000000123"')
})

it('keeps the internal entry for staff destinations and rejects foreign origins', async () => {
  expect(await login('/dashboard')).toContain('Intern inloggning')
  const foreign = await login('https://evil.example/portal/fakturor/1')
  expect(foreign).not.toContain('Logga in på Mina sidor')
  expect(foreign).not.toContain('evil.example')
})

async function switchAccount() {
  try {
    await switchPortalAccountAction()
  } catch (error) {
    return (error as { to?: string }).to
  }
  throw new Error('expected redirect')
}

it('Byt inloggning signs out locally and returns to the customer login', async () => {
  io.signOut.mockResolvedValue({ error: null })
  expect(await switchAccount()).toBe('/login?next=%2Fportal')
  expect(io.signOut).toHaveBeenCalledWith({ scope: 'local' })
})

it('keeps the user on the portal with a visible failure when sign-out fails', async () => {
  io.signOut.mockResolvedValue({ error: { message: 'synthetic' } })
  expect(await switchAccount()).toBe('/portal?konto=byte-misslyckades')
  io.signOut.mockRejectedValue(new Error('network'))
  expect(await switchAccount()).toBe('/portal?konto=byte-misslyckades')
})
