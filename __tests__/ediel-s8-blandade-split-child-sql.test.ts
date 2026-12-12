// ediel-defect: V2-BLANDADE
// Behaviour of supabase/migrations/20261213200100_ediel_interchange_split_child_per_unh.sql on the complete
// GEN export (PGlite, check_function_bodies = on). An unattributed interchange with one UNH for company X and
// one for company Y gets one company-bound child per UNH. X never sees Y's part, the parent stays unattributed,
// the function requires company_id, refuses anon/authenticated, and no existing guard is weakened.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
// Fångsten på main före 20261213200100 (schema 8bbba44e). Den aktuella schema.sql innehåller redan migreringen.
const PRE_MIGRATION_CAPTURE = '9fc7e8fad0d10acb78f02aa4e794fd726a932861'

const MIGRATION = readFileSync('supabase/migrations/20261213200100_ediel_interchange_split_child_per_unh.sql', 'utf8')
const FN = 'public.gridex_ediel_split_interchange_child_v1(uuid,uuid,text,text)'
const id = (group: string, n: number) => `5f000000-0000-4000-8000-${group}${String(n).padStart(10, '0')}`
const X = id('aa', 1), Y = id('bb', 1), X_USER = id('a0', 1), Y_USER = id('b0', 1), MAILBOX = id('5b', 1), PARENT = id('e1', 1), ATTRIBUTED = id('e1', 2)

const UNA = "UNA:+.? '", UNB = 'UNB+UNOC:3+7350000000001:14+21660:14+261210:1000+ICREF1++23-DDQ-PRODAT'
const msg = (ref: string, doc: string, receiver: string) =>
  `UNH+${ref}+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+${doc}+9'NAD+DO+${receiver}::9'UNT+4+${ref}'`
const MX = msg('M1', 'DOCX', '7300000000001'), MY = msg('M2', 'DOCY', '7300000000002')
const INTERCHANGE = `${UNA}${UNB}'${MX}${MY}UNZ+2+ICREF1'`
const post = (m: string, ref: string) => `${UNA}${UNB}'${m}UNZ+1+ICREF1'`.replace(ref, ref)

async function as<T>(db: PGlite, role: string, claims: Record<string, unknown> | null, run: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [claims ? JSON.stringify(claims) : ''])
  await db.exec(`set role ${role}`)
  try { return await run() } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`) }
}
const split = (db: PGlite, parent: string, company: string | null, raw: string, unh: string) =>
  as(db, 'service_role', { role: 'service_role' }, async () => (await db.query<{ id: string }>(
    `select public.gridex_ediel_split_interchange_child_v1($1::uuid, $2::uuid, $3, $4) id`, [parent, company, raw, unh])).rows[0].id)

describe('20261213200100 V2-BLANDADE: company-bound child per UNH', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await createFullCanonicalDatabase(PRE_MIGRATION_CAPTURE)
    await db.exec('set check_function_bodies = on')
    await db.exec(MIGRATION)
    // Fixture rows only: seeding bypasses unrelated triggers; the function runs with every trigger active.
    await db.exec('set session_replication_role = replica')
    for (const [company, user] of [[X, X_USER], [Y, Y_USER]]) {
      await db.query(`insert into public.companies(id, name, status) values ($1, $2, 'active')`, [company, `Bolag ${company.slice(-2)}`])
      await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())`, [user, `${user}@example.invalid`])
      await db.query(`insert into public.company_memberships(company_id, user_id, status, is_active) values ($1, $2, 'active', true)`, [company, user])
    }
    await db.query(`insert into public.ediel_mailboxes(id, company_id, environment, mailbox_name) values ($1, null, 'test', 'shared')`, [MAILBOX])
    await db.query(`insert into public.inbound_email_messages(id, company_id, mailbox_id, environment, raw_edifact_payload, received_at)
      values ($1, null, $2, 'test', $3, '2026-12-10T09:00:00Z')`, [PARENT, MAILBOX, INTERCHANGE])
    await db.query(`insert into public.inbound_email_messages(id, company_id, mailbox_id, environment, raw_edifact_payload)
      values ($1, $2, $3, 'test', $4)`, [ATTRIBUTED, X, MAILBOX, INTERCHANGE])
    await db.exec('set session_replication_role = origin')
  }, 240_000)

  it('creates one company-bound child per UNH, idempotently, and the parent stays unattributed', async () => {
    const childX = await split(db, PARENT, X, post(MX, 'M1'), MX)
    const childY = await split(db, PARENT, Y, post(MY, 'M2'), MY)
    expect(childX).not.toBe(childY)
    expect(await split(db, PARENT, X, post(MX, 'M1'), MX)).toBe(childX)
    const rows = (await db.query<{ id: string; company_id: string | null; split_parent_id: string | null; split_unh_sha256: string | null; raw_edifact_payload: string }>(
      `select id, company_id, split_parent_id, split_unh_sha256, raw_edifact_payload from public.inbound_email_messages where id = any($1::uuid[]) order by raw_edifact_payload`,
      [[PARENT, childX, childY]])).rows
    const byId = Object.fromEntries(rows.map(row => [row.id, row]))
    expect(byId[PARENT]).toMatchObject({ company_id: null, split_parent_id: null, split_unh_sha256: null })
    expect(byId[childX]).toMatchObject({ company_id: X, split_parent_id: PARENT, split_unh_sha256: createHash('sha256').update(MX).digest('hex') })
    expect(byId[childY]).toMatchObject({ company_id: Y, split_parent_id: PARENT })
    expect(byId[childX].raw_edifact_payload).not.toContain('DOCY')
    expect(byId[childY].raw_edifact_payload).not.toContain('DOCX')
  })

  it('X never sees Y\'s part or the parent, even under a permissive read policy; Y likewise', async () => {
    // The table has only the RESTRICTIVE tenant guard; a permissive policy shows that the guard alone isolates.
    await db.exec(`create policy split_probe_permissive on public.inbound_email_messages for select to authenticated using (true)`)
    await db.exec('set row_security = on')
    const visible = (user: string) => as(db, 'authenticated', { sub: user, role: 'authenticated' }, async () =>
      (await db.query<{ company_id: string; raw: string }>(`select company_id::text, raw_edifact_payload raw from public.inbound_email_messages
        where split_parent_id = $1 or id = $1`, [PARENT])).rows)
    const seenByX = await visible(X_USER), seenByY = await visible(Y_USER)
    expect(seenByX.map(row => row.company_id)).toEqual([X])
    expect(seenByX[0].raw).toContain('DOCX'); expect(JSON.stringify(seenByX)).not.toContain('DOCY')
    expect(seenByY.map(row => row.company_id)).toEqual([Y])
    expect(JSON.stringify(seenByY)).not.toContain('DOCX')
    await db.exec('drop policy split_probe_permissive on public.inbound_email_messages')
  })

  it('requires company_id, refuses foreign bytes, attributed parents, conflicting replays and multi-UNH children', async () => {
    await expect(split(db, PARENT, null, post(MX, 'M1'), MX)).rejects.toThrow(/ediel_split_company_required/)
    const foreign = msg('M9', 'DOCZ', '7300000000009')
    await expect(split(db, PARENT, X, post(foreign, 'M9'), foreign)).rejects.toThrow(/ediel_split_unh_not_in_parent/)
    await expect(split(db, ATTRIBUTED, X, post(MX, 'M1'), MX)).rejects.toThrow(/ediel_split_parent_not_splittable/)
    await expect(split(db, PARENT, Y, post(MX, 'M1'), MX)).rejects.toThrow(/ediel_split_child_conflict/)
    await expect(split(db, PARENT, X, INTERCHANGE, MX)).rejects.toThrow(/ediel_split_child_single_unh_required/)
    // The shape check binds the new columns: no child without a company.
    await expect(db.query(`insert into public.inbound_email_messages(company_id, mailbox_id, environment, split_parent_id, split_unh_sha256)
      values (null, $1, 'test', $2, $3)`, [MAILBOX, PARENT, 'a'.repeat(64)])).rejects.toThrow(/inbound_email_split_child_shape/)
  })

  it('accepts a parent whose segments are separated by line breaks, with the same UNH hash', async () => {
    const crlf = id('e1', 3)
    await db.exec('set session_replication_role = replica')
    await db.query(`insert into public.inbound_email_messages(id, company_id, mailbox_id, environment, raw_edifact_payload)
      values ($1, null, $2, 'test', $3)`, [crlf, MAILBOX, INTERCHANGE.replaceAll("'", "'\r\n")])
    await db.exec('set session_replication_role = origin')
    const child = await split(db, crlf, Y, post(MY, 'M2'), MY)
    expect((await db.query<{ h: string }>(`select split_unh_sha256 h from public.inbound_email_messages where id = $1`, [child])).rows[0].h)
      .toBe(createHash('sha256').update(MY).digest('hex'))
  })

  it('refuses a child for another company on the same parent and UNH and leaves the first child untouched', async () => {
    const childX = await split(db, PARENT, X, post(MX, 'M1'), MX)
    const unh = createHash('sha256').update(MX).digest('hex')
    await expect(split(db, PARENT, Y, post(MX, 'M1'), MX)).rejects.toThrow(/ediel_split_child_conflict/)
    const rows = (await db.query<{ id: string; company_id: string }>(`select id, company_id::text from public.inbound_email_messages
      where split_parent_id = $1 and split_unh_sha256 = $2`, [PARENT, unh])).rows
    expect(rows).toEqual([{ id: childX, company_id: X }])
  })

  it('anon and authenticated cannot call the function', async () => {
    for (const [role, claims] of [['anon', { role: 'anon' }], ['authenticated', { sub: Y_USER, role: 'authenticated' }]] as const) {
      await expect(as(db, role, claims, () => db.query(`select public.gridex_ediel_split_interchange_child_v1($1::uuid, $2::uuid, $3, $4)`,
        [PARENT, Y, post(MY, 'M2'), MY]))).rejects.toThrow(/permission denied/)
    }
  })

  it('is SECURITY DEFINER with a locked search_path and executable only by service_role', async () => {
    const meta = (await db.query<{ secdef: boolean; config: string[]; anon: boolean; auth: boolean; service: boolean; pub: boolean }>(
      `select p.prosecdef secdef, p.proconfig config,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
        has_function_privilege('service_role', p.oid, 'execute') service,
        exists(select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') pub
       from pg_proc p where p.oid = to_regprocedure($1)`, [FN])).rows[0]
    expect(meta).toEqual({ secdef: true, config: ['search_path=pg_catalog'], anon: false, auth: false, service: true, pub: false })
    await expect(as(db, 'authenticated', { sub: X_USER, role: 'authenticated' }, () =>
      db.query(`select public.gridex_ediel_split_interchange_child_v1($1::uuid, $2::uuid, 'x', 'UNH+')`, [PARENT, X]))).rejects.toThrow(/permission denied/)
  })
})
