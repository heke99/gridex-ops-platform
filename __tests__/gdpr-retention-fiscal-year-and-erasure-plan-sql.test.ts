// finding: GDPR-RET-FY-01, GDPR-ERASE-PLAN-ATT-01
// 1. gridex_customer_retention_until_v1 (20261207200000): BFL 7 kap. 2 § räknas
//    från utgången av räkenskapsåret. Utan räkenskapsårsdata antas senast möjliga
//    slut (händelse + 18 mån). Datumet blir aldrig tidigare än före ändringen.
// 2. gridex_customer_erasure_plan_v1 (20261207200100): supportbilagor redovisas
//    som erase/retain enligt gridex_case_attachment_retention_decision_v1 när den
//    finns (PR #1289), annars oförändrad plan.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ERASURE_FORWARDS, asServiceRole, createGdprDatabase, migration } from './helpers/gdprErasureDatabase'

const RETENTION_FIX = '20261207200000_customer_retention_until_fiscal_year_end.sql'
const PLAN_FIX = '20261207200100_customer_erasure_plan_attachment_retention_decision.sql'

const id = (n: number) => `31000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1)
const customer = id(10)

type Category = { key: string; count: number; action: string; reason?: string; retainUntil?: string; eraseCount?: number; retainCount?: number }
type Plan = { categories: Category[]; erasable: string[] }

// Allowed-from date (1 Jan after the 7th calendar year after the fiscal year end).
const allowedFrom = (fiscalYearEnd: Date) => `${fiscalYearEnd.getUTCFullYear() + 8}-01-01`
// Fiscal year end containing the event for a fiscal year starting in month `startMonth` (1-12).
function fiscalYearEnd(event: Date, startMonth: number) {
  const y = event.getUTCFullYear()
  const m = event.getUTCMonth() + 1
  const endYear = startMonth === 1 ? y : m >= startMonth ? y + 1 : y
  return new Date(Date.UTC(endYear, startMonth - 1, 0))
}

async function withDb(forwards: string[]) {
  const db = await createGdprDatabase({ forwards })
  await db.exec(`set timezone = 'UTC'`)
  await db.query(`insert into public.companies(id, name) values($1, 'A')`, [company])
  return db
}

async function retentionFor(db: PGlite, event: string) {
  await db.query(`delete from public.customers where id = $1`, [customer])
  await db.query(`insert into public.customers(id, company_id, customer_number, name, customer_type, status, archived_at, created_at)
    values($1, $2, 'FY-1', 'Test', 'private', 'archived', $3::timestamptz, $3::timestamptz - interval '1 year')`, [customer, company, event])
  const { rows } = await db.query<{ d: string }>(`select public.gridex_customer_retention_until_v1($1)::text as d`, [customer])
  return rows[0].d
}

// Event dates on the 1st and 15th of every month 2019-2021 plus year boundaries.
const events: string[] = []
for (let y = 2019; y <= 2021; y++) for (let m = 1; m <= 12; m++) for (const d of [1, 15]) events.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
events.push('2020-12-31', '2021-01-01', '2020-02-29')

describe('GDPR-RET-FY-01: lagringstid enligt räkenskapsårets slut', () => {
  let before: PGlite
  let after: PGlite
  beforeAll(async () => {
    before = await withDb(ERASURE_FORWARDS)
    after = await withDb([...ERASURE_FORWARDS, RETENTION_FIX])
  }, 60_000)
  afterAll(async () => { await before?.close(); await after?.close() })

  it('kalenderår: 1 januari år(händelse + 18 mån) + 8, aldrig före BFL-gränsen', async () => {
    expect(await retentionFor(after, '2020-03-15T12:00:00Z')).toBe('2029-01-01')
    expect(await retentionFor(after, '2020-06-30T12:00:00Z')).toBe('2029-01-01')
    expect(await retentionFor(after, '2020-07-01T12:00:00Z')).toBe('2030-01-01')
    for (const event of events) {
      const got = await retentionFor(after, `${event}T12:00:00Z`)
      expect(got >= allowedFrom(fiscalYearEnd(new Date(`${event}T00:00:00Z`), 1)), event).toBe(true)
    }
  })

  it('brutet räkenskapsår (juli–juni, maj–april, sep–aug, 18-månaders första år): aldrig före BFL-gränsen', async () => {
    // Före ändringen gav en händelse 2020-09-01 (räkenskapsår t.o.m. 2021-06-30) 2028-01-01, BFL kräver 2029-01-01.
    expect(await retentionFor(before, '2020-09-01T12:00:00Z')).toBe('2028-01-01')
    expect(await retentionFor(after, '2020-09-01T12:00:00Z')).toBe('2030-01-01')
    for (const startMonth of [5, 7, 9]) {
      for (const event of events) {
        const got = await retentionFor(after, `${event}T12:00:00Z`)
        expect(got >= allowedFrom(fiscalYearEnd(new Date(`${event}T00:00:00Z`), startMonth)), `${startMonth} ${event}`).toBe(true)
      }
    }
    // Förlängt första räkenskapsår (18 mån, BFL 3 kap. 3 §): händelse första dagen, slut 17 mån + resten senare.
    const event = '2020-01-01'
    const longEnd = new Date(Date.UTC(2021, 6, 0)) // 2021-06-30
    expect((await retentionFor(after, `${event}T00:00:00Z`)) >= allowedFrom(longEnd)).toBe(true)
  })

  it('blir aldrig kortare än före ändringen', async () => {
    for (const event of events) {
      const ts = `${event}T12:00:00Z`
      expect((await retentionFor(after, ts)) >= (await retentionFor(before, ts)), event).toBe(true)
    }
  })

  it('kräver exakt föregångare', async () => {
    await expect(after.exec(migration(RETENTION_FIX))).rejects.toThrow(/retention_until_fiscal_year_exact_predecessor_required/)
  })

  it('godtar produktionens föregångare (samma kropp utan kommentarrader), men ingen annan ändring', async () => {
    const prod = await withDb(ERASURE_FORWARDS)
    try {
      const { rows } = await prod.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'gridex_customer_retention_until_v1'`)
      const stripped = rows[0].src.split('\n').filter(line => !line.trim().startsWith('--')).join('\n')
      expect(stripped).not.toBe(rows[0].src)
      expect(createHash('sha256').update(stripped).digest('hex')).toBe('228e23dcf2dfa699ae4581eed35a0955fe7c064c68ac18c0c584d65b4cff052d')
      const recreate = (body: string) => `create or replace function public.gridex_customer_retention_until_v1(p_customer_id uuid) returns date
        language sql stable security definer set search_path = public, pg_catalog, pg_temp as $body$${body}$body$`
      await prod.exec(recreate(stripped.replace('last_activity', 'last_activity ')))
      await expect(prod.exec(migration(RETENTION_FIX))).rejects.toThrow(/retention_until_fiscal_year_exact_predecessor_required/)
      await prod.exec('rollback')
      await prod.exec(recreate(stripped))
      await prod.exec(migration(RETENTION_FIX))
      expect(await retentionFor(prod, '2020-09-01T12:00:00Z')).toBe('2030-01-01')
    } finally {
      await prod.close()
    }
  })
})

describe('GDPR-ERASE-PLAN-ATT-01: planens bilageutfall', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await withDb([...ERASURE_FORWARDS, RETENTION_FIX, PLAN_FIX])
    await db.exec(asServiceRole)
  }, 60_000)
  afterAll(async () => { await db?.close() })
  beforeEach(async () => {
    await db.exec('begin')
    await db.query(`insert into public.customers(id, company_id, customer_number, name, customer_type, status, archived_at, created_at, email)
      values($1, $2, 'PL-1', 'Test', 'private', 'moved', now() - interval '1 year', now() - interval '3 years', 'a@example.test')`, [customer, company])
    for (const [n, name] of ['id-kort.pdf', 'verifikat-1.pdf', 'verifikat-2.pdf'].entries()) {
      await db.query(`insert into public.customer_case_attachments(company_id, customer_id, customer_case_id, public_reference, file_name,
          byte_size, sha256, storage_path, visibility, uploaded_by_kind)
        values($1, $2, gen_random_uuid(), $3, $4, 10, repeat('a', 64), $5, 'internal', 'staff')`,
      [company, customer, `support_attachment_${String(n + 1).padStart(32, '0')}`, name, `${company}/${customer}/${name}`])
    }
  })
  afterEach(async () => { await db.exec('rollback') })

  const plan = async () => (await db.query<{ p: Plan }>(`select public.gridex_customer_erasure_plan_v1($1, $2) as p`, [company, customer])).rows[0].p
  const attachments = (p: Plan) => p.categories.find((c) => c.key === 'support_attachments')
  // Stand-in for #1289's shared check (same signature and return shape): keeps "verifikat" attachments.
  const installDecision = (keepPattern: string) => db.exec(`
    create function public.gridex_case_attachment_retention_decision_v1(p_company_id uuid, p_attachment_id uuid, p_purpose text)
    returns jsonb language sql stable as $$
      select case when a.file_name like '${keepPattern}' then jsonb_build_object('decision', 'keep',
          'reason_codes', jsonb_build_array('accounting_information'), 'retain_until', '2032-12-31')
        else jsonb_build_object('decision', 'eligible', 'reason_codes', '[]'::jsonb, 'retain_until', null) end
      from public.customer_case_attachments a where a.id = p_attachment_id and a.company_id = p_company_id and p_purpose = 'erasure'
    $$`)

  it('utan prövningsfunktionen: oförändrat (alla bilagor erase, inga delräkningar)', async () => {
    const p = await plan()
    expect(attachments(p)).toEqual({ key: 'support_attachments', count: 3, action: 'erase' })
    expect(p.erasable).toContain('support_attachments')
  })

  it('med prövningsfunktionen: erase/retain per bilaga', async () => {
    await installDecision('verifikat%')
    const p = await plan()
    expect(attachments(p)).toEqual({ key: 'support_attachments', count: 3, action: 'erase', eraseCount: 1, retainCount: 2 })
    expect(p.erasable).toContain('support_attachments')
  })

  it('med prövningsfunktionen: alla behålls → retain med senaste retain_until, lämnar erasable', async () => {
    await installDecision('%')
    const p = await plan()
    expect(attachments(p)).toEqual({ key: 'support_attachments', count: 3, action: 'retain', reason: 'attachment_retention',
      retainUntil: '2032-12-31', eraseCount: 0, retainCount: 3 })
    expect(p.erasable).not.toContain('support_attachments')
  })

  it('planhash: delräkningar ingår inte i omfattningen; ändras bara när alla bilagor behålls', async () => {
    const hash = async () => (await db.query<{ h: string }>(`select public.gridex_customer_erasure_scope_hash_v1(
      public.gridex_customer_erasure_scope_v1($1, $2, public.gridex_customer_erasure_plan_v1($1, $2), null)) as h`, [company, customer])).rows[0].h
    const without = await hash()
    await db.exec('savepoint s')
    await installDecision('verifikat%')
    expect(await hash()).toBe(without)
    await db.exec('rollback to savepoint s')
    await installDecision('%')
    expect(await hash()).not.toBe(without)
  })

  it('kräver exakt föregångare', async () => {
    await expect(db.exec(migration(PLAN_FIX))).rejects.toThrow(/erasure_plan_attachment_decision_exact_predecessor_required/)
  })
})
