// H37 (links): the admin path registry behind canOpenAdminHref is complete and agrees with the
// role contract. pathRegistrySources.test.ts checks each entry against the real page guard.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ADMIN_PATH_ACCESS, createAdminPathMatcher, findAdminPathPattern, type AdminPathAccess } from '@/lib/admin/adminPathAccess'
import { getAdminNavigationGroups, type AdminNavigationMode } from '@/lib/admin/navigation'
import { PAGE_GUARDS, ROLE_KEYS, type PageGuard } from './contract'

const ROOT = process.cwd()

function adminPagePatterns(): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name === 'page.tsx') {
        const route = relative(join(ROOT, 'app'), dir).split(sep).join('/')
        found.push(`/${route}`)
      }
    }
  }
  walk(join(ROOT, 'app/admin'))
  return found.sort()
}

/** The effective requirement of a guard, with a one-permission anyOf read as allOf. */
function normalize(requirement: { anyOf?: readonly string[]; allOf?: readonly string[] }) {
  const { allOf, anyOf } = requirement
  if (allOf && anyOf) return { allOf: [...allOf], anyOf: [...anyOf] }
  const list = [...(allOf ?? anyOf ?? [])]
  return list.length === 1 || allOf ? { allOf: list } : { anyOf: list }
}

function asContractGuard(access: AdminPathAccess): unknown {
  switch (access.kind) {
    case 'pageKey':
      return { kind: 'pageKey', pageKey: access.pageKey }
    case 'requirement':
      return { kind: 'requirement', requirement: normalize(access.requirements[access.requirements.length - 1]) }
    default:
      return { kind: access.kind }
  }
}

function contractGuard(guard: PageGuard): unknown {
  return guard.kind === 'requirement' ? { kind: 'requirement', requirement: normalize(guard.requirement) } : guard
}

const VIEWS: readonly AdminNavigationMode[] = ['company_view', 'platform_view']
const MENU_HREFS = [
  ...new Set(
    VIEWS.flatMap((mode) =>
      getAdminNavigationGroups({ permissions: [], roles: ROLE_KEYS as string[], isPlatformAdmin: true, mode })
        .flatMap((group) => group.items.map((item) => item.href)),
    ),
  ),
]

/**
 * Every admin path literal in the files that pass hrefs to canOpenAdminHref. Template parts
 * (`${row.request.id}`) stand for an id. Read from source so a new link cannot slip past.
 */
const LINK_SOURCES = [
  'app/admin/operations/page.tsx',
  'app/admin/operations/sync/page.tsx',
  'lib/operations/controlTowerAlerts.ts',
]

function adminPathLiterals(file: string): string[] {
  const source = readFileSync(join(ROOT, file), 'utf8')
  const literals = source.match(/(['"`])\/admin[^'"`\s]*\1/g) ?? []
  return [...new Set(literals.map((literal) => literal.slice(1, -1).replace(/\$\{[^}]*\}/g, 'sample-id')))]
}

describe('admin path registry', () => {
  it('registers exactly the pages under app/admin', () => {
    expect(Object.keys(ADMIN_PATH_ACCESS).sort()).toEqual(adminPagePatterns())
  })

  it('agrees with the role contract page guards', () => {
    for (const [path, guard] of Object.entries(PAGE_GUARDS)) {
      if (guard.kind === 'database') continue
      expect(ADMIN_PATH_ACCESS[path], path).toBeDefined()
      expect(asContractGuard(ADMIN_PATH_ACCESS[path]), path).toEqual(contractGuard(guard))
    }
  })

  it('points every redirect entry at a registered page', () => {
    for (const [path, access] of Object.entries(ADMIN_PATH_ACCESS)) {
      if (access.kind === 'redirect') expect(ADMIN_PATH_ACCESS[access.to]?.kind, path).not.toBe('redirect')
      if (access.kind === 'redirect') expect(ADMIN_PATH_ACCESS[access.to], path).toBeDefined()
    }
  })

  it('knows every admin menu href', () => {
    const admin = MENU_HREFS.filter((href) => href.startsWith('/admin'))
    expect(admin.length).toBeGreaterThan(0)
    expect(admin.filter((href) => findAdminPathPattern(href) === null)).toEqual([])
  })

  for (const file of LINK_SOURCES) {
    it(`knows every admin href in ${file}`, () => {
      const hrefs = adminPathLiterals(file)
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => findAdminPathPattern(href) === null)).toEqual([])
    })
  }

  it('maps dynamic and static paths to the right page', () => {
    expect(findAdminPathPattern('/admin/operations/switches/abc?x=1#y')).toBe('/admin/operations/switches/[id]')
    expect(findAdminPathPattern('/admin/operations/switches?stage=blocked')).toBe('/admin/operations/switches')
    expect(findAdminPathPattern('/admin/operations/grid-owner-requests/')).toBe('/admin/operations/grid-owner-requests/[id]')
    expect(findAdminPathPattern('/admin/operations/grid-owner-requests/abc')).toBe('/admin/operations/grid-owner-requests/[id]')
    expect(findAdminPathPattern('/admin/customers/intake')).toBe('/admin/customers/intake')
    expect(findAdminPathPattern('/admin/customers/abc')).toBe('/admin/customers/[id]')
    expect(findAdminPathPattern('/admin/customers/')).toBe('/admin/customers')
    expect(findAdminPathPattern('/admin/operations/switches/')).toBe('/admin/operations/switches')
    expect(findAdminPathPattern('/admin/billing/')).toBe('/admin/billing')
    expect(findAdminPathPattern('/admin/billingx')).toBeNull()
    expect(findAdminPathPattern('/admin/customers/abc/unknown')).toBeNull()
  })

  it('ignores a trailing slash after a detail path, like after a static page', () => {
    const customer = '/admin/customers/0b6c4f0e-9a1c-4a8e-9b1f-2f6f0d1c3a4b'
    expect(findAdminPathPattern(`${customer}/`)).toBe('/admin/customers/[id]')
    expect(findAdminPathPattern(`${customer}/?tab=sites#top`)).toBe('/admin/customers/[id]')
    expect(findAdminPathPattern('/admin/operations/switches/abc/')).toBe('/admin/operations/switches/[id]')
    expect(findAdminPathPattern('/admin/ediel/outbox/abc/attempt/def/')).toBe('/admin/ediel/outbox/[id]/attempt/[attemptId]')
    // The documented "parent/" form still stands for the parent's detail page.
    expect(findAdminPathPattern('/admin/operations/grid-owner-requests/')).toBe('/admin/operations/grid-owner-requests/[id]')
    expect(findAdminPathPattern('/admin/operations/grid-owner-requests/abc/')).toBe('/admin/operations/grid-owner-requests/[id]')
    expect(findAdminPathPattern('/admin/customers/abc//')).toBeNull()
  })

  it('prefers a static segment over a dynamic one, whatever the registry order', () => {
    const patterns = ['/a/[id]/x', '/a/b/[y]', '/a/[id]/[z]']
    for (const order of [patterns, [...patterns].reverse(), [patterns[1], patterns[2], patterns[0]]]) {
      const find = createAdminPathMatcher(order)
      expect(find('/a/b/x'), order.join(' ')).toBe('/a/b/[y]')
      expect(find('/a/c/x'), order.join(' ')).toBe('/a/[id]/x')
      expect(find('/a/c/d'), order.join(' ')).toBe('/a/[id]/[z]')
    }
  })
})

/**
 * Guards in layouts apply to every page below them but are not part of the registry. Pin exactly
 * which admin layouts call a guard; a new or changed layout guard must be reflected in the
 * registry (and here) before it can pass.
 */
const LAYOUT_GUARDS: Readonly<Record<string, readonly string[]>> = {
  'app/admin/layout.tsx': ['requireAdminAccess({allowWhiteLabelMember:true})'],
  // Mirrored by the requirement list of every /admin/customers/[id]/** entry.
  'app/admin/customers/[id]/layout.tsx': ['requireAdminPageAccess(CUSTOMER_DETAIL_LAYOUT_READ)'],
}

function adminLayoutGuards(): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/^layout\.(t|j)sx?$/.test(entry.name)) {
        const source = readFileSync(full, 'utf8')
        const calls = source.match(/\b(?:require[A-Z]\w*|redirect)\s*\([^)]*\)/g) ?? []
        if (calls.length > 0) found[relative(ROOT, full).split(sep).join('/')] = calls.map((call) => call.replace(/\s+/g, ''))
      }
    }
  }
  walk(join(ROOT, 'app/admin'))
  return found
}

describe('admin layout guards', () => {
  it('only the pinned admin layouts call a guard, with the pinned arguments', () => {
    expect(adminLayoutGuards()).toEqual(LAYOUT_GUARDS)
  })
})
