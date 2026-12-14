import { describe, expect, it } from 'vitest'
import { API_MODULES, integrationPermissionGroupsByModule, moduleForPermissionGroup } from '@/lib/integrations/apiModules'
import { INTEGRATION_API_PERMISSION_GROUPS } from '@/lib/integrations/apiClientScopes'

const ALL_GROUP_KEYS = INTEGRATION_API_PERMISSION_GROUPS.map((group) => group.groupKey)

describe('API module catalog', () => {
  it('places every permission group in exactly one module and names no unknown group', () => {
    const listed = API_MODULES.flatMap((module) => module.groupKeys)
    expect([...listed].sort()).toEqual([...ALL_GROUP_KEYS].sort())
    expect(new Set(listed).size).toBe(listed.length)
    for (const key of ALL_GROUP_KEYS) expect(moduleForPermissionGroup(key)).not.toBeNull()
  })

  it('defaults website, portal and events on and every other module off', () => {
    expect(API_MODULES.filter((module) => module.recommendedDefault).map((module) => module.moduleKey))
      .toEqual(['website', 'customer_portal', 'events'])
  })

  it('keeps group defaults consistent with their module default', () => {
    for (const group of INTEGRATION_API_PERMISSION_GROUPS) {
      expect(group.recommendedDefault, group.groupKey).toBe(moduleForPermissionGroup(group.groupKey)?.recommendedDefault)
    }
  })

  it('lists every integration group once when grouped by module', () => {
    const grouped = integrationPermissionGroupsByModule().flatMap((entry) => entry.groups.map((group) => group.groupKey))
    expect([...grouped].sort()).toEqual(INTEGRATION_API_PERMISSION_GROUPS.map((group) => group.groupKey).sort())
  })
})
