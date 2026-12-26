import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { reviewedPredecessors } from './utiltsPersistenceCatalogFixture'

// 20270120678001 answers and stores one series at a time. Every patched owner is bound to its reviewed
// predecessor, the guard in the migration and the exact replacements in the committed, checksum-bound file.
const migration = '20270120678001_e66_answers_per_series.sql'
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
type Installed = { definition: string | null }

/** The new writer of one value. The old name keeps its arguments and calls it. */
export const valueMetering = 'gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)'

function patched(revision: string, signature: string, predecessor: string, installed: Installed | undefined) {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const own = literal(signature)
  const patches = [...source.matchAll(new RegExp(`\\(\\d+,'${own}',(?:(\\d+),)?\\s*\\$o\\$([\\s\\S]*?)\\$o\\$,\\s*\\$o\\$([\\s\\S]*?)\\$o\\$\\)`, 'g'))]
  const guards = [...source.matchAll(new RegExp(`'${own}'(?:,'|::regprocedure\\)<>')([0-9a-f]{32})'`, 'g'))].map(match => match[1])
  if (!patches.length && !guards.length) return { source, body: predecessor }
  const reviewed = reviewedPredecessors[migration]?.[signature]
  if (!reviewed) throw Error(`native_e66_predecessor_not_reviewed:${migration}:${signature}`)
  expect(guards, `${migration}:${signature}:guard`).toEqual([reviewed[0]])
  expect(createHash('sha256').update(predecessor).digest('hex'), `${migration}:${signature}:predecessor`).toBe(reviewed[1])
  const body = patches.reduce((text, [, hits, before, after]) => {
    // The name, arguments and language are outside the body. They are bound in the installed definition.
    if (!text.includes(before)) {
      expect(installed?.definition, `${migration}:${signature}:definition`).toContain(after)
      return text
    }
    expect(text.split(before), `${migration}:${signature}:anchor`).toHaveLength(Number(hits ?? 1) + 1)
    return text.replaceAll(before, () => after)
  }, predecessor)
  return { source, body }
}

/** The expected body. An owner whose work moved to a new function is now the call to it. */
export function committedSeriesAnswers(revision: string, signature: string, predecessor: string, installed: Installed | undefined) {
  const moved = signature.startsWith('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(')
  const { source, body } = moved ? { source: execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' }), body: '' }
    : patched(revision, signature, predecessor, installed)
  if (!moved) return body
  const wrapper = source.match(new RegExp(`^CREATE OR REPLACE FUNCTION ${literal(signature.split('(')[0])}\\([\\s\\S]*?AS \\$function\\$([\\s\\S]*?)\\$function\\$;`, 'm'))?.[1]
  if (!wrapper) throw Error('native_e66_value_writer_source_chain_conflict')
  return wrapper
}

/** The body of the new writer: the old body with the declared replacements. */
export function committedValueMeteringBody(revision: string, scoped: string, predecessor: string, installed: Installed) {
  return patched(revision, scoped, predecessor, installed).body
}
