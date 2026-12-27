import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { reviewedPredecessors } from './utiltsPersistenceCatalogFixture'

// Shared by the UTILTS native consumption suite: checksum-bound committed
// migration bodies and the installed persistence catalog receipt shape.
export function committedPersistenceBody(revision: string, migration: string, functionName: string,
  manifestName = 'migration-history-manifest.json') {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/${manifestName}`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  // This extracts one specifically named, checksum-bound migration body. It
  // never treats a search of the installed catalog as dependency proof.
  const escapedName = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headers = [...source.matchAll(new RegExp(`\\bcreate\\s+(?:or\\s+replace\\s+)?function\\s+${escapedName}\\s*\\(`, 'gi'))]
  expect(headers, `${migration}:${functionName}`).toHaveLength(1)
  const afterHeader = source.slice(headers[0].index)
  const delimiter = afterHeader.match(/\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/)
  expect(delimiter, `${migration}:${functionName}:body delimiter`).not.toBeNull()
  const bodyStart = delimiter!.index! + delimiter![0].length
  const bodyEnd = afterHeader.indexOf(delimiter![0], bodyStart)
  expect(bodyEnd, `${migration}:${functionName}:body end`).toBeGreaterThan(bodyStart)
  return { body: afterHeader.slice(bodyStart, bodyEnd), migrationHash: createHash('sha256').update(source).digest('hex') }
}

// A later checksum-bound migration may rewrite a body by exact needle/replace
// pairs (each needle must occur exactly once, as the migration itself enforces).
// The expected installed body is the committed base body with those same pairs.
export function committedPatchedBody(revision: string, base: { body: string; migrationHash: string }, migration: string, block: string) {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const tag = `$${block}$`
  const start = source.indexOf(tag)
  const end = source.indexOf(tag, start + tag.length)
  expect(start >= 0 && end > start, `${migration}:${block}`).toBe(true)
  const pairs = [...source.slice(start, end).matchAll(/ARRAY\[\$n\$([\s\S]*?)\$n\$,\$n\$([\s\S]*?)\$n\$\]/g)]
  expect(pairs.length, `${migration}:${block}:pairs`).toBeGreaterThan(0)
  let body = base.body
  for (const [, needle, replacement] of pairs) {
    expect(body.split(needle).length - 1, `${migration}:${block}:needle`).toBe(1)
    body = body.replace(needle, () => replacement)
  }
  return { body, migrationHash: createHash('sha256').update(source).digest('hex') }
}

function sc046ExpectedWrapperBody(baseBody: string, migrationSource: string): string {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex')
  if (hash(migrationSource) !== '84602eca793c51180d838679e8019001bc0e9f1d82e2e6e8861ca2d404de5b34') {
    throw Error('native_sc046_migration_checksum_conflict')
  }
  if (hash(baseBody) !== 'd1072ccfd2c9ed9d7edd8e4bf780c0809bb4d904fe61a579be5239dfa6f220b1') {
    throw Error('native_sc046_predecessor_conflict')
  }
  const block = (name: 'declarations' | 'classification') => {
    const start = `${name} text := $${name}$`, end = `$${name}$;`
    if (migrationSource.split(start).length !== 2 || migrationSource.split(end).length !== 2) {
      throw Error('native_sc046_block_conflict')
    }
    const at = migrationSource.indexOf(start) + start.length, stop = migrationSource.indexOf(end, at)
    if (stop < at) throw Error('native_sc046_block_conflict')
    return migrationSource.slice(at, stop)
  }
  const declarationAnchor = 'DECLARE source public.ediel_messages%rowtype;result jsonb;'
  const returnAnchor = ' -- The preserved owner may wait on its source/advisory locks.'
  const declarations = block('declarations'), classification = block('classification')
  if (baseBody.split(declarationAnchor).length !== 2 || baseBody.split(returnAnchor).length !== 2 || baseBody.includes('sc046_')) {
    throw Error('native_sc046_anchor_conflict')
  }
  // Callback replacements keep every literal $ inside the PL/pgSQL untouched.
  const body = baseBody.replace(declarationAnchor, () => declarationAnchor + declarations)
    .replace(returnAnchor, () => classification + returnAnchor)
  const inverse = body.replace(declarationAnchor + declarations, () => declarationAnchor).replace(classification, () => '')
  if (inverse !== baseBody || inverse.replace(declarationAnchor, () => declarationAnchor + declarations)
    .replace(returnAnchor, () => classification + returnAnchor) !== body) throw Error('native_sc046_inverse_conflict')
  return body
}
export function committedSc046ReturnStateBody(revision: string, base: { body: string; migrationHash: string }) {
  const migration = '20261013141048_ediel_sc046_persistence_return_state_cb17b044.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])
  return { body: sc046ExpectedWrapperBody(base.body, source), migrationHash }
}
export function committedDurableE66WrapperBody(revision: string, predecessorBody: string) {
  const migration = '20261123203100_install_durable_e66_work_and_cutover.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])
  const owners = [...source.matchAll(/DO \$migration\$([\s\S]*?)END\n\$migration\$;/g)]
    .map(match => match[1])
    .filter(block => block.includes("owned_signature constant text := 'FUNCTION gridex_e66_intake.persist_owned_utilts_v1('"))
  expect(owners, migration).toHaveLength(1)
  const predecessorHash = owners[0].match(/md5\(original\.prosrc\) IS DISTINCT FROM '([0-9a-f]{32})'/)?.[1]
  expect(createHash('md5').update(predecessorBody).digest('hex'), 'durable cutover predecessor').toBe(predecessorHash)
  const bodies = [...owners[0].matchAll(/public_body constant text := \$body\$([\s\S]*?)\$body\$;/g)]
  expect(bodies, migration).toHaveLength(1)
  return { migration, migrationHash, body: bodies[0][1] }
}
export function committedSg11E66WrapperBody(revision: string, baseBody: string) {
  const migration = '20261124152200_hold_e66_sg11_timestamp_for_review.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])

  const owner = "owner:='public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)'::regprocedure;"
  const owners = [...source.matchAll(/DO \$owners\$([\s\S]*?)\$owners\$;/g)]
  expect(owners, migration).toHaveLength(1)
  const blocks = owners[0][1].split(owner)
  expect(blocks, `${migration}:public wrapper`).toHaveLength(2)
  const block = blocks[1].split("\n owner:=")[0]
  const guardHash = block.match(/encode\(sha256\(convert_to\(body,'UTF8'\)\),'hex'\)<>'([0-9a-f]{64})'/)?.[1]
  const prefix = block.match(/prefix:='([^']+)';/)?.[1]
  const transition = block.match(/transition:=\$write\$([\s\S]+?)\$write\$;/)?.[1]
  if (!guardHash || !prefix || !transition
    || !block.includes('EXECUTE replace(definition,body,replace(body,prefix,transition||prefix));')) {
    throw Error('native_e66_sg11_wrapper_source_chain_conflict')
  }
  expect(createHash('sha256').update(baseBody).digest('hex'), `${migration}:predecessor`).toBe(guardHash)
  expect(baseBody.split(prefix), `${migration}:replacement anchor`).toHaveLength(2)
  return { migration, migrationHash, body: baseBody.replace(prefix, () => transition + prefix) }
}
export function committedMixedE66SealBody(revision: string, baseBody: string) {
  const migration = '20261125100114_bound_mixed_e66_e73_coverage_revalidation.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])

  const target = "target regprocedure:='gridex_e66_intake.seal_mixed_billing_multisource_coverage_v1(uuid,uuid,uuid)';"
  const patches = [...source.matchAll(/DO \$patch\$([\s\S]*?)\$patch\$;/g)].map(match => match[1])
    .filter(block => block.includes(target))
  expect(patches, migration).toHaveLength(1)
  const block = patches[0]
  const guardHash = block.match(/encode\(sha256\(convert_to\(original\.prosrc,'UTF8'\)\),'hex'\) <> '([0-9a-f]{64})'/)?.[1]
  const previous = block.match(/previous constant text:=\$previous\$([\s\S]+?)\$previous\$;/)?.[1]
  const replacement = block.match(/replacement constant text:=\$replacement\$([\s\S]+?)\$replacement\$;/)?.[1]
  if (!guardHash || !previous || !replacement || !block.includes('changed:=replace(original.prosrc,previous,replacement);')) {
    throw Error('native_mixed_e66_seal_source_chain_conflict')
  }
  expect(createHash('sha256').update(baseBody).digest('hex'), `${migration}:predecessor`).toBe(guardHash)
  expect(baseBody.split(previous), `${migration}:replacement anchor`).toHaveLength(2)
  return baseBody.replace(previous, () => replacement)
}
// The stepwise point delivery lets a late older version through the mixed qualification owner. The
// expected body is the predecessor with the one replacement that the checksum-bound migration declares.
export function committedPointDeliveryMixedBody(revision: string, baseBody: string) {
  const migration = '20270120646001_e66_point_delivery.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const blocks = source.split("target:='").filter(block => block.startsWith('gridex_e66_intake.commit_mixed_qualification_v1('))
  expect(blocks, migration).toHaveLength(1)
  const guardHash = blocks[0].match(/IF md5\(body\)<>'([0-9a-f]{32})'/)?.[1]
  const anchor = blocks[0].match(/anchor:='((?:[^']|'')+)';/)?.[1].replaceAll("''", "'")
  const replacement = blocks[0].match(/EXECUTE replace\(def,body,replace\(body,anchor,'((?:[^']|'')+)'\)\);/)?.[1].replaceAll("''", "'")
  if (!guardHash || !anchor || !replacement) throw Error('native_e66_point_delivery_source_chain_conflict')
  expect(createHash('md5').update(baseBody).digest('hex'), `${migration}:predecessor`).toBe(guardHash)
  expect(baseBody.split(anchor), `${migration}:replacement anchor`).toHaveLength(2)
  return baseBody.replace(anchor, () => replacement)
}
// A stepwise source that answers one own request passes the private owners. The migration declares
// the predecessor hash and every replacement. The hash binds the full text before the patch.
export function committedPointRequestPatch(revision: string, signature: string) {
  const migration = '20270120652001_e66_request_point_delivery.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const blocks = source.split(`('${signature}',`)
  expect(blocks, `${migration}:${signature}`).toHaveLength(2)
  const [, guardHash, list] = blocks[1].match(/^'([0-9a-f]{32})',ARRAY\[([\s\S]*?\])\]\)/) ?? []
  const pairs = [...(list ?? '').matchAll(/\['((?:[^']|'')+)',\s*'((?:[^']|'')+)'\]/g)]
    .map(([, before, after]) => [before.replaceAll("''", "'"), after.replaceAll("''", "'")] as const)
  if (!guardHash || !pairs.length) throw Error('native_e66_point_request_source_chain_conflict')
  const swap = (body: string, from: 0 | 1) => pairs.reduce((text, pair) => {
    expect(text.split(pair[from]), `${migration}:${signature}:anchor`).toHaveLength(2)
    return text.replace(pair[from], () => pair[from ? 0 : 1])
  }, body)
  const bound = (body: string) => {
    expect(createHash('md5').update(body).digest('hex'), `${migration}:${signature}:predecessor`).toBe(guardHash)
    return body
  }
  return { apply: (body: string) => swap(bound(body), 0), predecessor: (body: string) => bound(swap(body, 1)) }
}
// The request owner after the stepwise patch above accounts for the hours that a newer file owns.
export function committedReplacedHourPatch(revision: string, signature: string) {
  const migration = '20270120653001_e66_stuck_delivery_decisions.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const blocks = source.split(`('${signature}',`)
  expect(blocks, `${migration}:${signature}`).toHaveLength(2)
  const [, guardHash, before, after] = blocks[1].match(/^'([0-9a-f]{32})',\s*'((?:[^']|'')+)',\s*'((?:[^']|'')+)'\)/) ?? []
  if (!guardHash || !before || !after) throw Error('native_e66_replaced_hour_source_chain_conflict')
  const swap = (body: string, from: string, to: string) => {
    expect(body.split(from), `${migration}:${signature}:anchor`).toHaveLength(2)
    return body.replace(from, () => to)
  }
  return { predecessor: (body: string) => {
    const restored = swap(body, after.replaceAll("''", "'"), before.replaceAll("''", "'"))
    expect(createHash('md5').update(restored).digest('hex'), `${migration}:${signature}:predecessor`).toBe(guardHash)
    return restored
  } }
}
// A file where only some series are accepted passes the owners. The migration declares the
// predecessor hash and the exact replacement.
export function committedSeriesOutcomePatch(revision: string, signature: string) {
  const migration = '20270120654001_e66_series_outcomes.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const blocks = source.replaceAll(',public.ediel_messages,', ',ediel_messages,').split(`('${signature}',`)
  expect(blocks, `${migration}:${signature}`).toHaveLength(2)
  const [, guardHash, before, after] = blocks[1].match(/^'([0-9a-f]{32})',\s*'((?:[^']|'')+)',\s*'((?:[^']|'')+)'\)/) ?? []
  if (!guardHash || !before || !after) throw Error('native_e66_series_outcome_source_chain_conflict')
  const swap = (body: string, from: string, to: string) => {
    expect(body.split(from), `${migration}:${signature}:anchor`).toHaveLength(2)
    return body.replace(from, () => to)
  }
  const [anchor, replacement] = [before, after].map(text => text.replaceAll("''", "'"))
  const bound = (body: string) => {
    expect(createHash('md5').update(body).digest('hex'), `${migration}:${signature}:predecessor`).toBe(guardHash)
    return body
  }
  return { apply: (body: string) => swap(bound(body), anchor, replacement), predecessor: (body: string) => bound(swap(body, replacement, anchor)) }
}
// A newer file for another period replaces the hour. The migration declares the predecessor hash
// and every replacement in order.
export function committedOtherPeriodMeterBody(revision: string, signature: string, baseBody: string) {
  const migration = '20270120653101_e66_newer_file_other_period.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const patches = source.split(`('${signature}',`).slice(1).map(block =>
    block.match(/^(?:'([0-9a-f]{32})'|NULL),\s*'((?:[^']|'')+)',\s*'((?:[^']|'')+)'\)/) ?? [])
  if (patches.length !== 4 || !patches[0][1] || patches.some(patch => !patch[2] || !patch[3])) throw Error('native_e66_other_period_source_chain_conflict')
  expect(createHash('md5').update(baseBody).digest('hex'), `${migration}:predecessor`).toBe(patches[0][1])
  return patches.reduce((body, [, , before, after]) => {
    const anchor = before.replaceAll("''", "'")
    expect(body.split(anchor), `${migration}:replacement anchor`).toHaveLength(2)
    return body.replace(anchor, () => after.replaceAll("''", "'"))
  }, baseBody)
}
// The migration that answers our own request after an unrequested file patches owners in place. It
// declares the hit count and the exact replacement. Every other function is returned unchanged.
export function committedUnrequestedFilePatch(revision: string, signature: string) {
  const migration = '20270120653201_e66_reply_after_unrequested_file.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const patches = source.split(`('${signature}',`).slice(1).map(block => {
    const [, count, before, after] = block.match(/^(\d+),\s*'((?:[^']|'')+)',\s*'((?:[^']|'')+)'\)/) ?? []
    if (!count || !before || !after) throw Error('native_e66_unrequested_file_source_chain_conflict')
    return { count: Number(count), before: before.replaceAll("''", "'"), after: after.replaceAll("''", "'") }
  })
  const swap = (body: string, from: string, to: string, count: number) => {
    expect(body.split(from), `${migration}:${signature}:anchor`).toHaveLength(count + 1)
    return body.replaceAll(from, () => to)
  }
  return {
    apply: (body: string) => patches.reduce((text, patch) => swap(text, patch.before, patch.after, patch.count), body),
    predecessor: (body: string) => patches.reduceRight((text, patch) => swap(text, patch.after, patch.before, patch.count), body),
  }
}
// The replies of waiting series patch owners in place. The migration declares the predecessor hash and
// the exact replacement. Every other function is returned unchanged.
export function committedWaitingReplyBody(revision: string, signature: string, baseBody: string) {
  return ['20270120654101_e66_reply_before_use.sql', '20270120672101_e66_older_file_after_decisions.sql', '20270120676401_e66_product_not_assigned.sql']
    .reduce((body, migration) => committedDeclaredBody(revision, migration, signature, body), baseBody)
}
/** The body must be the reviewed predecessor of a migration that patches it in place, and the migration must still guard that same body. */
function expectReviewedPredecessor(migration: string, signature: string, guard: string, body: string) {
  const reviewed = reviewedPredecessors[migration]?.[signature]
  if (!reviewed) throw Error(`native_e66_predecessor_not_reviewed:${migration}:${signature}`)
  expect(guard, `${migration}:${signature}:guard`).toBe(reviewed[0])
  expect(createHash('sha256').update(body).digest('hex'), `${migration}:${signature}:predecessor`).toBe(reviewed[1])
}
function committedDeclaredBody(revision: string, migration: string, signature: string, baseBody: string) {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const patches = source.replaceAll(',public.meter_reading_series,', ',meter_reading_series,').split(`('${signature}',`).slice(1).map(block =>
    block.match(/^(?:'([0-9a-f]{32})'|NULL),\s*'((?:[^']|'')+)',\s*'((?:[^']|'')+)'\)/) ?? [])
  if (!patches.length) return baseBody
  if (!patches[0][1] || patches.some(patch => !patch[2] || !patch[3])) throw Error('native_e66_waiting_reply_source_chain_conflict')
  expectReviewedPredecessor(migration, signature, patches[0][1], baseBody)
  return patches.reduce((body, [, , before, after]) => {
    const anchor = before.replaceAll("''", "'")
    expect(body.split(anchor), `${migration}:${signature}:anchor`).toHaveLength(2)
    return body.replace(anchor, () => after.replaceAll("''", "'"))
  }, baseBody)
}
// Large files are read once per step. The migration declares the predecessor hash and the exact
// replacement, and gives the two public steps a longer statement time. Every other function is unchanged.
export const largeFileMigration = '20270120663101_e66_large_files.sql'
export function committedLargeFileStep(revision: string, signature: string, baseBody: string, baseConfig = ['search_path=pg_catalog']) {
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${largeFileMigration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), largeFileMigration).toBe(manifest.files[largeFileMigration])
  const time = source.includes(`ALTER FUNCTION ${signature} SET statement_timeout TO '120s';`)
  const config = time ? [...baseConfig, 'statement_timeout=120s'] : baseConfig
  const block = source.split(`('${signature}',`)[1]
  if (!block) return { body: baseBody, config }
  const [, hash, before, after] = block.match(/^'([0-9a-f]{32})',\s*\$o\$([\s\S]+?)\$o\$,\s*\$n\$([\s\S]+?)\$n\$\)/) ?? []
  if (!hash) throw Error('native_e66_large_file_source_chain_conflict')
  expect(createHash('md5').update(baseBody).digest('hex'), `${largeFileMigration}:${signature}:predecessor`).toBe(hash)
  expect(baseBody.split(before), `${largeFileMigration}:${signature}:anchor`).toHaveLength(2)
  return { body: baseBody.replace(before, () => after), config }
}
// Received UTILTS are stored and answered whatever the company status is. The
// expected body is the predecessor with the exact replacement and hit count
// that the checksum-bound migration itself declares for this signature.
export function committedResponseActorBody(revision: string, signature: string, baseBody: string) {
  const migration = '20270103100000_ediel_responses_any_company_status.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])
  const statements = source.split('SELECT pg_temp.replace_in_function(').slice(1)
    .map(rest => rest.slice(0, rest.indexOf(';\n'))).filter(statement => statement.includes(`'${signature}'`))
  expect(statements, `${migration}:${signature}`).toHaveLength(1)
  const call = statements[0].match(/,'(require_execution_actor_v1\([^']+\))','(require_response_execution_actor_v1\([^']+\))',(n|\d+)\)/)
  const count = call?.[3] === 'n' ? statements[0].split(`('${signature}',`)[1]?.match(/^\d+/)?.[0] : call?.[3]
  if (!call || !count) throw Error('native_response_actor_source_chain_conflict')
  expect(baseBody.split(call[1]).length - 1, `${migration}:${signature}:hits`).toBe(Number(count))
  return { migration, migrationHash, body: baseBody.replaceAll(call[1], () => call[2]) }
}
function s01AreaExpectedPrecisionBody(baseBody: string, source: string) {
  const signature='gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)'
  const patches=[...source.matchAll(/DO \$patch\$([\s\S]*?)END \$patch\$;/g)]
    .map(match=>match[1]).filter(block=>block.includes("pg_get_functiondef('"+signature+"'::regprocedure)"))
  if (patches.length!==1) throw Error('native_s01_precision_patch_identity_conflict')
  const block=patches[0],old=block.match(/old_body:=\$old\$([\s\S]*?)\$old\$/)?.[1],next=block.match(/new_body:=\$new\$([\s\S]*?)\$new\$/)?.[1]
  if (!old||!next||old!==baseBody
    ||createHash('sha256').update(old).digest('hex')!=='ac53c3f07f74dc8829e4b5d8d6407c7b96f57f5a8c4d44147ab660b62c06c892'
    ||createHash('sha256').update(next).digest('hex')!=='347be38f343292dc1993b506b9d30fc359e8688f5a9103cc411f524538c72f4a'
    ||!block.includes('EXECUTE replace(ddl,old_body,new_body);')
    ||!block.includes("<>'"+'347be38f343292dc1993b506b9d30fc359e8688f5a9103cc411f524538c72f4a'+"'")) {
    throw Error('native_s01_precision_source_chain_conflict')
  }
  return next
}
export function committedS01AreaPrecisionBody(revision: string, base: {body: string; migrationHash: string}) {
  const migration='20261023201053_ediel_s01_area_aggregate_identity.sql'
  const source=execFileSync('git',['show',`${revision}:supabase/migrations/${migration}`],{encoding:'utf8'})
  // This new forward is outside the frozen historical manifest. Bind its
  // entire committed file explicitly; the predecessor remains manifest-bound.
  const migrationHash=createHash('sha256').update(source).digest('hex')
  expect(migrationHash,migration).toBe('ae647d1d240a2e3cfa202906766eed3b13f6d5d15a0afd14885fe36b63da4a5d')
  return {body:s01AreaExpectedPrecisionBody(base.body,source),migrationHash}
}

// R44.5.6: the area series of S05 and E31 replace one text in the body above.
export function committedAreaSeriesPrecisionBody(revision: string, base: { body: string; migrationHash: string }) {
  const migration = '20270120222000_ediel_settlement_area_series.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  const migrationHash = createHash('sha256').update(source).digest('hex')
  expect(migrationHash, migration).toBe(manifest.files[migration])
  const patches = [...source.matchAll(/'gridex_utilts_binding\.persist_consumption_before_precision_v1\([^']*',\s*'([0-9a-f]{64})',\s*\$old\$([\s\S]*?)\$old\$, \$new\$([\s\S]*?)\$new\$\)/g)]
  expect(patches, migration).toHaveLength(1)
  const [, guardHash, previous, replacement] = patches[0]
  expect(createHash('sha256').update(base.body).digest('hex'), `${migration}:predecessor`).toBe(guardHash)
  expect(base.body.split(previous), `${migration}:replacement anchor`).toHaveLength(2)
  return { body: base.body.replace(previous, () => replacement), migrationHash }
}

// The supply period owns an E66 hour (20270120600001), and an open review is closed when its hour is written
// (20270120600003). Both migrations replace exact texts in the metering writer; the same replacements are read from
// the committed, checksum-bound files here.
export function committedSupplyOwnerMeterBody(revision: string, baseBody: string) {
  const read = (migration: string) => {
    const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
    const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
    const migrationHash = createHash('sha256').update(source).digest('hex')
    expect(migrationHash, migration).toBe(manifest.files[migration])
    return { migration, source, migrationHash }
  }
  const swap = (body: string, old: string | undefined, next: string | undefined, hits: number, label: string) => {
    if (!old || !next) throw Error(`native_e66_supply_owner_source_chain_conflict:${label}`)
    expect(body.split(old).length - 1, label).toBe(hits)
    return body.replaceAll(old, () => next)
  }
  const owner = read('20270120600001_e66_supply_observation.sql'), review = read('20270120600003_e66_resolve_period_review.sql')
  const checked = owner.source.match(/guard:='(gridex_utilts_binding\.check_metering_result_v1\((?:[^']|'')*)';/)?.[1].replaceAll("''", "'")
  let body = swap(baseBody, checked, owner.source.match(/updated:=replace\(src,guard,\$result\$([\s\S]*?)\$result\$\);/)?.[1], 2, `${owner.migration}:result`)
  const specs = [...owner.source.matchAll(/\(writer,(?:\$a\$([\s\S]*?)\$a\$|'([^']*)'),\s*(?:\$b\$([\s\S]*?)\$b\$|'([^']*)')\)/g)]
  expect(specs, owner.migration).toHaveLength(3)
  for (const [, quotedOld, plainOld, quotedNext, plainNext] of specs) body = swap(body, quotedOld ?? plainOld, quotedNext ?? plainNext, 1, `${owner.migration}:writer`)
  const historical = review.source.match(/historical text:=\$a\$([\s\S]*?)\$a\$;/)?.[1], finish = review.source.match(/finish text:=\$b\$([\s\S]*?)\$b\$;/)?.[1]
  body = swap(body, 'RETURN v_result;', finish, 1, `${review.migration}:finish`)
  body = swap(body, historical, historical && finish && `${historical.replace('RETURN ', 'v_result:=')}\n  ${finish}`, 1, `${review.migration}:replay`)
  return { migration: review.migration, migrationHash: review.migrationHash, body }
}

export type PersistenceCatalogFunction = {
  oid: number; signature: string; name: string; schema: string; owner: string; language: string;
  securityDefiner: boolean; kind: string; config: string[] | null; argumentNames: string[] | null;
  defaultCount: number; defaults: string | null; source: string; definition: string | null; publicExecute: boolean;
  acl: { grantee: string; privilege: string; grantable: boolean }[];
}
export type PersistenceCatalogRole = {
  root: string; effectiveRole: string; superuser: boolean; createRole: boolean;
  inheritedPrivileges: boolean; setRoleAllowed: boolean; setRolePath: string[];
}
export type PersistenceCatalogDependency = {
  targetOid: number; target: string; classOid: number; objectOid: number; subId: number;
  kind: string; description: string; functionSignature: string | null; path: string[];
}
export type PersistenceCatalogReceipt = {
  serverVersion: string; serverVersionNumber: string; database: string; capturedAt: string;
  databaseIdentity: { systemIdentifier: string; databaseOid: string; serverAddress: string; serverPort: number; postmasterStartedAt: string };
  roles: PersistenceCatalogRole[]; roleMemberships: Record<string, unknown>[];
  functions: PersistenceCatalogFunction[];
  roleMatrix: { root: string; effectiveRole: string; signature: string; execute: boolean; schemaUsage: boolean }[];
  dependencies: PersistenceCatalogDependency[]; triggers: Record<string, unknown>[]; policies: Record<string, unknown>[];
  migrations: { version: string; name: string }[];
}
/** 20270120673101 reads one series instead of the whole file. Each owner is bound to its guarded predecessor and the exact text pairs. */
export function committedSeriesChecks(revision: string, signature: string) {
  const migration = '20270120673101_e66_checks_before_lock.sql'
  const source = execFileSync('git', ['show', `${revision}:supabase/migrations/${migration}`], { encoding: 'utf8' })
  const manifest = JSON.parse(execFileSync('git', ['show', `${revision}:scripts/migration-history-manifest.additions.json`], { encoding: 'utf8' })) as { files: Record<string, string> }
  expect(createHash('sha256').update(source).digest('hex'), migration).toBe(manifest.files[migration])
  const checks = source.split('DO $checks$')[1]?.split('END $checks$;')[0] ?? ''
  const entries = checks.split(`('${signature}',`).slice(1)
  const guards = entries.flatMap(entry => entry.match(/^'([0-9a-f]{32})'\)/)?.[1] ?? [])
  const pairs = entries.flatMap(entry => { const pair = entry.match(/^\s*\$o\$([\s\S]*?)\$o\$,\s*\$o\$([\s\S]*?)\$o\$\)/); return pair ? [[pair[1], pair[2]] as const] : [] })
  if (guards.length + pairs.length !== entries.length || guards.length !== (pairs.length ? 1 : 0)) throw Error('native_e66_series_checks_source_chain_conflict')
  const settings = [...source.split('END $checks$;')[1].matchAll(/^ALTER FUNCTION (.+) SET (statement_timeout|lock_timeout) TO '(\d+s)';$/gm)]
    .filter(([, owner]) => owner === signature).map(([, , name, value]) => [name, value] as const)
  const bound = (body: string) => {
    if (pairs.length) expectReviewedPredecessor(migration, signature, guards[0], body)
    return body
  }
  const swap = (body: string, from: string, to: string) => {
    expect(body.split(from), `${migration}:${signature}:anchor`).toHaveLength(2)
    return body.replace(from, () => to)
  }
  return {
    apply: (body: string) => pairs.reduce((text, [before, after]) => swap(text, before, after), bound(body)),
    predecessor: (body: string) => bound(pairs.reduceRight((text, [before, after]) => swap(text, after, before), body)),
    config: (config: string[]) => settings.reduce((list, [name, value]) => list.some(setting => setting.startsWith(`${name}=`))
      ? list.map(setting => setting.startsWith(`${name}=`) ? `${name}=${value}` : setting) : [...list, `${name}=${value}`], config),
  }
}
