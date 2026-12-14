import { INTEGRATION_API_PERMISSION_GROUPS } from './apiClientScopes'
import { API_MODULES } from './apiModules'

/**
 * Per-company API module off switch. A platform admin turns a module off by
 * storing company_capabilities(capability_code = 'api_module_<key>',
 * enabled = false). Without such a row the module stays on, so existing
 * companies keep working. A key's scopes still decide what it may do inside
 * the modules that are on.
 */
export const API_MODULE_CAPABILITY_PREFIX = 'api_module_'

export function apiModuleCapabilityCode(moduleKey: string): string {
  return `${API_MODULE_CAPABILITY_PREFIX}${moduleKey}`
}

type Expand = (scopes: string[]) => Set<string>

/** Every scope a module's groups grant, including bundle expansions such as customer_portal.read. */
export function scopeModuleIndex(expand: Expand): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>()
  for (const apiModule of API_MODULES) {
    for (const group of INTEGRATION_API_PERMISSION_GROUPS.filter((candidate) => apiModule.groupKeys.includes(candidate.groupKey))) {
      for (const scope of expand(group.scopes)) {
        const modules = index.get(scope) ?? new Set<string>()
        modules.add(apiModule.moduleKey)
        index.set(scope, modules)
      }
    }
  }
  return index
}

/** The modules a request touches; empty when no required scope belongs to a module. */
export function modulesForRequirement(index: Map<string, Set<string>>, required: { requiredAll: string[]; requiredAny: string[] }): Set<string> {
  const modules = new Set<string>()
  for (const scope of [...required.requiredAll, ...required.requiredAny]) {
    for (const moduleKey of index.get(scope) ?? []) modules.add(moduleKey)
  }
  return modules
}

/**
 * Returns the disabled module that blocks the request, or null.
 * - Every all-of scope needs at least one of its modules on.
 * - Any-of passes when one alternative that the client holds has a module on.
 * A scope that belongs to no module is never blocked here.
 */
export function blockingApiModule(input: {
  index: Map<string, Set<string>>
  requiredAll: string[]
  requiredAny: string[]
  clientScopes: Set<string>
  disabledModules: Set<string>
}): string | null {
  const blockedBy = (scope: string): string | null => {
    const modules = [...(input.index.get(scope) ?? [])]
    if (modules.length === 0 || modules.some((moduleKey) => !input.disabledModules.has(moduleKey))) return null
    return modules[0]
  }
  for (const scope of input.requiredAll) {
    const blocking = blockedBy(scope)
    if (blocking) return blocking
  }
  if (input.requiredAny.length > 0) {
    const wildcard = input.clientScopes.has('*')
    const held = input.requiredAny.filter((scope) => wildcard || input.clientScopes.has(scope))
    const candidates = held.length > 0 ? held : input.requiredAny
    const blocked = candidates.map(blockedBy)
    if (blocked.every(Boolean)) return blocked[0]
  }
  return null
}
