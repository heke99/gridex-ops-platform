import { readFileSync } from 'node:fs'
import path from 'node:path'

const FILE = '20270120602000_ediel_prodat_receive_every_subtype.sql'

/** The text values of one statement, from `from` up to the semicolon that ends it. */
function literals(sql: string, from: number): string[] {
  const token = /'((?:[^']|'')*)'|(\$\w*\$)([\s\S]*?)\2|;/g
  token.lastIndex = from
  const values: string[] = []
  for (let match = token.exec(sql); match; match = token.exec(sql)) {
    if (match[0] === ';') return values
    values.push(match[2] === undefined ? match[1].replaceAll("''", "'") : match[3])
  }
  throw Error('receive_every_subtype_statement_open')
}

/** Undoes exactly the edits 20270120602000 made to one function, so a test of an earlier migration starts from the
 * function that migration was written for. A capture without the edits is returned as it is. The caller checks the hash. */
export function beforeReceiveEverySubtype(definition: string, name: string): string {
  const sql = readFileSync(path.join(process.cwd(), 'supabase', 'migrations', FILE), 'utf8')
  const edits: [string, string][] = []
  for (const call of sql.matchAll(/^SELECT pg_temp\.(?:swap|variant)_v1\('([\w.]+)\(/gm)) {
    if (call[1] !== name) continue
    const [, ...texts] = literals(sql, call.index)
    if (!texts.length || texts.length % 2) throw Error(`receive_every_subtype_edits_odd:${name}`)
    for (let index = 0; index < texts.length; index += 2) edits.push([texts[index], texts[index + 1]])
  }
  if (!edits.length) throw Error(`receive_every_subtype_edits_missing:${name}`)
  if (edits.every(([, after]) => !definition.includes(after))) return definition
  return edits.reverse().reduce((text, [before, after]) => {
    if (text.split(after).length !== 2) throw Error(`receive_every_subtype_edit_not_found_once:${name}`)
    return text.replace(after, () => before)
  }, definition)
}
