// H37: ties the admin path registry (lib/admin/adminPathAccess.ts) to the pages themselves, like
// pageSources.test.ts does for PAGE_GUARDS: each page's default export runs with the guard
// functions replaced by recorders that throw a sentinel, and the first guard the page calls must
// be the one the registry says. Redirect-only pages must redirect to the registered target.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOMER_DETAIL_LAYOUT_READ, CUSTOMER_DETAIL_PAGE_READ } from '@/lib/admin/accessModel'
import { ADMIN_PATH_ACCESS, type AdminPathAccess } from '@/lib/admin/adminPathAccess'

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
  unstable_rethrow: (error: unknown) => {
    throw error
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    throw new Error('supabase touched before the first guard')
  },
}))

vi.mock('@/lib/ediel/retention/retentionHttp', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const calls = rec.calls
  return {
    ...actual,
    requireRetentionScope: async (...args: unknown[]) => {
      calls.push({ fn: 'requireRetentionScope', args })
      throw new Error('guard-sentinel:requireRetentionScope')
    },
  }
})

const pageModules = import.meta.glob('/app/admin/**/page.tsx') as Record<string, () => Promise<{ default: (props: unknown) => unknown }>>

/**
 * Pages whose first guard admits some company roles but which then send every company role away
 * (`if (!isPlatformAdminContext(admin)) redirect(...)`). The registry records them as platform.
 */
const PLATFORM_AFTER_FIRST_GUARD: Readonly<Record<string, Call>> = {
  '/admin/company-actor-status': { fn: 'requireAdminPageAccess', args: [{ anyOf: ['communication.read', 'users.read'] }] },
}

// Loading a large page module can take several seconds under parallel load. A timed-out run would
// keep going and record its guard call into the next test, so allow the import enough time.
const PAGE_LOAD_TIMEOUT_MS = 60_000

const SAMPLE_ID = '00000000-0000-4000-8000-0000000000d1'

function expectedCall(path: string, access: AdminPathAccess): Call {
  if (PLATFORM_AFTER_FIRST_GUARD[path]) return PLATFORM_AFTER_FIRST_GUARD[path]
  switch (access.kind) {
    case 'pageKey':
      return { fn: 'requireAdminPageKeyAccess', args: [access.pageKey] }
    case 'platform':
      return { fn: 'requirePlatformAdminAccess', args: [] }
    case 'customerCard':
      // The page guard; the layout guard (CUSTOMER_DETAIL_LAYOUT_READ) is in layout.tsx.
      return { fn: 'requireAdminPageAccess', args: [CUSTOMER_DETAIL_PAGE_READ] }
    case 'database':
      return { fn: 'requireRetentionScope', args: [] }
    case 'requirement': {
      const page = access.requirements[access.requirements.length - 1]
      return { fn: 'requireAdminPageAccess', args: [page] }
    }
    case 'redirect':
      throw new Error('redirect pages have no guard')
  }
}

// Every guard reduced to one comparable form: the function family and the effective requirement.
function effective(call: Call): Call {
  if (call.fn === 'requirePermissionServer' || call.fn === 'requireAllPermissionsServer') {
    const list = call.fn === 'requirePermissionServer' ? [call.args[0] as string] : (call.args[0] as string[])
    return effective({ fn: 'requireAdminPageAccess', args: [{ allOf: list }] })
  }
  if (call.fn === 'requireAnyPermissionServer') {
    return effective({ fn: 'requireAdminPageAccess', args: [{ anyOf: call.args[0] as string[] }] })
  }
  if (call.fn !== 'requireAdminPageAccess') return call
  const [arg] = call.args as [string[] | { anyOf?: string[]; allOf?: string[] }]
  const requirement = Array.isArray(arg) ? { anyOf: arg } : arg
  const { allOf, anyOf } = requirement
  if (allOf && anyOf) return call
  const list = allOf ?? anyOf ?? []
  if (list.length === 1) return { fn: call.fn, args: [{ allOf: list }] }
  return { fn: call.fn, args: [allOf ? { allOf: list } : { anyOf: list }] }
}

function sampleParams(path: string): Record<string, string> {
  return Object.fromEntries([...path.matchAll(/\[([^\]]+)\]/g)].map(([, name]) => [name, SAMPLE_ID]))
}

beforeEach(() => {
  rec.calls.length = 0
})

describe('admin path registry matches the first guard each real page calls', () => {
  for (const [path, access] of Object.entries(ADMIN_PATH_ACCESS)) {
    it(path, async () => {
      const loader = pageModules[`/app${path}/page.tsx`]
      expect(loader, `no page.tsx for ${path}`).toBeDefined()
      const page = await loader()
      const props = {
        params: Promise.resolve(sampleParams(path)),
        searchParams: Promise.resolve({}),
      }
      const run = Promise.resolve().then(() => page.default(props))
      if (access.kind === 'redirect') {
        await expect(run).rejects.toThrow(`redirect:${access.to}`)
        expect(rec.calls).toEqual([])
        return
      }
      if (access.kind === 'database') {
        // Retention pages catch a missing scope and render an empty state.
        await run.catch(() => undefined)
        expect(rec.calls[0]).toEqual(expectedCall(path, access))
        return
      }
      await expect(run).rejects.toThrow(/guard-sentinel/)
      expect(effective(rec.calls[0])).toEqual(effective(expectedCall(path, access)))
    }, PAGE_LOAD_TIMEOUT_MS)
  }

  it('applies the customer layout guard to every page below the customer card', () => {
    for (const [path, access] of Object.entries(ADMIN_PATH_ACCESS)) {
      if (!path.startsWith('/admin/customers/[id]/')) continue
      expect(access.kind, path).toBe('requirement')
      if (access.kind === 'requirement') expect(access.requirements[0], path).toEqual(CUSTOMER_DETAIL_LAYOUT_READ)
    }
  })
})
