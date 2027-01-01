// H203 (links): canOpenAdminHref agrees with the page guard for every href in the admin menu.
// Calls the real link helper (lib/admin/hrefAccess.ts) and menu; the page outcome per role comes
// from PAGE_PATH_ACCESS, which pages.test.ts proves against the real page guards.
import { describe, expect, it } from 'vitest'
import { getRoleProfilePermissions, isStaffUiExcludedIdentity } from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { getAdminNavigationGroups, type AdminNavigationMode } from '@/lib/admin/navigation'
import {
  PAGE_GUARDS,
  PAGE_PATH_ACCESS,
  PAGES_REACHED_FROM_CASES,
  ROLE_KEYS,
  isPlatformAdminRole,
  type RoleKey,
} from './contract'

const VIEWS: readonly AdminNavigationMode[] = ['company_view', 'platform_view']

const MENU_HREFS = [
  ...new Set(
    VIEWS.flatMap((mode) =>
      getAdminNavigationGroups({ permissions: [], roles: ROLE_KEYS as string[], isPlatformAdmin: true, mode })
        .flatMap((group) => group.items.map((item) => item.href)),
    ),
  ),
].sort()

function linkOpens(role: RoleKey, href: string): boolean {
  // B10/H26: an identity shut out of the staff UI never reaches a page that renders links; the
  // link helper judges permissions only, so the shut-out rule is applied here as the guard does.
  if (isStaffUiExcludedIdentity({ roles: [role] })) return false
  return canOpenAdminHref({ permissions: getRoleProfilePermissions(role), isPlatformAdmin: isPlatformAdminRole(role) }, href)
}

function linkRow(href: string): Record<RoleKey, boolean> {
  return Object.fromEntries(ROLE_KEYS.map((role) => [role, linkOpens(role, href)])) as Record<RoleKey, boolean>
}

const ADMIN_DECIDED = [...MENU_HREFS.filter((href) => PAGE_GUARDS[href]?.kind !== 'database'), ...PAGES_REACHED_FROM_CASES]
const DATABASE_DECIDED = MENU_HREFS.filter((href) => PAGE_GUARDS[href]?.kind === 'database')

describe('role contract: links to menu pages', () => {
  it('knows every menu href', () => {
    expect(MENU_HREFS.filter((href) => !PAGE_GUARDS[href])).toEqual([])
    expect(MENU_HREFS.length).toBeGreaterThan(0)
  })

  for (const href of ADMIN_DECIDED) {
    it(`${href}: canOpenAdminHref matches the page guard for every role`, () => {
      expect(linkRow(href)).toEqual(PAGE_PATH_ACCESS[href])
      // Neither a query string nor a fragment changes the answer.
      expect(linkRow(`${href}?x=1`)).toEqual(PAGE_PATH_ACCESS[href])
      expect(linkRow(`${href}#top`)).toEqual(PAGE_PATH_ACCESS[href])
      expect(linkRow(`${href}?x=1#top`)).toEqual(PAGE_PATH_ACCESS[href])
    })
  }

  it('denies an unknown admin path to every company role and allows it for a platform admin', () => {
    for (const href of ['/admin/does-not-exist', '/admin/billingx', '/admin/operations/unknown-page', '/admin/outbound/unresolvedx#top']) {
      for (const role of ROLE_KEYS) {
        expect(linkOpens(role, href), `${role} ${href}`).toBe(isPlatformAdminRole(role))
      }
    }
  })

  it('lets a platform admin open every menu href, like the page guards do', () => {
    for (const role of ROLE_KEYS.filter(isPlatformAdminRole)) {
      for (const href of ADMIN_DECIDED) {
        expect(linkOpens(role, href), href).toBe(true)
        expect(PAGE_PATH_ACCESS[href][role], href).toBe(true)
      }
    }
  })

  it('leaves database-decided /retention pages to the database (link helper does not judge them)', () => {
    expect(DATABASE_DECIDED.length).toBeGreaterThan(0)
    for (const href of DATABASE_DECIDED) {
      expect(href.startsWith('/retention/'), href).toBe(true)
      const judged = ROLE_KEYS.filter((role) => !isStaffUiExcludedIdentity({ roles: [role] }))
      expect(judged.every((role) => linkOpens(role, href)), href).toBe(true)
    }
  })
})
