// ediel-defect: G2-D-TENANT-ACK-OMBUD (S1-G)
// Behaviour of supabase/migrations/20261208570000_ediel_smime_payload_reattribution.sql
// on the complete GEN export. Certificate company C pre-attributed four
// decrypted inbound_smime payload rows; A and B are the verified tenants.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261208570000_ediel_smime_payload_reattribution.sql', 'utf8')
const FN = 'public.gridex_ediel_smime_payload_reattribution_v1(boolean,integer)'

const id = (group: string, n: number) => `5e000000-0000-4000-8000-${group}${String(n).padStart(10, '0')}`
const A = id('aa', 1), B = id('bb', 1), C = id('cc', 1)
const ADMIN = id('ad', 1), USER = id('ee', 1)
const MAIL = { moved: id('e1', 1), ambiguous: id('e1', 2), aiBi: id('e1', 3), correct: id('e1', 4) }
const PAYLOAD = { moved: id('f1', 1), ambiguous: id('f1', 2), aiBi: id('f1', 3), correct: id('f1', 4) }
const DECISION = id('de', 1), DSN = id('d5', 1)

let counter = 0
const uuid = () => `00000000-0000-4000-8000-${(++counter).toString().padStart(12, '0')}`

async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const [schema, name] = table.split('.')
  const cols = new Map((await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])).rows
    .map(row => [row.attname, row]))
  const row: Record<string, unknown> = {}
  for (const [col, meta] of cols) {
    if (!meta.required) continue
    const t = meta.type
    row[col] = t.endsWith('[]') ? '{}' : t === 'uuid' ? uuid() : /^(integer|bigint|smallint|numeric)/.test(t) ? 1
      : t === 'boolean' ? false : t.startsWith('timestamp') ? '2026-11-01T00:00:00Z' : t === 'date' ? '2026-11-01'
        : t === 'jsonb' ? {} : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const n of names) if (!cols.has(n)) throw new Error(`${table}.${n} missing`)
  await db.query(`insert into ${table} (${names.map(n => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`,
  names.map(n => (row[n] !== null && typeof row[n] === 'object' ? JSON.stringify(row[n]) : row[n])))
}

async function asUser<T>(db: PGlite, userId: string | null, run: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [userId ? JSON.stringify({ sub: userId, role: 'authenticated' }) : ''])
  await db.exec(userId ? 'set role authenticated' : 'set role anon')
  try { return await run() } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`) }
}

const call = (db: PGlite, apply: boolean, limit = 500) => asUser(db, ADMIN, async () =>
  (await db.query<{ r: Record<string, unknown> }>(`select public.gridex_ediel_smime_payload_reattribution_v1($1, $2) as r`, [apply, limit])).rows[0].r)
const companies = async (db: PGlite) => Object.fromEntries((await db.query<{ id: string; company_id: string | null }>(
  `select id::text, company_id::text from public.ediel_message_payloads where id = any($1::uuid[])`, [Object.values(PAYLOAD)])).rows
  .map(row => [row.id, row.company_id]))
const audits = async (db: PGlite) => (await db.query<Record<string, unknown>>(`select company_id, actor_user_id::text actor, entity_id,
  old_values, new_values, metadata->>'reason' reason from public.audit_logs where action = 'ediel_smime_payload_company_reattributed' order by entity_id`)).rows

describe('20261208570000 gridex_ediel_smime_payload_reattribution_v1', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await db.exec(MIGRATION)
    await db.exec('set session_replication_role = replica')
    for (const company of [A, B, C]) await seed(db, 'public.companies', { id: company })
    for (const [user, admin] of [[ADMIN, true], [USER, false]] as const) {
      await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())`, [user, `${user}@example.invalid`])
      await seed(db, 'public.user_profiles', { id: user, user_status: 'active' })
      if (admin) await seed(db, 'public.admin_users', { user_id: user, role: 'platform_admin', is_active: true })
    }
    await seed(db, 'gridex_ai_processing.decisions', { id: DECISION, company_id: C, list_type: 'AI', purpose: 'ediel_list_reconciliation',
      gdpr_basis: 'fixture', source_reference: 'fixture', source_sha256: 'a'.repeat(64), valid_from: '2026-10-01T00:00:00Z', valid_until: '2027-10-01T00:00:00Z' })
    // Mails as stored: certificate company C, except the ambiguous one whose routing cleared it.
    const mails: Array<[string, string | null, string | null]> = [[MAIL.moved, A, null], [MAIL.ambiguous, null, null], [MAIL.aiBi, C, DECISION], [MAIL.correct, C, null]]
    for (const [mail, company, decision] of mails) {
      await seed(db, 'public.inbound_email_messages', { id: mail, company_id: company, environment: 'production', ai_processing_decision_id: decision })
    }
    const inbound = (mail: string, company: string) => seed(db, 'public.ediel_messages', { company_id: company, direction: 'inbound',
      environment: 'production', message_family: 'APERAK', inbound_email_message_id: mail })
    await inbound(MAIL.moved, A)
    await inbound(MAIL.ambiguous, A)
    await inbound(MAIL.ambiguous, B)
    await inbound(MAIL.correct, C)
    const payloads: Array<[string, string, string]> = [
      [PAYLOAD.moved, MAIL.moved, "Content-Type: application/edifact\r\n\r\nUNA:+.? 'UNB+UNOC:3+99903:14+21660:14'"],
      [PAYLOAD.ambiguous, MAIL.ambiguous, "Content-Type: application/edifact\r\n\r\nUNA:+.? 'UNB+UNOC:3+99903:14+21660:14'"],
      [PAYLOAD.aiBi, MAIL.aiBi, 'Content-Type: text/plain\r\n\r\nAI;1;99901;Fixture'],
      [PAYLOAD.correct, MAIL.correct, "Content-Type: application/edifact\r\n\r\nUNA:+.? 'UNB+UNOC:3+99903:14+21660:14'"],
    ]
    for (const [payload, mail, raw] of payloads) {
      await seed(db, 'public.ediel_message_payloads', { id: payload, company_id: C, ediel_message_id: null, inbound_email_message_id: mail,
        payload_kind: 'inbound_smime', security_status: 'decrypted', encryption_mode: 'smime', raw_payload: raw,
        metadata: { matchedCompanyId: C, matchedCertificateId: 'cert-c' }, created_at: '2026-11-01T10:00:00Z' })
    }
    await seed(db, 'gridex_ediel_transport.dsn_observations', { id: DSN, inbound_email_message_id: MAIL.ambiguous, company_id: C,
      environment: 'production', lane: 'generic_journal', source_field: 'raw_email', source_sha256: 'b'.repeat(64),
      report: { transportCorrelation: 'unverified' }, report_sha256: 'c'.repeat(64) })
    await db.exec('set session_replication_role = origin')
  }, 120_000)

  it('is a SECURITY DEFINER with a locked search_path, executable by authenticated and service_role but not anon', async () => {
    const security = (await db.query<Record<string, unknown>>(`select p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service_role
      from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0]
    expect(security).toEqual({ prosecdef: true, proconfig: ['search_path=pg_catalog'], anon: false, authenticated: true, service_role: true })
    await expect(asUser(db, null, () => db.query(`select public.gridex_ediel_smime_payload_reattribution_v1(false, 500)`)))
      .rejects.toThrow(/permission denied/)
  })

  it('refuses an ordinary authenticated user', async () => {
    await expect(asUser(db, USER, () => db.query(`select public.gridex_ediel_smime_payload_reattribution_v1(false, 500)`)))
      .rejects.toThrow(/smime_payload_reattribution_platform_admin_required/)
    await expect(asUser(db, USER, () => db.query(`select public.gridex_ediel_smime_payload_reattribution_v1(true, 500)`)))
      .rejects.toThrow(/smime_payload_reattribution_platform_admin_required/)
  })

  it('the dry run lists every candidate with its target and reason and changes nothing', async () => {
    const before = await companies(db)
    const dry = await call(db, false)
    expect(dry).toMatchObject({ mode: 'dry_run', totals: { candidates: 3, toChange: 2, toVerifiedCompany: 1, toNull: 1, alreadyCorrect: 1 } })
    expect(dry.rows).toEqual([
      { payloadId: PAYLOAD.moved, inboundEmailMessageId: MAIL.moved, currentCompanyId: C, targetCompanyId: A, reason: 'verified_link', change: true },
      { payloadId: PAYLOAD.ambiguous, inboundEmailMessageId: MAIL.ambiguous, currentCompanyId: C, targetCompanyId: null, reason: 'linked_companies_ambiguous', change: true },
      { payloadId: PAYLOAD.correct, inboundEmailMessageId: MAIL.correct, currentCompanyId: C, targetCompanyId: C, reason: 'verified_link', change: false },
    ].sort((x, y) => Number(x.change === false) - Number(y.change === false) || x.payloadId.localeCompare(y.payloadId)))
    expect(dry.related).toEqual({
      aiBiPayloads: [{ payloadId: PAYLOAD.aiBi, inboundEmailMessageId: MAIL.aiBi, companyId: C }],
      dsnObservations: [{ observationId: DSN, inboundEmailMessageId: MAIL.ambiguous, companyId: C }],
      aiBiDecisions: [{ inboundEmailMessageId: MAIL.aiBi, decisionId: DECISION, companyId: C }],
    })
    expect(await companies(db)).toEqual(before)
    expect(await audits(db)).toEqual([])
  })

  it('applies in batches with an audit row per change, leaves AI/BI and correct rows untouched, and is idempotent', async () => {
    expect(await call(db, true, 1)).toEqual({ mode: 'apply', changed: 1, remaining: 1 })
    expect(await call(db, true, 1)).toEqual({ mode: 'apply', changed: 1, remaining: 0 })
    expect(await call(db, true)).toEqual({ mode: 'apply', changed: 0, remaining: 0 })
    expect(await companies(db)).toEqual({ [PAYLOAD.moved]: A, [PAYLOAD.ambiguous]: null, [PAYLOAD.aiBi]: C, [PAYLOAD.correct]: C })
    expect(await audits(db)).toEqual([
      { company_id: null, actor: ADMIN, entity_id: PAYLOAD.moved, old_values: { company_id: C }, new_values: { company_id: A }, reason: 'verified_link' },
      { company_id: null, actor: ADMIN, entity_id: PAYLOAD.ambiguous, old_values: { company_id: C }, new_values: { company_id: null }, reason: 'linked_companies_ambiguous' },
    ].sort((x, y) => x.entity_id.localeCompare(y.entity_id)))
    expect(await call(db, false)).toMatchObject({ totals: { candidates: 1, toChange: 0, alreadyCorrect: 1 } })
  })

  it('refuses invalid arguments', async () => {
    for (const limit of [0, 5001]) {
      await expect(call(db, false, limit)).rejects.toThrow(/smime_payload_reattribution_arguments_invalid/)
    }
  })
})
