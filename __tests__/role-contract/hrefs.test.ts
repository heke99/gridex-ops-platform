// H203 (links): canOpenAdminHref agrees with the page guard for every href in the admin menu.
// Calls the real link helper (lib/admin/hrefAccess.ts) and menu; the page outcome per role comes
// from PAGE_PATH_ACCESS, which pages.test.ts proves against the real page guards.
import { describe, expect, it } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { getAdminNavigationGroups, type AdminNavigationMode } from '@/lib/admin/navigation'
import {
  HREF_FRAGMENT_CHANGES_ANSWER,
  HREF_UNMAPPED_PAGE_DENIES,
  PAGE_GUARDS,
  PAGE_PATH_ACCESS,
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
  return canOpenAdminHref({ permissions: getRoleProfilePermissions(role), isPlatformAdmin: isPlatformAdminRole(role) }, href)
}

function linkRow(href: string): Record<RoleKey, boolean> {
  return Object.fromEntries(ROLE_KEYS.map((role) => [role, linkOpens(role, href)])) as Record<RoleKey, boolean>
}

const ADMIN_DECIDED = MENU_HREFS.filter((href) => PAGE_GUARDS[href]?.kind !== 'database')
const DATABASE_DECIDED = MENU_HREFS.filter((href) => PAGE_GUARDS[href]?.kind === 'database')
const UNMAPPED = new Set(HREF_UNMAPPED_PAGE_DENIES)

describe('role contract: links to menu pages', () => {
  it('knows every menu href', () => {
    expect(MENU_HREFS.filter((href) => !PAGE_GUARDS[href])).toEqual([])
    expect(MENU_HREFS.length).toBeGreaterThan(0)
  })

  it('lists only unmapped hrefs that are in the menu', () => {
    expect(HREF_UNMAPPED_PAGE_DENIES.filter((href) => !ADMIN_DECIDED.includes(href))).toEqual([])
  })

  for (const href of ADMIN_DECIDED.filter((path) => !UNMAPPED.has(path))) {
    it(`${href}: canOpenAdminHref matches the page guard for every role`, () => {
      expect(linkRow(href)).toEqual(PAGE_PATH_ACCESS[href])
      // A query string does not change the answer.
      expect(linkRow(`${href}?from=role-contract`)).toEqual(PAGE_PATH_ACCESS[href])
    })
  }

  // Known finding: canOpenAdminHref matches a prefix only when followed by "/" or "?", so a
  // "#fragment" turns a mapped page into an unknown one (every role may open it), or into the
  // parent's mapping ("/admin/outbound/unresolved#x" is judged as "/admin/outbound").
  it('known gap — a #fragment changes the answer for the listed hrefs only', () => {
    const fragmentGap = ADMIN_DECIDED.filter((href) => !UNMAPPED.has(href))
      .filter((href) => JSON.stringify(linkRow(`${href}#top`)) !== JSON.stringify(linkRow(href)))
    expect(fragmentGap).toEqual([...HREF_FRAGMENT_CHANGES_ANSWER])
  })

  // Known finding: canOpenAdminHref returns true for any path it does not map, so a link to
  // these pages is shown to roles that the page then redirects. Each entry must still be a real
  // gap: if the helper learns the page, the test fails until the entry is removed.
  for (const href of HREF_UNMAPPED_PAGE_DENIES) {
    it(`${href}: known gap — canOpenAdminHref allows every role, the page denies some`, () => {
      const allowAll = Object.fromEntries(ROLE_KEYS.map((role) => [role, true]))
      expect(linkRow(href)).toEqual(allowAll)
      const denied = ROLE_KEYS.filter((role) => !PAGE_PATH_ACCESS[href][role])
      expect(denied.length).toBeGreaterThan(0)
    })
  }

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
      expect(Object.values(linkRow(href)).every(Boolean), href).toBe(true)
    }
  })
})
