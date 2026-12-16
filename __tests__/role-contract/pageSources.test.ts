// H201: ties PAGE_GUARDS to the pages themselves. pages.test.ts runs the guard functions
// against the table; this file runs each page's default export with the guard functions
// replaced by recorders that throw a sentinel, and asserts that the first guard the page
// calls is the one PAGE_GUARDS says. A page whose guard changes now fails here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_GUARDS, type PageGuard } from './contract'

type Call = { fn: string; args: unknown[] }

const rec = vi.hoisted(() => ({ calls: [] as Call[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const names = [
    'requireAdminAccess',
    'requirePlatformAdminAccess',
    'requirePlatformAdminActionAccess',
    'requireAdminPageAccess',
    'requireAdminPageKeyAccess',
    'requireAdminActionAccess',
    'requireCompanyScopedAdminAccess',
    'requireCompanyScopedActionAccess',
    'requireCompanyOperationalActionAccess',
  ]
  const calls = rec.calls
  const stubs = Object.fromEntries(
    names.map((name) => [
      name,
      async (...args: unknown[]) => {
        calls.push({ fn: name, args })
        throw new Error(`guard-sentinel:${name}`)
      },
    ]),
  )
  return { ...actual, ...stubs }
})
vi.mock('@/lib/auth/requirePermissionServer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const calls = rec.calls
  const stubs = Object.fromEntries(
    ['requirePermissionServer', 'requireAnyPermissionServer', 'requireAllPermissionsServer'].map((name) => [
      name,
      async (...args: unknown[]) => {
        calls.push({ fn: name, args })
        throw new Error(`guard-sentinel:${name}`)
      },
    ]),
  )
  return { ...actual, ...stubs }
})
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
  headers: async () => new Headers(),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
  notFound: () => {
    throw new Error('notFound')
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    throw new Error('supabase touched before the first guard')
  },
}))

const pageModules = import.meta.glob('/app/admin/**/page.tsx') as Record<string, () => Promise<{ default: (props: unknown) => unknown }>>

function expectedCall(guard: PageGuard): Call {
  switch (guard.kind) {
    case 'pageKey':
      return { fn: 'requireAdminPageKeyAccess', args: [guard.pageKey] }
    case 'platform':
      return { fn: 'requirePlatformAdminAccess', args: [] }
    case 'requirement':
      if (guard.via === 'requirePermissionServer') return { fn: guard.via, args: [guard.requirement.allOf?.[0]] }
      if (guard.via === 'requireAnyPermissionServer') return { fn: guard.via, args: [guard.requirement.anyOf] }
      return { fn: guard.via, args: [guard.requirement] }
    case 'database':
      throw new Error('database-decided pages have no admin guard')
  }
}

// requireAdminPageAccess accepts a bare list or a requirement object. The real guard reads a bare
// list as anyOf (normalizeRequirement in lib/admin/guards.ts). A single permission is the same
// requirement either way, so compare the effective requirement.
function effective(call: Call): Call {
  if (call.fn !== 'requireAdminPageAccess') return call
  const [arg] = call.args as [string[] | { anyOf?: string[]; allOf?: string[] }]
  const requirement = Array.isArray(arg) ? { anyOf: arg } : arg
  const { allOf, anyOf } = requirement
  if (allOf && anyOf) return call
  const list = allOf ?? anyOf ?? []
  if (list.length === 1) return { fn: call.fn, args: [{ allOf: list }] }
  return { fn: call.fn, args: [allOf ? { allOf: list } : { anyOf: list }] }
}

beforeEach(() => {
  rec.calls.length = 0
})

describe('role contract: PAGE_GUARDS matches the first guard each real page calls', () => {
  const adminPages = Object.entries(PAGE_GUARDS).filter(([, guard]) => guard.kind !== 'database')

  for (const [path, guard] of adminPages) {
    it(`${path}`, async () => {
      const loader = pageModules[`/app${path}/page.tsx`]
      expect(loader, `no page.tsx for ${path}`).toBeDefined()
      const page = await loader()
      const props = {
        params: Promise.resolve({}),
        searchParams: Promise.resolve({}),
      }
      await expect(Promise.resolve().then(() => page.default(props))).rejects.toThrow(/guard-sentinel/)
      expect(effective(rec.calls[0])).toEqual(effective(expectedCall(guard)))
    })
  }
})
