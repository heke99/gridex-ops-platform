import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { rebuildPublishPrePr972 } from './helpers/channelPublishPredecessor'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// COMPONENT: real audit19 and publisher source on finite tables, not native replay.
// The exact predecessor helper (ef2da2aa) is reconstructed from the captured
// post-image by reversing its one reviewed publisher pin and checked by full prosrc hash.
// Publisher is transformed by the unchanged actual PR972 and PR998 migrations.
// Ownership install/restore envelope is compared verbatim, not executed in
// PGlite's superuser session. Full non-superuser PG17 replay remains required.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const forwardPath = 'supabase/migrations/20261202061100_audit19_qualify_channel_publication_successor.sql'
const forward = existsSync(forwardPath) ? readFileSync(forwardPath, 'utf8') : ''
const supportDonor = readFileSync('supabase/migrations/20261020180847_audit19_customer_support_consumer_contract.sql', 'utf8')
const helper = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
const coreName = 'public.gridex_publish_contract_channel'
const core = coreName + '(uuid,uuid,text,uuid)'
// Predecessor = main helper after 20261030131500 (ef491015) plus 20261201160200's move-out pin (ef2da2aa).
const helperBeforeHash = 'ef2da2aaff70315104972a0de846bd0736dfb86618c365eaaa971b82c9191781'
const helperAfterHash = '92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
const moveOutOldPin = '"public.gridex_submit_customer_move_out_v1":"73d3c38f0cc53a4e8b11ccdae2d676666dcff528f83c5129cbdb5c07058078e8"'
const moveOutPin = '"public.gridex_submit_customer_move_out_v1":"15cdf0d450a75302953e13f09f792b7bae989d9fa2ca34a51593a48c5c2d8568"'
const oldCoreHash = 'e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47'
const coreHash = '07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049'
const action = 'ediel.retention.decision_original_reviewed'
const writer = 'public.ediel_review_decision_evidence_retention_v1'
const writerHash = '9eea7976474ff7e16d1e022787eedce025d0b7a5617237860d82ac6bd502b5c5'

let db: PGlite
function hash(value: string) { return createHash('sha256').update(value).digest('hex') }
function definition(sql: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = new RegExp(`^CREATE(?: OR REPLACE)? FUNCTION ${escaped}\\(`, 'im').exec(sql)
  if (!start) throw new Error('Missing actual function: ' + name)
  const rest = sql.slice(start.index)
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(rest)
  if (!delimiter) throw new Error('Missing function delimiter')
  const end = rest.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length)
  if (end < 0) throw new Error('Unterminated function')
  return rest.slice(0, end + delimiter[1].length + 1)
}
function body(sql: string) {
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(sql)
  if (!delimiter) throw new Error('Missing body')
  const start = delimiter.index + delimiter[0].length
  return sql.slice(start, sql.indexOf(delimiter[1] + ';', start))
}
function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw new Error('Missing actual table: ' + name)
  return schema.slice(start, schema.indexOf('\n);', start) + 3)
}
function block(tag: string) {
  const start = forward.indexOf(`DO $${tag}$`)
  if (start < 0) return '' // Missing forward deliberately exposes RED.
  const end = forward.indexOf(`$${tag}$;`, start + tag.length + 5)
  if (end < 0) throw new Error('Unterminated forward block')
  return forward.slice(start, end + tag.length + 3)
}
function section(sql: string, name: string) {
  const start = sql.indexOf(`-- DB05_INSTALL_OWNER_${name}_BEGIN`)
  const end = sql.indexOf(`-- DB05_INSTALL_OWNER_${name}_END`, start)
  return start < 0 || end < 0 ? '' : sql.slice(start, end)
}
function map(source: string, tag: string): Record<string, string> {
  return JSON.parse(source.split('$' + tag + '$')[1]) as Record<string, string>
}
function stripMaps(source: string) {
  return source.replace(/\$contracts\$[\s\S]*?\$contracts\$/, '<HASH_MAP>')
    .replace(/\$signatures\$[\s\S]*?\$signatures\$/, '<SIGNATURE_MAP>')
}
// schema.sql is the genuine CI capture, which already contains the onboarding
// and move-out pins (20261030131500, 20261201160200) and this forward
// 20261202061100 (helper 92049c39, publisher 07d53d27 via 20261202060900/061000).
// The predecessor is rebuilt by reversing exactly the forward's one publisher pin
// and the PR972/PR998 publisher patches; beforeAll then checks both exact hashes.
const publisherOldPin = '"public.gridex_publish_contract_channel":"' + oldCoreHash + '"'
const publisherPin = '"public.gridex_publish_contract_channel":"' + coreHash + '"'
function helperPredecessor(captured: string) {
  if (hash(body(captured)) !== helperAfterHash) throw new Error('captured audit19 helper is not the 20261202061100 post-image')
  if (captured.split(publisherPin).length !== 2 || captured.includes(publisherOldPin)) throw new Error('captured audit19 publisher pin not unique')
  if (!captured.includes(moveOutPin) || captured.includes(moveOutOldPin)) throw new Error('captured audit19 move-out pin missing')
  return captured.replace(publisherPin, () => publisherOldPin)
}
// The capture also contains the later purge forward 20261205100100 (helper 41ae39d2), which only
// appends five consumer keys to each map. Reverse exactly those appended constants (read from the
// actual migration) and require both exact hashes, so this test still starts from the 92049c39 post-image.
const purgeForward = readFileSync('supabase/migrations/20261205100100_audit19_qualify_customer_data_purge_consumers.sql', 'utf8')
const purgeHelperHash = '41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'
function purgeConstant(name: string) {
  const match = new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(purgeForward)
  if (!match) throw new Error('Missing purge forward constant: ' + name)
  return match[1].replace(/''/g, "'")
}
function beforePurgeForward(captured: string) {
  if (hash(body(captured)) !== purgeHelperHash) return captured
  let restored = captured
  for (const [added, end] of [[purgeConstant('contracts_add'), purgeConstant('contracts_end')], [purgeConstant('signatures_add'), purgeConstant('signatures_end')]]) {
    if (restored.split(added).length !== 2) throw new Error('purge forward addition not unique')
    restored = restored.replace(added, () => end)
  }
  return restored
}
// The capture also contains the later P4 forward 20261207100300 (helper c91704b9), which only swaps the
// public.gridex_audit_critical_row_change pin. Reverse exactly that pin (read from the actual migration)
// and require both exact hashes, so the purge reversal above still starts from its 41ae39d2 post-image.
const p4Forward = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
const p4HelperHash = 'c91704b980402e2d2afef9b16d28710aec84e089fd5f7d7707379e903b405a83'
function p4Constant(name: string) {
  const match = new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(p4Forward)
  if (!match) throw new Error('Missing P4 forward constant: ' + name)
  return match[1].replace(/''/g, "'")
}
function beforeP4Forward(captured: string) {
  if (hash(body(captured)) !== p4HelperHash) return captured
  const [oldPin, newPin] = [p4Constant('old_pin'), p4Constant('new_pin')]
  if (captured.split(newPin).length !== 2 || captured.includes(oldPin)) throw new Error('P4 forward pin not unique')
  const restored = captured.replace(newPin, () => oldPin)
  if (hash(body(restored)) !== purgeHelperHash) throw new Error('P4 reversal does not reach the purge post-image')
  return restored
}
const mainHelper = helperPredecessor(beforePurgeForward(beforeP4Forward(definition(schema, 'gridex_ediel_retention.audit19_source_contract_v1'))))
const mainCore = rebuildPublishPrePr972(definition(schema, coreName))
async function source(signature: string) {
  return (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [signature])).rows[0].prosrc
}
async function profiles() {
  return (await db.query<{ profile: unknown }>(`select to_jsonb(p)-'prosrc' as profile from pg_proc p
    where oid=any(array[$1::regprocedure::oid,$2::regprocedure::oid]) order by oid`, [helper, core])).rows
}
async function qualify(selectedAction = action) {
  return (await db.query<{ result: { sourceVersion: string; writerFunction: string; writerBodyHash: string } }>(
    `select ${helper.slice(0, helper.indexOf('('))}($1) as result`, [selectedAction])).rows[0].result
}
async function apply(includePostcheck = true) {
  await db.exec(block('audit19_channel_publisher_preflight'))
  const snapshot = /CREATE TEMPORARY TABLE gridex_audit19_channel_publisher_function_scope\b[\s\S]*?;/.exec(forward)
  await db.exec(snapshot?.[0] ?? '')
  await db.exec(block('audit19_channel_publisher_slot'))
  if (includePostcheck) await db.exec(block('audit19_channel_publisher_profiles_preserved'))
}
async function rejectedApply() {
  const before = await profiles()
  const beforeBody = await source(helper)
  await db.exec('savepoint failed_install')
  let error: { code?: string; message?: string } | undefined
  try { await apply() } catch (caught) {
    error = caught as typeof error
    await db.exec('rollback to savepoint failed_install')
  }
  await db.exec('release savepoint failed_install')
  expect(error?.code).toBe('42501')
  expect(error?.message).toMatch(/audit19_channel_publisher/)
  expect(await profiles()).toEqual(before)
  expect(await source(helper)).toBe(beforeBody)
}
async function replaceBody(signature: string, next: (old: string) => string) {
  const old = await source(signature)
  const actual = (await db.query<{ ddl: string }>('select pg_get_functiondef($1::regprocedure) as ddl', [signature])).rows[0].ddl
  await db.exec('set local check_function_bodies=off')
  await db.exec(actual.replace(old, () => next(old)))
}

describe('audit19 requalifies the reviewed publisher source after immutable reuse and graph validation', () => {
  beforeAll(async () => {
    expect(hash(body(mainHelper))).toBe(helperBeforeHash)
    expect(hash(body(mainCore))).toBe(oldCoreHash)
    db = new PGlite()
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create role gridex_ediel_retention_owner nologin noinherit bypassrls;
      create schema gridex_ediel_retention authorization gridex_ediel_retention_owner;`)
    for (const name of ['public.audit_logs', 'public.customer_cases', 'gridex_ediel_retention.audit19_approvals_v1',
      'gridex_ediel_retention.decision_evidence_policies']) await db.exec(table(name))
    for (const name of ['public.gridex_normalize_audit_context_v1', 'public.gridex_guard_history_truncate_v1',
      'gridex_ediel_retention.audit19_guard_v1', writer]) await db.exec(definition(schema, name))
    await db.exec(mainHelper)
    await db.exec('set check_function_bodies=off')
    await db.exec('create table public.contract_offers(id uuid);create table public.contract_publication_versions(id uuid)')
    await db.exec(mainCore)
    await db.exec(readFileSync('supabase/migrations/20261202060900_channel_publish_reuses_internal_published_version.sql','utf8'))
    await db.exec(readFileSync('supabase/migrations/20261202061000_channel_reuse_requires_qualified_publication_graph.sql','utf8'))
    await db.exec('reset check_function_bodies')
    await db.exec(`alter function ${helper} owner to gridex_ediel_retention_owner;
      revoke all on function ${helper} from public,anon,authenticated,service_role;
      revoke all on function ${core} from public,anon,authenticated,service_role;
      grant execute on function ${core} to service_role;`)
    for (const name of ['audit19_owner_delete_guard_v1', 'audit_logs_normalize_context_v1', 'audit19_a9_guard_v1']) {
      const trigger = new RegExp(`^CREATE TRIGGER ${name} .*;$`, 'm').exec(schema)
      if (!trigger) throw new Error('Missing actual trigger: ' + name)
      await db.exec(trigger[0])
    }
    const truncate = /^CREATE TRIGGER gridex_history_truncate_guard .* ON public\.audit_logs .*;$/m.exec(schema)
    if (!truncate) throw new Error('Missing actual audit truncate trigger')
    await db.exec(truncate[0])
  }, 60_000)
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db.close() })

  it('reproduces: the actual main helper rejects the actual main publisher', async () => {
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('(c) qualifies the actual publisher and retains the writer source result', async () => {
    await apply()
    expect(await qualify()).toEqual({ sourceVersion: '7f7d827987896f949f35b9da5801a79fbc1bceb6', writerFunction: writer, writerBodyHash: writerHash })
  })
  it('(a) changes exactly one contracts entry; signatures, owned list and writer logic stay exact', async () => {
    await apply()
    const after = await source(helper)
    expect(hash(after)).toBe(helperAfterHash)
    // Both qualifications persist: 160200's move-out pin and this publisher pin.
    expect(after).toContain(moveOutPin)
    expect(after).toContain('"public.gridex_publish_contract_channel":"07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049"')
    expect(stripMaps(after)).toBe(stripMaps(body(mainHelper)))
    const beforeContracts = map(body(mainHelper), 'contracts')
    const afterContracts = map(after, 'contracts')
    expect(Object.keys(afterContracts)).toHaveLength(94)
    expect(Object.keys(afterContracts)).toEqual(Object.keys(beforeContracts))
    expect(map(after, 'signatures')).toHaveProperty(coreName, core)
    expect(afterContracts).not.toHaveProperty('public.gridex_ensure_internal_contract_publication')
    expect(beforeContracts[coreName]).toBe(oldCoreHash)
    expect(afterContracts[coreName]).toBe(coreHash)
    const changed = Object.keys(beforeContracts).filter(key => beforeContracts[key] !== afterContracts[key])
    expect(changed).toEqual([coreName])
    expect(map(after, 'signatures')).toEqual(map(body(mainHelper), 'signatures'))
    expect(after.match(/to_regprocedure\('/g)?.length).toBe(body(mainHelper).match(/to_regprocedure\('/g)?.length)
  })
  it('(b) accepts 07d53d and rejects the stale e06f4b77 and an arbitrary third publisher body', async () => {
    await apply()
    await expect(qualify()).resolves.toMatchObject({ writerFunction: writer })
    await db.exec('savepoint stale_core')
    await replaceBody(core, () => body(mainCore))
    expect(hash(await source(core))).toBe(oldCoreHash)
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    await db.exec('rollback to savepoint stale_core;release savepoint stale_core')
    await replaceBody(core, old => old + '\n-- arbitrary third body\n')
    expect(hash(await source(core))).not.toBe(coreHash)
    expect(hash(await source(core))).not.toBe(oldCoreHash)
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('(b) does not make publication a retention writer', async () => {
    await apply()
    await expect(qualify('contract_offer.published')).rejects.toMatchObject({ code: '42501', message: 'audit19_supported_source_contract_required' })
  })
  it('preserves both OIDs and every pg_proc attribute except the helper prosrc', async () => {
    const before = await profiles()
    await apply()
    expect(await profiles()).toEqual(before)
    expect(hash(await source(core))).toBe(coreHash)
  })
  it('(d) rejects an unknown helper body without replacing anything', async () => {
    await replaceBody(helper, old => old + '\n-- unqualified source change\n')
    await rejectedApply()
  })
  it('(d) rejects the post-support (pre-legacy-trigger) helper instead of rebasing it', async () => {
    const older = mainHelper.replace(/,"private\.gridex_complete_tenant_website_receipt_on_launch_ready_v1":"[0-9a-f]+"/, '')
    expect(older).not.toBe(mainHelper)
    await replaceBody(helper, () => body(older))
    await rejectedApply()
  })
  it('(d) rejects an unknown publisher body', async () => {
    await replaceBody(core, old => old + '\n-- unreviewed\n')
    await rejectedApply()
  })
  it.each([
    ['helper definer', `alter function ${helper} security definer`],
    ['helper search path', `alter function ${helper} set search_path=public`],
    ['helper volatility', `alter function ${helper} immutable`],
    ['helper strict', `alter function ${helper} strict`],
    ['publisher parallel', `alter function ${core} parallel safe`],
    ['publisher grant option', `grant execute on function ${core} to service_role with grant option`],
    ['helper owner', `alter function ${helper} owner to postgres`],
    ['helper authenticated execute', `grant execute on function ${helper} to authenticated`],
    ['core invoker', `alter function ${core} security invoker`],
    ['core search path', `alter function ${core} set search_path=public`],
    ['core owner', `alter function ${core} owner to gridex_ediel_retention_owner`],
    ['core public execute', `grant execute on function ${core} to public`],
    ['publisher missing service execute', `revoke execute on function ${core} from service_role`],
  ])('(d) rejects changed %s', async (_label, mutation) => {
    await db.exec(mutation)
    await rejectedApply()
  })
  it('(d) rejects an already replaced helper (no silent rebase)', async () => {
    await apply()
    await rejectedApply()
  })
  it('rolls back the replacement if the post-check fails', async () => {
    const before = await profiles()
    await db.exec('savepoint atomic_install')
    await apply(false)
    expect(hash(await source(helper))).toBe(helperAfterHash)
    await db.exec(`grant execute on function ${helper} to authenticated`)
    await expect(db.exec(block('audit19_channel_publisher_profiles_preserved'))).rejects.toMatchObject({ code: '42501' })
    await db.exec('rollback to savepoint atomic_install;release savepoint atomic_install')
    expect(await profiles()).toEqual(before)
    expect(hash(await source(helper))).toBe(helperBeforeHash)
  })
  it('still rejects a newly unknown audit consumer', async () => {
    await apply()
    await db.exec(`create function public.fixture_unknown_consumer() returns bigint language sql as $$select count(*) from public.audit_logs$$`)
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('qualifies the intentional audit metadata delta while preserving actor/company/entity/action bindings', async () => {
    const audit = (value: string) => /  insert into public\.audit_logs[\s\S]*?\n  \);/.exec(value)?.[0]
    const before = audit(body(mainCore))
    const after = audit(await source(core))
    expect(before).toBeTruthy(); expect(after).toBeTruthy()
    expect(after).toBe(before!.replace(
      "'offer_reference',v_offer_reference)",
      "'offer_reference',v_offer_reference,\n      'publication_version_reused',v_reused)"))
    expect(after).toContain("p_company_id,p_actor_user_id,'contract_publication_version',v_publication_version_id::text")
    expect(after).toContain("'contract.channel.published',null,v_snapshot")
    const installed = await source(core)
    expect(installed.indexOf('v_reuse_blockers:=public.gridex_validate_publication_graph_v1')).toBeLessThan(installed.indexOf('insert into public.audit_logs'))
    await apply()
    await expect(qualify('contract.channel.published')).rejects.toMatchObject({code: '42501', message: 'audit19_supported_source_contract_required'})
  })
  it('rejects publisher overloads instead of broadening signature qualification', async () => {
    await db.exec(`create function public.gridex_publish_contract_channel(text) returns jsonb language plpgsql as $$begin return '{}';end$$`)
    await rejectedApply()
  })
  it('copies the support-consumer owner install/restore boundary with only the scope name changed', () => {
    const rename = (sql: string) => sql.replaceAll('gridex_audit19_support_install_scope', 'gridex_audit19_channel_publisher_install_scope')
    expect(section(forward, 'SCOPE')).not.toBe('')
    expect(section(forward, 'SCOPE')).toBe(rename(section(supportDonor, 'SCOPE')))
    expect(section(forward, 'RESTORE')).toBe(rename(section(supportDonor, 'RESTORE')))
    expect(forward.trim()).toMatch(/^--[\s\S]*\nBEGIN;/)
    expect(forward.trim()).toMatch(/COMMIT;$/)
    expect(forward).not.toMatch(/(?:UPDATE|LOCK\s+TABLE)\s+(?:pg_catalog\.)?pg_proc\b/i)
  })
})
