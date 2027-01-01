// Rebuilds the exact pre-PR972 body of public.gridex_publish_contract_channel
// (prosrc e06f4b77...) from the genuine supabase/schema.sql capture, which
// already contains 20261202060900 (PR972, -> 75f75427...) and 20261202061000
// (PR998, -> 07d53d27...) plus 20270120680563. The anchor/patch literals are read
// from the unchanged migration files and reversed in reverse order; every patch
// must occur exactly once and every intermediate body must hash to the pin the
// forward itself guards, so any drift fails instead of producing a near match.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const PUBLISH_PRE_PR972_HASH = 'e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47'
export const PUBLISH_PR972_HASH = '75f75427fb307446b46ab34c8de5dc84f4fa552ba8f50ed8ba780e5d9c8cfb77'
export const PUBLISH_PR998_HASH = '07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049'

const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

function quoted(sql: string, tag: string): string[] {
  const parts = sql.split('$' + tag + '$')
  const values: string[] = []
  for (let i = 1; i < parts.length; i += 2) values.push(parts[i])
  return values
}

function reverseOnce(text: string, patch: string, anchor: string, label: string): string {
  if (text.split(patch).length !== 2) throw new Error(`predecessor patch ${label} must occur exactly once`)
  return text.replace(patch, () => anchor)
}

function bodyOf(definition: string): string {
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(definition)
  if (!delimiter) throw new Error('publish definition delimiter missing')
  const start = delimiter.index + delimiter[0].length
  return definition.slice(start, definition.indexOf(delimiter[1] + ';', start))
}

// Bara de tre fälten för uppsägning i dagar tillkom mellan schemaexporterna.
// Kontrollera hela definitionen inklusive signatur och inställningar mot
// supabase/schema.sql vid 49632e12360416e1f9b149ce4757bdc24fd4dac5.
function beforeNoticeDays(definition: string, root: string): string {
  const migration = readFileSync(`${root}/supabase/migrations/20270120680563_offer_notice_days.sql`, 'utf8')
  const target = "SELECT pg_temp.notice_days_patch('public.gridex_publish_contract_channel(uuid, uuid, text, uuid)',"
  const changes = migration.split(target).slice(1)
  if (changes.length !== 3) throw new Error('expected three channel publisher notice changes')
  let restored = definition
  for (const change of changes.reverse()) {
    const statement = change.split(';', 1)[0]
    const [anchor] = quoted(statement, 'old')
    const [patch] = quoted(statement, 'new')
    if (!anchor || !patch) throw new Error('missing channel publisher notice literal')
    restored = reverseOnce(restored, patch, anchor, '680563:' + anchor)
  }
  if (sha(restored) !== 'bf0355d8b91751d88a17385866cea43efd00de2dd74c722c5f039570054b48a6') {
    throw new Error('rebuilt publish definition differs from schema 49632e123')
  }
  return restored
}

/** Takes the captured CREATE FUNCTION text and returns the same text with the pre-PR972 body. */
export function rebuildPublishPrePr972(definition: string, root = '.'): string {
  const capturedDefinition = beforeNoticeDays(definition, root)
  const captured = bodyOf(capturedDefinition)
  if (sha(captured) !== PUBLISH_PR998_HASH) throw new Error('captured publish body is not the PR998 post-image')
  const pr998 = readFileSync(`${root}/supabase/migrations/20261202061000_channel_reuse_requires_qualified_publication_graph.sql`, 'utf8')
  const [declAnchor, declPatch] = quoted(pr998, 'decl')
  const [gateAnchor, gatePatch] = quoted(pr998, 'gate')
  let body = reverseOnce(captured, gatePatch, gateAnchor, 'pr998:gate')
  body = reverseOnce(body, declPatch, declAnchor, 'pr998:decl')
  if (sha(body) !== PUBLISH_PR972_HASH) throw new Error('rebuilt publish body is not the PR972 post-image')
  const pr972 = readFileSync(`${root}/supabase/migrations/20261202060900_channel_publish_reuses_internal_published_version.sql`, 'utf8')
  for (let i = 5; i >= 0; i--) {
    const [anchor] = quoted(pr972, 'a' + i)
    const [patch] = quoted(pr972, 'p' + i)
    if (anchor === undefined || patch === undefined) throw new Error(`pr972 literal ${i} missing`)
    body = reverseOnce(body, patch, anchor, 'pr972:' + i)
  }
  if (sha(body) !== PUBLISH_PRE_PR972_HASH) throw new Error('rebuilt publish body is not the pre-PR972 predecessor')
  return capturedDefinition.replace(captured, () => body)
}
