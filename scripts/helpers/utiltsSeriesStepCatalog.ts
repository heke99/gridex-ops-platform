import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { expect } from 'vitest'

// Large E66 files. Each migration declares the predecessor hash of every function that it patches, and
// the exact replacements. The expected text is read from the committed, checksum-bound files.
const migrations = ['20270120673101_e66_checks_before_lock.sql', '20270120678001_e66_answers_per_series.sql']
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
type Installed = { source: string; definition: string | null }
type Step = { migration: string; hash?: string; patches: { hits: number; before: string; after: string }[]; replaced?: string; settings: [string, string][] }

/** The new writer of one value. The old name keeps its arguments and calls it. */
export const valueMetering = 'gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],boolean,bytea)'

const seriesSteps = (revision: string, signature: string): Step[] => migrations.map(migration => {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const own = literal(signature), name = literal(signature.split('(')[0])
  const patches = [...source.matchAll(new RegExp(`\\((?:\\d+,)?'${own}',(?:(\\d+),)?\\s*\\$o\\$([\\s\\S]*?)\\$o\\$,\\s*\\$o\\$([\\s\\S]*?)\\$o\\$\\)`, 'g'))]
    .map(([, hits, before, after]) => ({ hits: Number(hits ?? 1), before, after }))
  const hash = source.match(new RegExp(`'${own}'(?:,'|::regprocedure\\)<>')([0-9a-f]{32})'`))?.[1]
  if (patches.length && !hash) throw Error('native_e66_series_step_source_chain_conflict')
  return {
    migration, hash, patches,
    replaced: source.match(new RegExp(`^CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?AS \\$function\\$([\\s\\S]*?)\\$function\\$;`, 'm'))?.[1],
    settings: [...source.matchAll(new RegExp(`^ALTER FUNCTION ${own} SET (\\w+) TO '([^']+)';`, 'gm'))].map(([, key, value]) => [key, value]),
  }
})

/** Replacements outside the body, such as the language, are looked for in the installed definition instead. */
export function committedSeriesSteps(revision: string, signature: string, predecessor: string, installed?: Installed, config: string[] = []) {
  let body = predecessor
  const settings = [...config]
  for (const { migration, hash, patches, replaced, settings: changed } of seriesSteps(revision, signature)) {
    if (patches.length) expect(createHash('md5').update(body).digest('hex'), `${migration}:${signature}:predecessor`).toBe(hash)
    for (const { hits, before, after } of patches) {
      if (!body.includes(before)) {
        expect(installed?.definition, `${migration}:${signature}:definition`).toContain(after)
        continue
      }
      expect(body.split(before), `${migration}:${signature}:anchor`).toHaveLength(hits + 1)
      body = body.replaceAll(before, () => after)
    }
    if (replaced !== undefined) body = replaced
    for (const [key, value] of changed) {
      const at = settings.findIndex(setting => setting.startsWith(`${key}=`))
      settings.splice(at < 0 ? settings.length : at, at < 0 ? 0 : 1, `${key}=${value}`)
    }
  }
  return { body, config: settings }
}

/** The body of the new writer: the old body with the same replacements, before the old name became a call to it. */
export function committedValueMeteringBody(revision: string, scoped: string, predecessor: string, installed: Installed) {
  let body = predecessor
  for (const { patches } of seriesSteps(revision, scoped)) for (const { hits, before, after } of patches) {
    if (!body.includes(before)) { expect(installed.definition, `${valueMetering}:definition`).toContain(after); continue }
    expect(body.split(before), `${valueMetering}:anchor`).toHaveLength(hits + 1)
    body = body.replaceAll(before, () => after)
  }
  return body
}
