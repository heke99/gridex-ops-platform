// QB23 (owner request 2026-12-20): contract renewal and end notices.
// Runs the real forward migration 20261224790000 in PostgreSQL (PGlite) over table columns
// from supabase/schema.sql, the real gridex_can_read_company, the binding-end functions of
// migrations 20261224620000/20261224670000 and the existing fixed-term producer list
// (20261212530000). Proves: the 90..60 day window and the company's lead day, the optional
// reminder and the renewal confirmation; no overlap with the existing fixed-term 11 § list;
// a sent notice is final (idempotent, never downgraded) and audited; stale notices are
// cancelled; owner-only settings; RLS lets members read their own company's rows only.
// Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const migration = read('supabase/migrations/20261224790000_contract_renewal_notices.sql')
const termSource = read('supabase/migrations/20261224620000_contract_term_single_source.sql')
const bindingStart = read('supabase/migrations/20261224670000_contract_binding_from_supply_start.sql')
const endNoticeList = read('supabase/migrations/20261212530000_customer_legal_signing_notices_grid.sql')
const tables = ['companies', 'company_memberships', 'audit_logs', 'customers', 'customer_contracts',
  'contract_price_snapshots', 'customer_legal_records', 'platform_table_classification']

const uid = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(901), B = uid(902)
const OWNER_A = uid(1), ADMIN_A = uid(2), OWNER_B = uid(3), DISABLED_OWNER_A = uid(4)
const CUSTOMER_A = uid(101), CUSTOMER_B = uid(102)
const RENEW_A = uid(201), RENEW_B = uid(202), FIXED_A = uid(203), OPEN_A = uid(204), TERMINATED_A = uid(205), LEGACY_A = uid(206)
const LOG_1 = uid(301)
/** Binding start 2026-03-01 + 12 months. */
const END = '2027-03-01'

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

let db: PGlite

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(sql, params)
  expect(rows).toHaveLength(1)
  return rows[0]
}
async function asService<T>(work: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  try {
    return await work()
  } finally {
    await db.query(`select set_config('test.role', '', false)`)
  }
}
async function rpc<T = Row>(name: string, args: unknown[]): Promise<T> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  return (await one<{ result: T }>(`select public.${name}(${placeholders}) as result`, args)).result
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
async function asUser<T>(userId: string | null, role: 'authenticated' | 'anon', work: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('test.uid', $1, false)`, [userId ?? ''])
  await db.exec(`set role ${role}`)
  try {
    return await work()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('test.uid', '', false)`)
  }
}

type DueRow = { company_id: string; contract_id: string; kind: string; source: string; term_end_on: string; due_by: string;
  scheduled_on: string; notice_status: string | null; customer_name: string; follow_on_product_name: string | null;
  price_snapshot_invoice_delivery_method: string | null; lead_days: number }
const due = (today: string, options: { company?: string | null; contract?: string | null; early?: boolean; limit?: number } = {}) =>
  rpc<DueRow[]>('gridex_list_due_contract_renewal_notices_v1',
    [today, options.limit ?? 100, options.company ?? null, options.contract ?? null, options.early ?? false])
const dueKinds = async (today: string, contract: string, early = false) =>
  (await due(today, { contract, early })).map((row) => row.kind).sort()
const record = (args: { company?: string; customer?: string; contract?: string; kind?: string; termEnd?: string; dueBy?: string;
  status: string; channel?: string | null; log?: string | null; task?: string | null; reason?: string | null; details?: Row | null;
  actor?: string | null }) =>
  rpc<Row>('gridex_record_contract_renewal_notice_v1', [args.company ?? A, args.customer ?? CUSTOMER_A, args.contract ?? RENEW_A,
    args.kind ?? 'binding_end_notice', args.termEnd ?? END, args.dueBy ?? addDays(END, -60), args.status, args.channel ?? null,
    args.log ?? null, args.task ?? null, args.reason ?? null, args.details ?? null, args.actor ?? null])
const saveSettings = (args: { company?: string; actor?: string; reminder?: boolean; reminderDays?: number; leadDays?: number;
  product?: string | null; price?: string | null; description?: string | null; noticeMonths?: number | null }) =>
  rpc<Row>('gridex_update_contract_renewal_settings_v1', [args.company ?? A, args.actor ?? OWNER_A, args.reminder ?? true,
    args.reminderDays ?? 30, args.leadDays ?? 75, args.product ?? null, args.price ?? null, args.description ?? null,
    args.noticeMonths ?? null])
const audits = (action: string) => q(`select * from public.audit_logs where action = $1 order by created_at, id`, [action])

const calendarFix = read('supabase/migrations/20261216000713_ediel_contract_notice_calendar.sql')

/**
 * A database with the real migration. timestamptz: customer_contracts.starts_at, ends_at and
 * termination_notice_date as timestamptz (some environments), stored as Swedish midnight. The
 * session runs in UTC so a conversion that ignored Stockholm time would be a day off.
 */
async function createDb(options: { timestamptz: boolean }): Promise<PGlite> {
  const pg = new PGlite()
  await pg.exec(`create schema auth;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;
    set timezone = 'UTC';`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await pg.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await pg.exec(`alter table public.platform_table_classification add primary key (table_name);
    alter table public.customer_contracts add column notice_days integer, add column binding_start_basis text;
    create unique index customers_company_id_id_uidx on public.customers (company_id, id);
    create unique index customer_contracts_company_id_id_uidx on public.customer_contracts (company_id, id);
    alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null,
      alter column action set not null, alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null,
      add constraint audit_logs_actor_type_check check (actor_type in ('user', 'system')),
      add constraint audit_logs_system_actor_check check (actor_user_id is not null or nullif(system_actor, '') is not null);
    grant usage on schema public to anon, authenticated, service_role;`)
  if (options.timestamptz) {
    await pg.exec(`alter table public.customer_contracts alter column starts_at type timestamptz using starts_at::timestamptz,
      alter column ends_at type timestamptz using ends_at::timestamptz,
      alter column termination_notice_date type timestamptz using termination_notice_date::timestamptz;`)
  }
  await pg.exec(schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0])
  await pg.exec(termSource.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_end_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(bindingStart.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_start_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(bindingStart.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_ends_on_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(endNoticeList.match(/CREATE OR REPLACE FUNCTION public\.gridex_list_due_contract_end_notices_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(calendarFix.match(/ALTER FUNCTION public\.gridex_list_due_contract_end_notices_v1[\s\S]*?;/)![0])
  await pg.exec(`create schema gridex_protected_customers;
    create function gridex_protected_customers.hidden_from_caller_v1() returns setof uuid language sql stable as 'select null::uuid where false';`)
  await pg.exec(migration)

  await pg.query(`insert into public.companies(id, name, status) values ($1, 'Bolag A AB', 'active'), ($2, 'Bolag B AB', 'active')`, [A, B])
  await pg.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, disabled_at, removed_at, suspended_at)
    values ($1, $3, 'owner', 'active', true, null, null, null),
           ($1, $4, 'admin', 'active', true, null, null, null),
           ($1, $6, 'owner', 'disabled', false, now(), null, null),
           ($2, $5, 'owner', 'active', true, null, null, null)`, [A, B, OWNER_A, ADMIN_A, OWNER_B, DISABLED_OWNER_A])
  await pg.query(`insert into public.customers(id, company_id, customer_type, full_name, email, invoice_email)
    values ($1, $3, 'private', 'Kund A', 'kund-a@example.test', null), ($2, $4, 'private', 'Kund B', 'kund-b@example.test', null)`,
  [CUSTOMER_A, CUSTOMER_B, A, B])
  const contract = `insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_type,
      binding_months, auto_renew_enabled, ends_at, starts_at, actual_start_date, binding_start_basis, termination_notice_date)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`
  /** A Swedish day as the column stores it: the date itself, or Swedish midnight for timestamptz. */
  const day = (value: string | null) => value === null || !options.timestamptz ? value
    : `${value} 00:00:00 Europe/Stockholm`
  // Renewing, supply-start basis: binding 2026-03-01 + 12 months = 2027-03-01.
  await pg.query(contract, [RENEW_A, A, CUSTOMER_A, 'active', 'Rörligt', 'variable_monthly', 12, true, null, day('2026-02-15'), '2026-03-01', 'supply_start', null])
  await pg.query(contract, [RENEW_B, B, CUSTOMER_B, 'active', 'Fastpris', 'fixed', 12, true, null, day('2026-02-15'), '2026-03-01', 'supply_start', null])
  // Fixed term: the existing producer owns its 11 § notice.
  await pg.query(contract, [FIXED_A, A, CUSTOMER_A, 'signed', 'Fastpris 1 år', 'fixed', 12, false, day(END), day('2026-03-01'), null, 'supply_start', null])
  await pg.query(contract, [OPEN_A, A, CUSTOMER_A, 'active', 'Tillsvidare', 'variable_monthly', null, false, null, day('2026-03-01'), null, 'supply_start', null])
  await pg.query(contract, [TERMINATED_A, A, CUSTOMER_A, 'active', 'Uppsagt', 'variable_monthly', 12, true, null, day('2026-03-01'), null, 'supply_start', day('2026-11-01')])
  // Existing contract (no basis): binding from starts_at, 2026-01-31 + 13 months clamps to 2027-02-28.
  await pg.query(contract, [LEGACY_A, A, CUSTOMER_A, 'active', 'Äldre', 'variable_monthly', 13, true, null, day('2026-01-31'), '2026-02-20', null, null])
  return pg
}

beforeAll(async () => { db = await createDb({ timestamptz: false }) }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from public.contract_renewal_notices; delete from public.company_contract_renewal_settings;
    delete from public.audit_logs; delete from public.customer_legal_records;
    update public.customer_contracts set termination_notice_date = null, status = 'active', auto_renew_enabled = true where id = '${RENEW_A}';`)
})

describe('due list windows', () => {
  it('lists the 11 § notice from 90 to 60 days before the binding end, never at 91 or 59', async () => {
    await asService(async () => {
      expect(await dueKinds(addDays(END, -91), RENEW_A, true)).toEqual([])
      expect(await dueKinds(addDays(END, -90), RENEW_A, true)).toEqual(['binding_end_notice'])
      expect(await dueKinds(addDays(END, -60), RENEW_A, true)).toEqual(['binding_end_notice'])
      expect(await dueKinds(addDays(END, -59), RENEW_A, true)).toEqual([])
      const [row] = await due(addDays(END, -60), { contract: RENEW_A, early: true })
      expect(row).toMatchObject({ company_id: A, kind: 'binding_end_notice', source: 'renewing', term_end_on: END,
        due_by: addDays(END, -60), scheduled_on: addDays(END, -75), customer_name: 'Kund A', lead_days: 75 })
    })
  })

  it('without "early" the runner starts on the company lead day (default 75)', async () => {
    await asService(async () => {
      expect(await dueKinds(addDays(END, -76), RENEW_A)).toEqual([])
      expect(await dueKinds(addDays(END, -75), RENEW_A)).toEqual(['binding_end_notice'])
      await saveSettings({ leadDays: 88 })
      expect(await dueKinds(addDays(END, -88), RENEW_A)).toEqual(['binding_end_notice'])
      expect(await dueKinds(addDays(END, -89), RENEW_A)).toEqual([])
    })
  })

  it('lists the reminder from the reminder day to the day before the end, and the confirmation for 30 days after', async () => {
    await asService(async () => {
      expect(await dueKinds(addDays(END, -31), RENEW_A)).toEqual([])
      expect(await dueKinds(addDays(END, -30), RENEW_A)).toEqual(['term_end_reminder'])
      expect(await dueKinds(addDays(END, -1), RENEW_A)).toEqual(['term_end_reminder'])
      expect(await dueKinds(END, RENEW_A)).toEqual(['renewal_confirmation'])
      expect(await dueKinds(addDays(END, 30), RENEW_A)).toEqual(['renewal_confirmation'])
      expect(await dueKinds(addDays(END, 31), RENEW_A)).toEqual([])
      await saveSettings({ reminder: false })
      expect(await dueKinds(addDays(END, -30), RENEW_A)).toEqual([])
      await saveSettings({ reminder: true, reminderDays: 59 })
      expect(await dueKinds(addDays(END, -59), RENEW_A)).toEqual(['term_end_reminder'])
    })
  })

  it('uses the binding end of an existing contract (starts_at, month end clamped)', async () => {
    await asService(async () => {
      const legacyEnd = '2027-02-28'
      expect(await dueKinds(addDays(legacyEnd, -90), LEGACY_A, true)).toEqual(['binding_end_notice'])
      expect(await dueKinds(addDays(legacyEnd, -91), LEGACY_A, true)).toEqual([])
      expect((await due(addDays(legacyEnd, -90), { contract: LEGACY_A, early: true }))[0].term_end_on).toBe(legacyEnd)
    })
  })

  it('never lists terminated, non-renewing open-ended or other-company contracts', async () => {
    await asService(async () => {
      const today = addDays(END, -70)
      const rows = await due(today, { company: A, early: true })
      expect(rows.map((row) => row.contract_id).sort()).toEqual([LEGACY_A, RENEW_A].sort())
      expect(rows.every((row) => row.company_id === A)).toBe(true)
      expect((await due(today, { company: B, early: true })).map((row) => row.contract_id)).toEqual([RENEW_B])
    })
  })

  it('does not overlap with the existing fixed-term 11 § list on any day', async () => {
    await asService(async () => {
      await saveSettings({ reminderDays: 59 })
      for (let offset = -100; offset <= 40; offset += 1) {
        const today = addDays(END, offset)
        const mine = await due(today, { contract: FIXED_A, early: true })
        expect(mine.filter((row) => row.kind !== 'term_end_reminder')).toEqual([])
        const existing = (await rpc<Array<{ contract_id: string }>>('gridex_list_due_contract_end_notices_v1', [today, 500]))
          .filter((row) => row.contract_id === FIXED_A)
        if (existing.length > 0) expect(mine).toEqual([])
        expect(existing.length > 0).toBe(offset >= -90 && offset <= -60)
        const renewingInExisting = (await rpc<Array<{ contract_id: string }>>('gridex_list_due_contract_end_notices_v1', [today, 500]))
          .some((row) => row.contract_id === RENEW_A || row.contract_id === RENEW_B)
        expect(renewingInExisting).toBe(false)
      }
    })
  })

  it('bounds the limit and refuses callers other than service_role through grants', async () => {
    await asService(async () => {
      expect(await due(addDays(END, -70), { early: true, limit: 1 })).toHaveLength(1)
    })
    expect(await failure(asUser(OWNER_A, 'authenticated', () => due(addDays(END, -70))))).toMatch(/permission denied/)
  })
})

describe('recording a notice', () => {
  it('is idempotent: a sent notice is final and never listed again', async () => {
    await asService(async () => {
      const held = await record({ status: 'held_unverified_sender', reason: 'verified_sender_required', details: { reasons: ['verified_sender_required'] } })
      expect(held).toMatchObject({ status: 'held_unverified_sender', held_reason: 'verified_sender_required', unchanged: false })
      expect((await due(addDays(END, -70), { contract: RENEW_A, early: true }))[0].notice_status).toBe('held_unverified_sender')
      const sent = await record({ status: 'sent', channel: 'email', log: LOG_1 })
      expect(sent).toMatchObject({ status: 'sent', channel: 'email', communication_log_id: LOG_1, held_reason: null, unchanged: false })
      expect(sent.sent_at).toBeTruthy()
      const again = await record({ status: 'failed', reason: 'later failure', details: { overwritten: true } })
      expect(again).toMatchObject({ status: 'sent', unchanged: true })
      expect(again.details).not.toHaveProperty('overwritten')
      const completed = await record({ status: 'sent', channel: 'post', log: null, details: { legal_record_pending: true } })
      expect(completed).toMatchObject({ status: 'sent', channel: 'email', communication_log_id: LOG_1, sent_at: sent.sent_at, unchanged: true })
      expect(completed.details).toMatchObject({ legal_record_pending: true, reasons: ['verified_sender_required'] })
      expect(await due(addDays(END, -70), { contract: RENEW_A, early: true })).toEqual([])
      expect(await q(`select id from public.contract_renewal_notices`)).toHaveLength(1)
      expect((await audits('contract_renewal_notice.status_changed')).map((row) => row.new_status)).toEqual(['held_unverified_sender', 'sent'])
    })
  })

  it('requires evidence for sent and the contract of the same company and customer', async () => {
    await asService(async () => {
      expect(await failure(record({ status: 'sent', channel: 'email' }))).toMatch(/contract_renewal_notice_sent_evidence_required/)
      expect(await failure(record({ status: 'sent' }))).toMatch(/contract_renewal_notice_sent_evidence_required/)
      expect(await failure(record({ company: B, customer: CUSTOMER_B, status: 'scheduled' }))).toMatch(/contract_renewal_notice_contract_not_found/)
      expect(await failure(record({ customer: CUSTOMER_B, status: 'scheduled' }))).toMatch(/contract_renewal_notice_contract_not_found/)
      expect(await failure(record({ status: 'unknown' }))).toMatch(/contract_renewal_notice_status_invalid/)
      expect(await failure(record({ kind: 'other', status: 'scheduled' }))).toMatch(/contract_renewal_notice_kind_invalid/)
    })
    expect(await failure(record({ status: 'scheduled' }))).toMatch(/contract_renewal_notice_service_role_required/)
  })

  it('records post as sent without a communication log and keeps the operator', async () => {
    await asService(async () => {
      const posted = await record({ status: 'sent', channel: 'post', actor: ADMIN_A })
      expect(posted).toMatchObject({ status: 'sent', channel: 'post', sent_by: ADMIN_A })
      const [audit] = await audits('contract_renewal_notice.status_changed')
      expect(audit).toMatchObject({ actor_user_id: ADMIN_A, actor_type: 'user', system_actor: null, company_id: A })
    })
  })

  it('records the binding end and the renewal once, with the 17 § note', async () => {
    await asService(async () => {
      await record({ kind: 'renewal_confirmation', dueBy: addDays(END, 30), status: 'held_unverified_sender', reason: 'verified_sender_required' })
      await record({ kind: 'renewal_confirmation', dueBy: addDays(END, 30), status: 'sent', channel: 'email', log: LOG_1 })
      const renewed = await audits('customer_contract.binding_ended_renewed')
      expect(renewed).toHaveLength(1)
      expect(renewed[0]).toMatchObject({ company_id: A, entity_id: RENEW_A, resource_type: 'customer_contract' })
      expect(JSON.stringify(renewed[0].metadata)).toContain('12 kap. 17 §')
    })
  })
})

describe('cancelling stale notices', () => {
  it('cancels open notices of a terminated contract, keeps sent ones, and audits', async () => {
    await asService(async () => {
      await record({ status: 'held_unverified_sender', reason: 'verified_sender_required' })
      await record({ kind: 'term_end_reminder', dueBy: addDays(END, -1), status: 'sent', channel: 'email', log: LOG_1 })
      await db.query(`update public.customer_contracts set termination_notice_date = '2026-12-01' where id = $1`, [RENEW_A])
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -70), 100])).toBe(1)
      const rows = await q<{ kind: string; status: string; held_reason: string | null }>(
        `select kind, status, held_reason from public.contract_renewal_notices order by kind`)
      expect(rows).toEqual([
        { kind: 'binding_end_notice', status: 'cancelled', held_reason: 'contract_terminated' },
        { kind: 'term_end_reminder', status: 'sent', held_reason: null },
      ])
      expect((await audits('contract_renewal_notice.status_changed')).at(-1)).toMatchObject({ new_status: 'cancelled', company_id: A })
    })
  })

  it('cancels when the contract stops renewing or a reminder window passes; leaves a valid notice alone', async () => {
    await asService(async () => {
      await record({ status: 'scheduled' })
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -70), 100])).toBe(0)
      await record({ kind: 'term_end_reminder', dueBy: addDays(END, -1), status: 'held_unverified_sender', reason: 'verified_sender_required' })
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [END, 100])).toBe(1)
      await db.query(`update public.customer_contracts set auto_renew_enabled = false where id = $1`, [RENEW_A])
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -70), 100])).toBe(1)
      expect((await q(`select held_reason from public.contract_renewal_notices order by held_reason`)).map((row) => row.held_reason))
        .toEqual(['contract_not_renewing', 'window_passed'])
    })
  })
})

describe('owner-only settings', () => {
  it('saves for an active owner only, validates and audits old and new values', async () => {
    await asService(async () => {
      expect(await failure(saveSettings({ actor: ADMIN_A }))).toMatch(/contract_renewal_settings_owner_required/)
      expect(await failure(saveSettings({ actor: DISABLED_OWNER_A }))).toMatch(/contract_renewal_settings_owner_required/)
      expect(await failure(saveSettings({ actor: OWNER_B }))).toMatch(/contract_renewal_settings_owner_required/)
      expect(await failure(saveSettings({ leadDays: 64 }))).toMatch(/contract_renewal_settings_lead_days_invalid/)
      expect(await failure(saveSettings({ leadDays: 91 }))).toMatch(/contract_renewal_settings_lead_days_invalid/)
      expect(await failure(saveSettings({ reminderDays: 6 }))).toMatch(/contract_renewal_settings_reminder_days_invalid/)
      expect(await failure(saveSettings({ reminderDays: 60 }))).toMatch(/contract_renewal_settings_reminder_days_invalid/)
      expect(await failure(saveSettings({ product: 'Rörligt månadspris' }))).toMatch(/contract_renewal_settings_follow_on_incomplete/)
      expect(await failure(saveSettings({ description: 'Utan bindning' }))).toMatch(/contract_renewal_settings_follow_on_incomplete/)
      expect(await failure(saveSettings({ noticeMonths: 1 }))).toMatch(/contract_renewal_settings_follow_on_incomplete/)
      expect(await failure(saveSettings({ product: 'Rörligt månadspris', price: 'Prislista rörligt', noticeMonths: 13 })))
        .toMatch(/contract_renewal_settings_notice_months_invalid/)
      const saved = await saveSettings({ product: '  Rörligt   månadspris ', price: 'Prislista rörligt månadspris, se webbplatsen', leadDays: 80,
        noticeMonths: 1 })
      expect(saved).toMatchObject({ company_id: A, follow_on_product_name: 'Rörligt månadspris', notice_lead_days: 80, updated_by: OWNER_A,
        follow_on_notice_months: 1 })
      expect((await due(addDays(END, -70), { contract: RENEW_A }))[0]).toMatchObject({ follow_on_product_name: 'Rörligt månadspris',
        follow_on_notice_months: 1 })
      await saveSettings({ leadDays: 70 })
      const rows = await audits('contract_renewal_settings.updated')
      expect(rows).toHaveLength(2)
      expect(rows[0].old_values).toBeNull()
      expect(rows[1].old_values).toMatchObject({ notice_lead_days: 80, follow_on_product_name: 'Rörligt månadspris' })
      expect(rows[1].new_values).toMatchObject({ notice_lead_days: 70, follow_on_product_name: null })
      expect((await due(addDays(END, -70), { contract: RENEW_A }))[0].lead_days).toBe(70)
    })
    expect(await failure(saveSettings({}))).toMatch(/contract_renewal_settings_service_role_required/)
  })
})

describe('row level security and the overview', () => {
  it('lets members read their own company only and nobody write directly', async () => {
    await asService(async () => {
      await record({ status: 'scheduled' })
      await record({ company: B, customer: CUSTOMER_B, contract: RENEW_B, status: 'scheduled' })
      await saveSettings({})
      await saveSettings({ company: B, actor: OWNER_B })
    })
    const seenByA = await asUser(OWNER_A, 'authenticated', () => q(`select company_id from public.contract_renewal_notices`))
    expect(seenByA.map((row) => row.company_id)).toEqual([A])
    const settingsByB = await asUser(OWNER_B, 'authenticated', () => q(`select company_id from public.company_contract_renewal_settings`))
    expect(settingsByB.map((row) => row.company_id)).toEqual([B])
    expect(await failure(asUser(OWNER_A, 'authenticated', () =>
      q(`update public.contract_renewal_notices set status = 'sent'`)))).toMatch(/permission denied/)
    expect(await failure(asUser(OWNER_A, 'authenticated', () =>
      q(`insert into public.company_contract_renewal_settings(company_id) values ($1)`, [A])))).toMatch(/permission denied/)
    expect(await failure(asUser(null, 'anon', () => q(`select * from public.contract_renewal_notices`)))).toMatch(/permission denied/)
    expect(await q(`select table_name, kind from public.platform_table_classification order by table_name`)).toEqual([
      { table_name: 'company_contract_renewal_settings', kind: 'tenant' },
      { table_name: 'contract_renewal_notices', kind: 'tenant' },
    ])
  })

  it('returns the company\'s own contracts with notices and the existing producer record', async () => {
    await asService(async () => {
      await record({ status: 'held_unverified_sender', reason: 'verified_sender_required', details: { reasons: ['verified_sender_required'] } })
      await db.query(`insert into public.customer_legal_records(company_id, customer_id, contract_id, kind, occurred_on, due_by, details, legal_basis)
        values ($1, $2, $3, 'contract_end_notice', '2026-12-10', $4, '{"channel":"manual_review_required","noticeReference":"task-1"}', 'ellagen (1997:857) 9 kap. 15 §')`,
      [A, CUSTOMER_A, FIXED_A, addDays(END, -60)])
      const overview = await rpc<Array<Row & { notices: Row[] }>>('gridex_list_contract_term_overview_v1', [A, addDays(END, -70), 120, 100])
      expect(overview.map((row) => row.contract_id).sort()).toEqual([FIXED_A, LEGACY_A, RENEW_A, TERMINATED_A].sort())
      const renewing = overview.find((row) => row.contract_id === RENEW_A)!
      expect(renewing.notices).toEqual([expect.objectContaining({ kind: 'binding_end_notice', status: 'held_unverified_sender',
        reasons: ['verified_sender_required'] })])
      expect(overview.find((row) => row.contract_id === FIXED_A)).toMatchObject({ source: 'fixed_term',
        end_notice_record: { channel: 'manual_review_required', notice_reference: 'task-1' } })
      const single = await rpc<Row[]>('gridex_list_contract_term_overview_v1', [B, addDays(END, -70), 120, 100, RENEW_A])
      expect(single).toEqual([])
    })
  })
})

describe('one contract\'s notice source and the fixed-term prepared notice', () => {
  it('returns the facts, the notices and the existing producer records of the company\'s own contract only', async () => {
    await asService(async () => {
      await db.query(`insert into public.customer_legal_records(company_id, customer_id, contract_id, kind, occurred_on, due_by, details, legal_basis)
        values ($1, $2, $3, 'contract_end_notice', '2026-12-10', $4, $5, 'ellagen (1997:857) 9 kap. 15 §')`,
      [A, CUSTOMER_A, FIXED_A, addDays(END, -60), { channel: 'manual_review_required', contractEndsOn: END, noticeReference: uid(777) }])
      await record({ contract: FIXED_A, kind: 'fixed_term_end_notice', dueBy: addDays(END, -60), status: 'sent', channel: 'email', log: LOG_1,
        task: uid(777), actor: ADMIN_A })
      const source = await rpc<Row & { notices: Row[]; end_notice_records: Row[] }>('gridex_get_contract_notice_source_v1', [A, FIXED_A])
      expect(source).toMatchObject({ company_id: A, contract_id: FIXED_A, source: 'fixed_term', term_end_on: END, customer_name: 'Kund A',
        follow_on_product_name: null, lead_days: 75 })
      expect(source.notices).toEqual([expect.objectContaining({ kind: 'fixed_term_end_notice', status: 'sent', operator_task_id: uid(777),
        communication_log_id: LOG_1 })])
      expect(source.end_notice_records).toEqual([expect.objectContaining({ channel: 'manual_review_required', contract_ends_on: END,
        notice_reference: uid(777) })])
      expect(await rpc('gridex_get_contract_notice_source_v1', [B, FIXED_A])).toBeNull()
      expect(await rpc('gridex_list_pending_contract_end_notice_receipts_v1', [10])).toEqual([])
      await record({ contract: FIXED_A, kind: 'fixed_term_end_notice', dueBy: addDays(END, -60), status: 'sent', channel: 'email', log: LOG_1,
        details: { legal_record_pending: true } })
      expect(await rpc('gridex_list_pending_contract_end_notice_receipts_v1', [10])).toEqual([expect.objectContaining({ company_id: A,
        contract_id: FIXED_A, term_end_on: END, communication_log_id: LOG_1, operator_task_id: uid(777), sent_by: ADMIN_A })])
      await record({ contract: FIXED_A, kind: 'fixed_term_end_notice', dueBy: addDays(END, -60), status: 'sent', channel: 'email', log: LOG_1,
        details: { legal_record_pending: false } })
      expect(await rpc('gridex_list_pending_contract_end_notice_receipts_v1', [10])).toEqual([])
      // The prepared fixed-term notice is never in the runner's list.
      for (const offset of [-90, -75, -60, -30, 0]) {
        expect((await due(addDays(END, offset), { contract: FIXED_A, early: true })).map((row) => row.kind))
          .not.toContain('fixed_term_end_notice')
      }
    })
  })

  it('cancels an open fixed-term notice when the contract is no longer fixed term', async () => {
    await asService(async () => {
      await record({ contract: FIXED_A, kind: 'fixed_term_end_notice', dueBy: addDays(END, -60), status: 'held_unverified_sender',
        reason: 'verified_sender_required' })
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -70), 100])).toBe(0)
      await db.query(`update public.customer_contracts set ends_at = null where id = $1`, [FIXED_A])
      try {
        expect(await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -70), 100])).toBe(1)
        expect((await one(`select held_reason from public.contract_renewal_notices where contract_id = $1`, [FIXED_A])).held_reason)
          .toBe('contract_not_fixed_term')
      } finally {
        await db.query(`update public.customer_contracts set ends_at = $2 where id = $1`, [FIXED_A, END])
      }
    })
  })
})

describe('timestamptz contract dates (some environments)', () => {
  let dateDb: PGlite
  let tzDb: PGlite
  beforeAll(async () => {
    dateDb = db
    tzDb = await createDb({ timestamptz: true })
  }, 60_000)
  afterAll(async () => {
    db = dateDb
    await tzDb?.close()
  })
  const snapshot = async (target: PGlite, work: () => Promise<unknown>) => {
    db = target
    try {
      return await asService(work)
    } finally {
      db = dateDb
    }
  }

  it('stores the three columns as timestamptz and runs the session in UTC', async () => {
    const types = (await tzDb.query<{ column_name: string; data_type: string }>(`select column_name, data_type from information_schema.columns
      where table_name = 'customer_contracts' and column_name in ('starts_at', 'ends_at', 'termination_notice_date') order by column_name`)).rows
    expect(types.map((row) => row.data_type)).toEqual(['timestamp with time zone', 'timestamp with time zone', 'timestamp with time zone'])
    expect((await tzDb.query<{ tz: string }>(`select current_setting('TimeZone') as tz`)).rows[0].tz).toBe('UTC')
  })

  it('gives the same due list, term ends and overview as date columns on every day', async () => {
    for (let offset = -95; offset <= 35; offset += 1) {
      const today = addDays(END, offset)
      const list = () => due(today, { early: true, limit: 500 })
      expect(await snapshot(tzDb, list), today).toEqual(await snapshot(dateDb, list))
      const existing = () => rpc('gridex_list_due_contract_end_notices_v1', [today, 500])
      expect(await snapshot(tzDb, existing), today).toEqual(await snapshot(dateDb, existing))
    }
    const overview = () => rpc<Row[]>('gridex_list_contract_term_overview_v1', [A, addDays(END, -70), 120, 100])
    const tzOverview = await snapshot(tzDb, overview) as Row[]
    expect(tzOverview).toEqual(await snapshot(dateDb, overview))
    expect(Object.fromEntries(tzOverview.map((row) => [row.contract_id, row.term_end_on]))).toMatchObject({
      [RENEW_A]: END, [FIXED_A]: END, [LEGACY_A]: '2027-02-28',
    })
    expect(tzOverview.find((row) => row.contract_id === TERMINATED_A)?.termination_notice_date).toBe('2026-11-01')
    const source = () => rpc<Row>('gridex_get_contract_notice_source_v1', [A, FIXED_A])
    expect(await snapshot(tzDb, source)).toEqual(await snapshot(dateDb, source))
  })

  it('cancels and keeps the same notices with timestamptz columns', async () => {
    const work = async () => {
      await record({ status: 'scheduled' })
      await record({ contract: FIXED_A, kind: 'term_end_reminder', dueBy: addDays(END, -1), status: 'scheduled' })
      const cancelled = await rpc<number>('gridex_cancel_stale_contract_renewal_notices_v1', [addDays(END, -20), 100])
      const rows = await q(`select contract_id, kind, status, held_reason from public.contract_renewal_notices order by kind`)
      await db.exec(`delete from public.contract_renewal_notices; delete from public.audit_logs;`)
      return { cancelled, rows }
    }
    const tz = await snapshot(tzDb, work)
    expect(tz).toEqual(await snapshot(dateDb, work))
    expect(tz).toMatchObject({ cancelled: 0 })
  })
})
