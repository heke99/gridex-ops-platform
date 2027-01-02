// Huvudplan H30/H26: the refusal page explains itself, and a user with several companies can
// switch company from it (a refused page never renders the sidebar that holds the switch).
// Calls the real page; only the signed-in user, memberships and redirect are doubles.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '00000000-0000-4000-8000-0000000000c1'
const B = '00000000-0000-4000-8000-0000000000c2'
const io = vi.hoisted(() => ({ user: null as { id: string } | null, memberships: [] as string[], asked: [] as string[], selected: null as string | null }))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`)
  },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (io.selected ? { value: io.selected } : undefined) }),
}))
vi.mock('@/lib/auth/currentUser', () => ({ getVerifiedAuthUser: async () => io.user }))
vi.mock('@/lib/auth/logoutAction', () => ({ logoutAction: async () => undefined }))
vi.mock('@/lib/tenant/scope', () => ({
  listOperationalCompaniesForUser: async (userId: string) => {
    io.asked.push(userId)
    return io.memberships.map((companyId) => ({
      companyId,
      companyName: `Bolag ${companyId.slice(-2)}`,
      companySlug: null,
      orgNumber: null,
      membershipRole: 'member',
      status: 'active',
      companyStatus: 'active',
    }))
  },
}))

const { default: NoAccessPage } = await import('@/app/no-access/page')

async function render(): Promise<string> {
  return renderToStaticMarkup(createElement('div', null, await NoAccessPage()))
}

beforeEach(() => {
  io.user = { id: 'user-1' }
  io.memberships = [A]
  io.asked = []
  io.selected = null
})

describe('refusal page', () => {
  it('sends a signed-out visitor to the login page', async () => {
    io.user = null
    await expect(NoAccessPage()).rejects.toThrow('REDIRECT /login')
  })

  it('explains the refusal in Swedish and offers the overview and logout', async () => {
    const html = await render()
    expect(html).toContain('Du har inte behörighet till sidan')
    expect(html).toContain('href="/admin"')
    expect(html).toContain('Logga ut')
    expect(html).not.toContain('Arbeta i ett annat bolag')
  })

  it('reads only the signed-in user\'s own memberships', async () => {
    await render()
    expect(io.asked).toEqual(['user-1'])
  })

  it('offers the company switch for every own company when the user has several', async () => {
    io.memberships = [A, B]
    const html = await render()
    expect(html).toContain('Arbeta i ett annat bolag')
    for (const company of [A, B]) {
      expect(html).toContain(`href="/admin/navigation-mode?mode=company_view&amp;company_id=${company}&amp;next=%2Fadmin"`)
    }
    expect(html).not.toContain('(valt nu)')
  })

  it.each([
    ['personal', 'personalkonto för att öppna arbetsytan'],
    ['bolag', 'tillgång till ett aktivt bolag'],
    ['plattform', 'administratör för hela plattformen'],
    ['superadmin', 'rollen superadministratör'],
    ['helkredit', 'rätt att besluta om helkrediter'],
  ])('explains %s without reflecting private parameters', async (konto, expected) => {
    const searchParams = Promise.resolve({ konto, next: '/admin/users/private', company_id: B })
    const html = renderToStaticMarkup(await NoAccessPage({ searchParams }))
    expect(html).toContain(expected)
    expect(html).not.toContain('private')
    expect(html).not.toContain(B)
    if (konto === 'personal') expect(html).toContain('href="/portal"')
  })

  it('does not echo an unknown or repeated query value', async () => {
    for (const konto of ['secret@example.invalid', ['plattform', 'secret@example.invalid'], '__proto__']) {
      const html = renderToStaticMarkup(await NoAccessPage({ searchParams: Promise.resolve({ konto }) }))
      expect(html).toContain('personalkonto med läsbehörighet')
      expect(html).not.toContain('secret@example.invalid')
    }
  })

  it('does not present a company switch as a solution for a platform page', async () => {
    io.memberships = [A, B]
    const html = renderToStaticMarkup(await NoAccessPage({ searchParams: Promise.resolve({ konto: 'plattform' }) }))
    expect(html).toContain('Sidan kräver ett plattformskonto')
    expect(html).toContain('Ett bolagsbyte ger inte åtkomst')
    expect(html).not.toContain('navigation-mode')
    expect(io.asked).toEqual([])
  })

  it('marks the company selected now', async () => {
    io.memberships = [A, B]
    io.selected = A
    const html = await render()
    expect(html.match(/\(valt nu\)/g)).toHaveLength(1)
    expect(html).toContain('aria-current="true"')
  })
})
