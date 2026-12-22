import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export const productionDirectionSql = readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261229000000_ediel_production_direction_and_consumption_link.sql'), 'utf8')
const constant = (name: string) => {
  const value = new RegExp(`${name} CONSTANT text:='([0-9a-f]{64})'`).exec(productionDirectionSql)?.[1]
  if (!value) throw Error(`migration_constant_missing:${name}`)
  return value
}
export const wireProjectionBefore = constant('predecessor'), wireProjectionAfter = constant('successor')
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** The scope function as it was before this migration, also when a later capture holds the new one. */
export function supplyScopeBeforeDirection(definition: string): string {
  const text = (name: string) => productionDirectionSql.split(`$${name}$`)[1]
  const previous = definition.replace(text('scope_new'), () => text('scope_old'))
  if (sha256(/\bAS (\$_?\$)([\s\S]*)\1/.exec(previous)?.[2] ?? '') !== constant('scope_before')) throw Error('supply_scope_predecessor_mismatch')
  return previous
}

/** A later schema capture holds the migrated function. Undo exactly the migration's own edits, so tests of
 * earlier migrations keep starting from the function those migrations were written for. */
export function wireProjectionBeforeDirection(definition: string): string {
  const body = /\bAS (\$_?\$)([\s\S]*)\1/.exec(definition)?.[2]
  if (body === undefined) throw Error('wire_projection_body_missing')
  if (sha256(body) !== wireProjectionAfter) return definition
  let previous = body
  const edits = [...productionDirectionSql.matchAll(/\$old(\d)\$([\s\S]*?)\$old\1\$,\$new\1\$([\s\S]*?)\$new\1\$/g)]
  for (const [, , before, after] of edits.reverse()) previous = previous.replace(after, () => before)
  if (sha256(previous) !== wireProjectionBefore) throw Error('wire_projection_predecessor_mismatch')
  return definition.replace(body, () => previous)
}
