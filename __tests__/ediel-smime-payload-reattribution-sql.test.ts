// ediel-defect: G2-D-TENANT-ACK-OMBUD (S1-G)
// Behaviour of supabase/migrations/20261208570000_ediel_smime_payload_reattribution.sql
// on the complete GEN export. Certificate company C pre-attributed decrypted
// inbound_smime payload rows in the platform-shared mailbox; A and B are the
// verified tenants. Every branch of the target rule has its own row.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261208570000_ediel_smime_payload_reattribution.sql', 'utf8')
const FN = 'public.gridex_ediel_smime_payload_reattribution_v1(boolean,integer)'

const id = (group: string, n: number) => `5e000000-0000-4000-8000-${group}${String(n).padStart(10, '0')}`
const A = id('aa', 1), B = id('bb', 1), C = id('cc', 1)
const ADMIN = id('ad', 1), USER = id('ee', 1), COMPANY_ADMIN = id('ca', 1), GLOBAL_COMPANY_ADMIN = id('cb', 1)
const SHARED = id('5b', 1), OWN = id('5b', 2)
const ORIGINAL = id('0a', 1), DECISION = id('de', 1), DSN = id('d5', 1)
// Families main attributed by the UNB receiver; each unbound and bound to a sent original of A.
// message_code är NOT NULL i prod: koden som inkommande post lagrar för familjen (OTHER: t.ex. DELFOR).
const UNB_FAMILIES = { contrl: ['CONTRL', 'CONTRL'], aperak: ['APERAK', 'APERAK'], utiltsErr: ['UTILTS_ERR', 'ERR'], errCode: ['UTILTS', 'ERR'], other: ['OTHER', 'DELFOR'] } as const
const ACK_CASES = Object.keys(UNB_FAMILIES).flatMap(family => [`${family}Unbound`, `${family}Bound`]) as Array<`${keyof typeof UNB_FAMILIES}${'Unbound' | 'Bound'}`>
const CASES = ['moved', 'ambiguous', 'aiBi', 'correct', 'upper', 'nullRaw', 'mailUnverified', 'custody', 'mixedNull', ...ACK_CASES, 'ownMailbox', 'decryptFailed'] as const
type Case = typeof CASES[number]
const MAIL = Object.fromEntries(CASES.map((name, i) => [name, id('e1', i + 1)])) as Record<Case, string>
const PAYLOAD = Object.fromEntries(CASES.map((name, i) => [name, id('f1', i + 1)])) as Record<Case, string>
const EDIFACT = "Content-Type: application/edifact\r\n\r\nUNA:+.? 'UNB+UNOC:3+99903:14+21660:14'"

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

async function as<T>(db: PGlite, role: string, claims: Record<string, unknown> | null, run: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [claims ? JSON.stringify(claims) : ''])
  await db.exec(`set role ${role}`)
  try { return await run() } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`) }
}
const asUser = <T>(db: PGlite, userId: string, run: () => Promise<T>) => as(db, 'authenticated', { sub: userId, role: 'authenticated' }, run)
const rpc = (apply: boolean, limit = 500) => `select public.gridex_ediel_smime_payload_reattribution_v1(${apply}, ${limit}) as r`
const call = async (db: PGlite, apply: boolean, limit = 500) =>
  (await asUser(db, ADMIN, () => db.query<{ r: Record<string, unknown> }>(rpc(apply, limit)))).rows[0].r
const companies = async (db: PGlite) => Object.fromEntries((await db.query<{ id: string; company_id: string | null }>(
  `select id::text, company_id::text from public.ediel_message_payloads where id = any($1::uuid[])`, [Object.values(PAYLOAD)])).rows
  .map(row => [CASES.find(name => PAYLOAD[name] === row.id), row.company_id]))
const audits = async (db: PGlite) => (await db.query<{ entity_id: string } & Record<string, unknown>>(`select company_id, actor_user_id::text actor,
  entity_id, old_values, new_values, metadata->>'reason' reason from public.audit_logs
  where action = 'ediel_smime_payload_company_reattributed' order by entity_id`)).rows

// Expected outcome per candidate: target company and reason.
const EXPECTED: Partial<Record<Case, { target: string | null; reason: string }>> = {
  moved: { target: A, reason: 'verified_link' },
  ambiguous: { target: null, reason: 'linked_companies_ambiguous' },
  correct: { target: C, reason: 'verified_link' },
  upper: { target: A, reason: 'verified_link' },
  nullRaw: { target: null, reason: 'no_verified_link' },
  mailUnverified: { target: null, reason: 'mail_company_unverified' },
  custody: { target: null, reason: 'technical_custody' },
  mixedNull: { target: null, reason: 'linked_companies_ambiguous' },
  ...Object.fromEntries(ACK_CASES.map(name => [name, { target: null, reason: 'ack_unb_attributed' }])),
}

describe('20261208570000 gridex_ediel_smime_payload_reattribution_v1', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    // Once the migration is in the adopted schema capture, the canonical database already holds it.
    const captured = (await db.query<{ present: boolean }>("select to_regprocedure('public.gridex_ediel_smime_payload_reattribution_v1(boolean, integer)') is not null present")).rows[0].present
    if (!captured) await db.exec(MIGRATION)
    await db.exec('set session_replication_role = replica')
    for (const company of [A, B, C]) await seed(db, 'public.companies', { id: company })
    const users: Array<[string, 'platform' | 'plain' | 'company' | 'global_company']> = [
      [ADMIN, 'platform'], [USER, 'plain'], [COMPANY_ADMIN, 'company'], [GLOBAL_COMPANY_ADMIN, 'global_company']]
    for (const [user, kind] of users) {
      await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())`, [user, `${user}@example.invalid`])
      await seed(db, 'public.user_profiles', { id: user, user_status: 'active' })
      if (kind === 'platform') await seed(db, 'public.admin_users', { user_id: user, role: 'platform_admin', is_active: true })
      if (kind !== 'platform' && kind !== 'plain') await seed(db, 'public.user_roles', { user_id: user,
        company_id: kind === 'company' ? C : null, role: 'company_admin', is_active: true, status: 'active' })
    }
    await seed(db, 'public.ediel_mailboxes', { id: SHARED, company_id: null, environment: 'production', mailbox_name: 'shared' })
    await seed(db, 'public.ediel_mailboxes', { id: OWN, company_id: C, environment: 'production', mailbox_name: 'own' })
    await seed(db, 'gridex_ai_processing.decisions', { id: DECISION, company_id: C, list_type: 'AI', purpose: 'ediel_list_reconciliation',
      gdpr_basis: 'fixture', source_reference: 'fixture', source_sha256: 'a'.repeat(64), valid_from: '2026-10-01T00:00:00Z', valid_until: '2027-10-01T00:00:00Z' })
    // Mail company after processing on main.
    // Bound acknowledgements look verified for A; unbound ones carry C like the mail.
    const mailCompany = { moved: A, ambiguous: null, aiBi: C, correct: C, upper: A, nullRaw: null, mailUnverified: null, custody: null,
      mixedNull: A, ...Object.fromEntries(ACK_CASES.map(name => [name, name.endsWith('Bound') ? A : C])), ownMailbox: C, decryptFailed: A } as Record<Case, string | null>
    for (const name of CASES) {
      await seed(db, 'public.inbound_email_messages', { id: MAIL[name], company_id: mailCompany[name], environment: 'production',
        mailbox_id: name === 'ownMailbox' ? OWN : SHARED, ai_processing_decision_id: name === 'aiBi' ? DECISION : null })
    }
    const message = (mail: Case | null, company: string | null, extra: Record<string, unknown> = {}) => seed(db, 'public.ediel_messages', {
      company_id: company, direction: 'inbound', environment: 'production', message_family: 'PRODAT', message_code: 'Z04',
      inbound_email_message_id: mail ? MAIL[mail] : null, ...extra })
    await message('moved', A)
    await message('moved', C, { direction: 'outbound' }) // outbound rows never decide
    await message('ambiguous', A)
    await message('ambiguous', B)
    await message('correct', C)
    await message('upper', A)
    await message('mailUnverified', A)
    await message('custody', null)
    await message('mixedNull', A)
    await message('mixedNull', null)
    await message('decryptFailed', A)
    // Main attributed these by the UNB receiver. related_message_id came from a
    // company-scoped OR match on references and binds nothing either.
    await message(null, A, { id: ORIGINAL, direction: 'outbound' })
    for (const [family, [messageFamily, code]] of Object.entries(UNB_FAMILIES)) {
      await message(`${family}Unbound` as Case, C, { message_family: messageFamily, message_code: code })
      await message(`${family}Bound` as Case, A, { message_family: messageFamily, message_code: code, related_message_id: ORIGINAL })
    }
    for (const name of CASES) {
      await seed(db, 'public.ediel_message_payloads', { id: PAYLOAD[name], company_id: C, ediel_message_id: null, inbound_email_message_id: MAIL[name],
        payload_kind: 'inbound_smime', security_status: name === 'decryptFailed' ? 'decrypt_failed' : 'decrypted', encryption_mode: 'smime',
        raw_payload: name === 'aiBi' ? 'Content-Type: text/plain\r\n\r\nAI;1;99901;Fixture' : name === 'nullRaw' || name === 'decryptFailed' ? null : EDIFACT,
        // EDIEL_SMIME_CERT_COMPANY_ID may be stored in upper case.
        metadata: { matchedCompanyId: name === 'upper' ? ` ${C.toUpperCase()} ` : C, matchedCertificateId: 'cert-c' },
        created_at: '2026-11-01T10:00:00Z' })
    }
    await seed(db, 'gridex_ediel_transport.dsn_observations', { id: DSN, inbound_email_message_id: MAIL.ambiguous, company_id: C,
      environment: 'production', lane: 'generic_journal', source_field: 'raw_email', source_sha256: 'b'.repeat(64),
      report: { transportCorrelation: 'unverified' }, report_sha256: 'c'.repeat(64) })
    await db.exec('set session_replication_role = origin')
  }, 180_000)

  it('is a SECURITY DEFINER with a locked search_path, executable only by authenticated', async () => {
    const security = (await db.query<Record<string, unknown>>(`select p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service_role
      from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0]
    expect(security).toEqual({ prosecdef: true, proconfig: ['search_path=pg_catalog'], anon: false, authenticated: true, service_role: false })
    await expect(as(db, 'anon', null, () => db.query(rpc(false)))).rejects.toThrow(/permission denied/)
    await expect(as(db, 'service_role', { role: 'service_role' }, () => db.query(rpc(true)))).rejects.toThrow(/permission denied/)
  })

  it('the helper schema is closed to every API role, platform admins included', async () => {
    for (const [role, claims] of [['authenticated', { sub: ADMIN, role: 'authenticated' }], ['service_role', { role: 'service_role' }], ['anon', null]] as const) {
      await expect(as(db, role, claims, () => db.query('select * from gridex_ediel_smime_reattribution.scope_v1()'))).rejects.toThrow(/permission denied/)
    }
  })

  it('refuses everyone but an active platform admin with an allowed session', async () => {
    for (const user of [USER, COMPANY_ADMIN, GLOBAL_COMPANY_ADMIN]) {
      for (const apply of [false, true]) {
        await expect(asUser(db, user, () => db.query(rpc(apply)))).rejects.toThrow(/smime_payload_reattribution_platform_admin_required/)
      }
    }
    await expect(as(db, 'authenticated', { sub: ADMIN, role: 'authenticated', session_id: '00000000-0000-4000-8000-000000000999' },
      () => db.query(rpc(false)))).rejects.toThrow(/smime_payload_reattribution_session_required/)
  })

  it('the dry run gives every branch its target and reason, shows what it leaves out, and changes nothing', async () => {
    const before = await companies(db)
    const dry = await call(db, false)
    expect(dry.totals).toEqual({ candidates: 18, toChange: 17, toVerifiedCompany: 2, toNull: 15, alreadyCorrect: 1,
      inboundSmimeWithCompany: 21, notCandidates: 3 })
    const rows = dry.rows as Array<{ payloadId: string; targetCompanyId: string | null; reason: string; change: boolean; currentCompanyId: string }>
    expect(Object.fromEntries(rows.map(row => [CASES.find(name => PAYLOAD[name] === row.payloadId), { target: row.targetCompanyId, reason: row.reason }])))
      .toEqual(EXPECTED)
    expect(rows.every(row => row.currentCompanyId === C)).toBe(true)
    expect(rows.map(row => row.change).indexOf(false)).toBe(17)
    expect(dry.related).toEqual({
      aiBiPayloadsTotal: 1, aiBiPayloads: [{ payloadId: PAYLOAD.aiBi, inboundEmailMessageId: MAIL.aiBi, companyId: C }],
      dsnObservationsTotal: 1, dsnObservations: [{ observationId: DSN, inboundEmailMessageId: MAIL.ambiguous, companyId: C }],
      aiBiDecisionsTotal: 1, aiBiDecisions: [{ inboundEmailMessageId: MAIL.aiBi, decisionId: DECISION, companyId: C }],
    })
    expect(JSON.stringify(dry)).not.toContain('UNB+')
    expect((await call(db, false, 2)).rows).toHaveLength(2)
    expect(await companies(db)).toEqual(before)
    expect(await audits(db)).toEqual([])
  })

  it('a row whose company changed between selection and update stops the whole batch', async () => {
    // Simulates a concurrent writer between the pick and the UPDATE: the
    // first audit insert moves the first picked row to B.
    const first = (await call(db, false)).rows as Array<{ payloadId: string }>
    await db.exec(`create function pg_temp.s1g_race() returns trigger language plpgsql as $$ begin
      update public.ediel_message_payloads set company_id = '${B}' where id = '${first[0].payloadId}'; return new; end $$;
      create trigger s1g_race before insert on public.audit_logs for each row execute function pg_temp.s1g_race()`)
    try {
      await expect(call(db, true, 1)).rejects.toThrow(/smime_payload_reattribution_concurrent_change/)
    } finally { await db.exec('drop trigger s1g_race on public.audit_logs') }
    expect((await companies(db))[CASES.find(name => PAYLOAD[name] === first[0].payloadId)!]).toBe(C)
    expect(await audits(db)).toEqual([])
  })

  it('applies in batches with an audit row per change, leaves AI/BI, own-mailbox, undecrypted and correct rows alone, and is idempotent', async () => {
    expect(await call(db, true, 4)).toEqual({ mode: 'apply', changed: 4, remaining: 13 })
    expect(await call(db, true)).toEqual({ mode: 'apply', changed: 13, remaining: 0 })
    expect(await call(db, true)).toEqual({ mode: 'apply', changed: 0, remaining: 0 })
    expect(await companies(db)).toEqual({ ...Object.fromEntries(Object.entries(EXPECTED).map(([name, value]) => [name, value.target])),
      aiBi: C, ownMailbox: C, decryptFailed: C })
    const written = await audits(db)
    expect(written).toHaveLength(17)
    expect(written.find(row => row.entity_id === PAYLOAD.contrlBound)).toEqual({ company_id: null, actor: ADMIN, entity_id: PAYLOAD.contrlBound,
      old_values: { company_id: C }, new_values: { company_id: null }, reason: 'ack_unb_attributed' })
    expect(written.find(row => row.entity_id === PAYLOAD.moved)).toMatchObject({ new_values: { company_id: A }, reason: 'verified_link' })
    expect((await call(db, false)).totals).toMatchObject({ candidates: 1, toChange: 0, alreadyCorrect: 1 })
  })

  it('refuses invalid arguments', async () => {
    for (const limit of [0, 5001]) {
      await expect(call(db, false, limit)).rejects.toThrow(/smime_payload_reattribution_arguments_invalid/)
    }
  })
})
