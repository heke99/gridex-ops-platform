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

function declared(revision: string, signature: string) {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const own = literal(signature)
  const patches = [...source.matchAll(new RegExp(`\\(\\d+,'${own}',(?:(\\d+),)?\\s*\\$o\\$([\\s\\S]*?)\\$o\\$,\\s*\\$o\\$([\\s\\S]*?)\\$o\\$\\)`, 'g'))]
  const guards = [...source.matchAll(new RegExp(`'${own}'(?:,'|::regprocedure\\)<>')([0-9a-f]{32})'`, 'g'))].map(match => match[1])
  if (!patches.length && !guards.length) return { source, patches: [], expectPredecessor: () => undefined }
  const reviewed = reviewedPredecessors[migration]?.[signature]
  if (!reviewed) throw Error(`native_e66_predecessor_not_reviewed:${migration}:${signature}`)
  expect(guards, `${migration}:${signature}:guard`).toEqual([reviewed[0]])
  return {
    source, patches: patches.map(([, hits, before, after]) => ({ hits: Number(hits ?? 1), before, after })),
    expectPredecessor: (body: string) => expect(createHash('sha256').update(body).digest('hex'), `${migration}:${signature}:predecessor`).toBe(reviewed[1]),
  }
}

// A replacement can include the delimiters of the body, as in the installed definition.
const edge = '$function$'
const framed = (body: string) => `AS ${edge}${body}${edge}\n`
const unframed = (text: string) => text.slice(text.indexOf(edge) + edge.length, text.lastIndexOf(edge))

function patched(revision: string, signature: string, predecessor: string, installed: Installed | undefined) {
  const { source, patches, expectPredecessor } = declared(revision, signature)
  expectPredecessor(predecessor)
  const text = patches.reduce((text, { hits, before, after }) => {
    // The name, arguments and language are outside the body. They are bound in the installed definition.
    if (!text.includes(before)) {
      expect(installed?.definition, `${migration}:${signature}:definition`).toContain(after)
      return text
    }
    expect(text.split(before), `${migration}:${signature}:anchor`).toHaveLength(hits + 1)
    return text.replaceAll(before, () => after)
  }, framed(predecessor))
  return { source, body: unframed(text) }
}

/** The body before this migration, read back from the installed one. The reviewed hash decides whether it is right. */
export function seriesAnswersPredecessor(revision: string, signature: string, installed: string) {
  const { patches, expectPredecessor } = declared(revision, signature)
  const body = unframed(patches.reduceRight((text, { before, after }) => text.replaceAll(after, () => before), framed(installed)))
  expectPredecessor(body)
  return body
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

// These migrations change owners in place after the series answers. The checksum-bound files declare every exact replacement.
const laterMigrations = ['20270120679320_e66_review_saved_with_decision.sql', '20270120679322_e66_changed_quality_is_a_correction.sql',
  '20270120679323_e66_correction_after_customer_change.sql', '20270120680262_ediel_e66_reply_between_turns.sql',
  '20270120680263_e66_value_lookup_by_key.sql']
// This migration states the whole body again after the exact replacements above.
const rewrittenOwners = [
  ['gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)', '20270120680623_e66_quality_reply_due.sql'],
  ['gridex_e66_intake.stuck_reply_v1(uuid,uuid,text,text)', '20270120680623_e66_quality_reply_due.sql'],
] as const
const quoted = (text: string | undefined) => text?.replaceAll("''", "'")

/** The expected body after the migrations above. Every other function is returned unchanged. */
export function committedLaterE66Body(revision: string, signature: string, baseBody: string) {
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const later = laterMigrations.reduce((body, file) => {
    const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${file}`], { encoding: 'utf8' })
    expect(createHash('sha256').update(source).digest('hex'), file).toBe(manifest.files[file])
    const blocks = source.split(`'${signature}'`).slice(1)
    return blocks.reduce((text, block) => {
      const [, oldText, newText] = block.match(/\bold_text text:='((?:[^']|'')*)';\s*new_text text:='((?:[^']|'')*)';/) ?? []
      const [, before, after] = oldText && newText ? ['', quoted(oldText), quoted(newText)]
        : block.match(/^[^$]*(?:[\s\S]*?constant text:=)?\$a\$([\s\S]*?)\$a\$[\s\S]*?\$b\$([\s\S]*?)\$b\$/) ?? []
      if (!before || !after) throw Error(`native_e66_later_source_chain_conflict:${file}:${signature}`)
      expect(text.split(before), `${file}:${signature}:anchor`).toHaveLength(2)
      return text.replace(before, () => after)
    }, body)
  }, baseBody)
  return rewrittenOwners.reduce((body, [owner, file]) => {
    if (owner !== signature) return body
    const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${file}`], { encoding: 'utf8' })
    expect(createHash('sha256').update(source).digest('hex'), file).toBe(manifest.files[file])
    // The migration itself accepts only reviewed predecessors. The body from the chain above must be one of them.
    expect(source, `${file}:${signature}:predecessor`).toContain(`'${createHash('sha256').update(body).digest('hex')}'`)
    const next = source.match(new RegExp(`^CREATE OR REPLACE FUNCTION ${literal(signature.split('(')[0])}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`, 'm'))?.[1]
    if (!next) throw Error(`native_e66_rewritten_source_chain_conflict:${file}:${signature}`)
    return next
  }, later)
}
