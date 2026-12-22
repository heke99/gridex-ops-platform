import { normalizeEdielId, normalizeRole } from './normalizeActor'
import type { ActorRegistryRole, ParsedActorRegistryActor } from './types'

/** Owner decisions 2026-12-21 (R44.3): the actor import brings in grid owners,
 * electricity suppliers and balance responsible parties only. Every other
 * source row is skipped, counted
 * and listed; it is never a conflict. A row that also declares an included role
 * is imported with its included roles only. The skip deletes, moves or
 * deactivates nothing: the atomic owner never removes roles, identifiers or
 * routes and never marks an unseen actor missing. */
export const ACTOR_IMPORT_ROLE_SCOPE: readonly ActorRegistryRole[] = ['grid_owner', 'electricity_supplier', 'balance_responsible']
// The CSV path maps a balance responsible party to its own code.
const CSV_BALANCE_RESPONSIBLE = 'balance_responsible_party'
export const ACTOR_IMPORT_OUT_OF_SCOPE_LABEL = 'Utanför importens omfattning'
/** Marker for a row whose source declares no role code at all. */
export const ACTOR_IMPORT_NO_SOURCE_ROLE = '(ingen roll i källan)'
const LISTED = 1000

export type ActorImportScopeRow = {
  name: string
  edielId: string | null
  market: string | null
  /** Role codes exactly as the source declares them (XML), else the parsed roles. */
  sourceRoles: string[]
  /** Source codes the code maps to no known market role. Listed, never guessed. */
  unclearSourceRoles: string[]
  skippedRoles: string[]
}
export type ActorImportNarrowedRow = ActorImportScopeRow & { importedRoles: string[] }
export type ActorImportRoleScope = {
  label: string
  includedRoles: string[]
  sourceRecords: number
  inScope: number
  outOfScopeCount: number
  narrowedCount: number
  outOfScope: ActorImportScopeRow[]
  narrowed: ActorImportNarrowedRow[]
  unclearRoleCodes: Array<{ code: string; records: number }>
}

const isUnclear = (code: string) => normalizeRole(code) === 'other' && code !== CSV_BALANCE_RESPONSIBLE

// XML keeps the declared codes. TXT declares none (its roles are carried from
// the registry) and CSV keeps only its mapped role.
function sourceRolesOf(actor: ParsedActorRegistryActor): string[] {
  const original = Array.isArray(actor.raw?.originalRoles) ? actor.raw.originalRoles.filter((code): code is string => typeof code === 'string') : []
  return original.length ? original : actor.roles.filter(role => role !== 'other')
}

/** Pure role filter. Callers hold ambiguous secondary identifiers on the full
 * source first (holdAmbiguousSecondaryIdentifiers), so the decision about a
 * shared EIC/SvKId never depends on which claimant is in scope. */
export function applyActorImportRoleScope(actors: ParsedActorRegistryActor[]): { actors: ParsedActorRegistryActor[]; scope: ActorImportRoleScope } {
  const included = new Set<string>([...ACTOR_IMPORT_ROLE_SCOPE, CSV_BALANCE_RESPONSIBLE])
  const kept: ParsedActorRegistryActor[] = []
  const outOfScope: ActorImportScopeRow[] = []
  const narrowed: ActorImportNarrowedRow[] = []
  const unclear = new Map<string, number>()
  for (const actor of actors) {
    const sourceRoles = sourceRolesOf(actor)
    const unclearSourceRoles = sourceRoles.length ? sourceRoles.filter(isUnclear) : [ACTOR_IMPORT_NO_SOURCE_ROLE]
    for (const code of new Set(unclearSourceRoles)) unclear.set(code, (unclear.get(code) ?? 0) + 1)
    const importedRoles = actor.roles.filter(role => included.has(role))
    const skippedRoles = actor.roles.filter(role => !included.has(role))
    const row = { name: actor.name, edielId: normalizeEdielId(actor.edielId), market: actor.market ?? null, sourceRoles, unclearSourceRoles, skippedRoles }
    if (!importedRoles.length) { outOfScope.push(row); continue }
    if (skippedRoles.length) {
      narrowed.push({ ...row, importedRoles })
      kept.push({ ...actor, roles: importedRoles, raw: { ...actor.raw, importRoleScope: { includedRoles: [...ACTOR_IMPORT_ROLE_SCOPE], skippedRoles } } })
    } else kept.push(actor)
  }
  return {
    actors: kept,
    scope: {
      label: ACTOR_IMPORT_OUT_OF_SCOPE_LABEL, includedRoles: [...ACTOR_IMPORT_ROLE_SCOPE],
      sourceRecords: actors.length, inScope: kept.length, outOfScopeCount: outOfScope.length, narrowedCount: narrowed.length,
      outOfScope: outOfScope.slice(0, LISTED), narrowed: narrowed.slice(0, LISTED),
      unclearRoleCodes: [...unclear].map(([code, records]) => ({ code, records })).sort((a, b) => a.code.localeCompare(b.code)),
    },
  }
}
