// Plan 13 row 19v, same bug class and method as 20261219550000/551000/580000:
// the GDPR commands that are not audit19-pinned compared staff dates with
// current_date, the UTC date of a Supabase session, and built their case
// references from it. Between Stockholm midnight and 01:00 (winter) or 02:00
// (summer) a request, instruction or reassessment date of the Stockholm day was
// refused as "in the future", a reassessment date of yesterday was accepted,
// the latest reassessment date (Stockholm day + 730) was refused, and the
// reference GDPR-/GDPR18-YYYYMMDD carried yesterday's date.
//
// Runs the real migrations (helpers/gdprErasureDatabase) in PGlite with the
// session in UTC and the database clock pinned to each instant (PGlite reads
// Date.now when a transaction starts), then the forward migration
// 20261219650000. Two companies. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { addCalendarDays, stockholmLocalToUtc } from '@/lib/time/stockholm'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION,
  asServiceRole, createGdprDatabase,
} from './helpers/gdprErasureDatabase'

type Row = Record<string, unknown>
const MIGRATION_PATH = path.join(process.cwd(), 'supabase', 'migrations', '20261219650000_gdpr_staff_dates_stockholm_day.sql')
const FUNCTIONS = [
  'gridex_apply_customer_processing_restriction_v1', 'gridex_customer_restriction_instruction_v1',
  'gridex_customer_restriction_reassessment_v1', 'gridex_record_customer_erasure_instruction_v1',
  'gridex_register_customer_erasure_case_v1',
]

const id = (n: number) => `19500000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = id(1), B = id(2)
const handlerA = id(3), handlerB = id(4)
const customerA = id(10), customerB = id(11)
const tenants = [
  { label: 'company A', company: A, handler: handlerA, customer: customerA },
  { label: 'company B', company: B, handler: handlerB, customer: customerB },
] as const
type Tenant = typeof tenants[number]

let db: PGlite

/** Stockholm midnight that starts the given Stockholm day, as an ISO instant. */
const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth }).toISOString()
}
const shift = (instant: string, seconds: number) => new Date(Date.parse(instant) + seconds * 1000).toISOString()
const compact = (day: string) => day.replaceAll('-', '')

// Stockholm days around both 2026 summer-time changes and in winter. At 00:30
// Stockholm time on each of them the UTC date is still the day before.
const days: Array<[string, string]> = [
  ['a winter day', '2026-12-18'],
  ['the day summer time starts', '2026-03-29'],
  ['the day after summer time starts', '2026-03-30'],
  ['the day summer time ends', '2026-10-25'],
  ['the day after summer time ends', '2026-10-26'],
]

/** One transaction with the database clock (now(), current_date) at the instant; rolled back afterwards. */
async function at<T>(instant: string, body: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(instant))
  try {
    await db.exec('begin')
    try {
      return await body()
    } finally {
      await db.exec('rollback')
    }
  } finally {
    spy.mockRestore()
  }
}

async function call<T = Row>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  await db.exec('savepoint step')
  try {
    const { rows } = await db.query<{ result: T }>(`select public.${fn}(${params}) as result`, args)
    await db.exec('release savepoint step')
    return rows[0].result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}
async function outcome(promise: Promise<unknown>): Promise<string> {
  return promise.then(() => 'ok', (error: { message?: string }) => error.message ?? 'unknown')
}

const register = (t: Tenant, receivedAt: string, gridexRole = 'controller') =>
  call<{ caseId: string; caseReference: string }>('gridex_register_customer_erasure_case_v1', t.company, t.customer, t.handler,
    { requestChannel: gridexRole === 'processor' ? 'controller' : 'customer', gridexRole, receivedAt, requestReference: 'Synthetic-19v' })

const apply = (t: Tenant, overrides: Row) =>
  call<{ restrictionId: string; reference: string }>('gridex_apply_customer_processing_restriction_v1', t.company, t.customer, t.handler, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'objection_pending',
    reason: 'Syntetisk invändning som prövas enligt art. 21.1.', categories: ['contact_channels'], operations: ['communications'],
    reassessmentResponsible: t.handler, ...overrides,
  })

const recordInstruction = async (t: Tenant, receivedAt: string) => {
  const { caseId } = await register(t, '2026-01-02', 'processor')
  return call('gridex_record_customer_erasure_instruction_v1', t.company, caseId, t.handler,
    { reference: 'Elbolag 19v', receivedAt, instructedAction: 'erase' })
}

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, RESTRICTION_COMMANDS_PERMISSION],
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs'],
  })
  await db.query(`insert into public.companies(id, name) values($1, 'Synthetic El AB'), ($2, 'Other Tenant AB')`, [A, B])
  await db.query(`insert into public.test_actor_grants values
    ($1, $3, 'customers.erasure.execute'), ($1, $3, 'customers.restriction.execute'),
    ($2, $4, 'customers.erasure.execute'), ($2, $4, 'customers.restriction.execute')`, [handlerA, handlerB, A, B])
  for (const t of tenants) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, email, status)
      values($1, $2, $3, 'Synthetic Person', 'Synthetic Person', 'private', 'synthetic@example.test', 'moved')`,
    [t.customer, t.company, `S19-${t.label.slice(-1)}`])
  }
  await db.exec(asServiceRole)
  // Supabase sessions run in UTC.
  await db.exec("set timezone = 'UTC'")
}, 120_000)
afterAll(async () => { await db?.close() })

describe('before 20261219650000 the GDPR staff dates followed UTC', () => {
  it.each(days)('%s: at 00:30 Stockholm time the Stockholm day was refused and the reference was yesterday', async (_label, day) => {
    const instant = shift(midnight(day), 30 * 60)
    const yesterday = addCalendarDays(day, -1)

    await at(instant, async () => {
      expect(await outcome(register(tenants[0], day))).toBe('customer_erasure_request_invalid')
      expect((await register(tenants[0], yesterday)).caseReference).toMatch(new RegExp(`^GDPR-${compact(yesterday)}-`))
    })
    await at(instant, async () => {
      expect(await outcome(recordInstruction(tenants[0], day))).toBe('customer_erasure_instruction_invalid')
    })
    await at(instant, async () => {
      expect(await outcome(apply(tenants[0], { reassessmentDue: yesterday }))).toBe('ok')
      expect(await outcome(apply(tenants[0], { reassessmentDue: addCalendarDays(day, 730) }))).toBe('customer_restriction_invalid')
      expect(await outcome(apply(tenants[0], { gridexRole: 'processor', requestChannel: 'controller', reassessmentDue: day,
        instruction: { reference: 'Elbolag 19v', receivedAt: day, instructedAction: 'restrict' } }))).toBe('customer_erasure_instruction_invalid')
      expect((await apply(tenants[0], { reassessmentDue: day })).reference).toMatch(new RegExp(`^GDPR18-${compact(yesterday)}-`))
    })
  })
})

describe('after 20261219650000 the GDPR staff dates follow the Stockholm day', () => {
  beforeAll(async () => {
    await db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8'))
  })

  describe.each(tenants)('$label', (t) => {
    it.each(days)('%s: a request received today is registered from Stockholm midnight with today\'s reference', async (_label, day) => {
      for (const instant of [midnight(day), shift(midnight(day), 30 * 60)]) {
        await at(instant, async () => {
          expect((await register(t, day)).caseReference).toMatch(new RegExp(`^GDPR-${compact(day)}-[0-9A-F]{8}$`))
        })
      }
      await at(shift(midnight(day), -1), async () => {
        expect(await outcome(register(t, day))).toBe('customer_erasure_request_invalid')
        expect((await register(t, addCalendarDays(day, -1))).caseReference).toMatch(new RegExp(`^GDPR-${compact(addCalendarDays(day, -1))}-`))
      })
    })

    it.each(days)('%s: a controller instruction received today is recorded from Stockholm midnight', async (_label, day) => {
      await at(midnight(day), async () => {
        expect(await recordInstruction(t, day)).toMatchObject({ instruction: { receivedAt: day, instructedAction: 'erase' } })
      })
      await at(shift(midnight(day), -1), async () => {
        expect(await outcome(recordInstruction(t, day))).toBe('customer_erasure_instruction_invalid')
      })
    })

    it.each(days)('%s: a restriction takes the Stockholm day for reference, instruction and reassessment window', async (_label, day) => {
      const yesterday = addCalendarDays(day, -1)
      await at(shift(midnight(day), 30 * 60), async () => {
        expect(await outcome(apply(t, { reassessmentDue: yesterday }))).toBe('customer_restriction_invalid')
        expect(await outcome(apply(t, { reassessmentDue: addCalendarDays(day, 731) }))).toBe('customer_restriction_invalid')
        expect(await outcome(apply(t, { reassessmentDue: addCalendarDays(day, 730) }))).toBe('ok')
        const processor = await apply(t, { gridexRole: 'processor', requestChannel: 'controller', reassessmentDue: day,
          instruction: { reference: 'Elbolag 19v', receivedAt: day, instructedAction: 'restrict' } })
        expect(processor.reference).toMatch(new RegExp(`^GDPR18-${compact(day)}-[0-9A-F]{8}$`))
        const { rows } = await db.query<Row>(`select company_id, customer_id, reassessment_due::text as due, instruction ->> 'receivedAt' as received
          from public.customer_processing_restrictions where id = $1`, [processor.restrictionId])
        expect(rows).toEqual([{ company_id: t.company, customer_id: t.customer, due: day, received: day }])
      })
      await at(shift(midnight(day), -1), async () => {
        expect(await outcome(apply(t, { reassessmentDue: yesterday }))).toBe('ok')
        expect(await outcome(apply(t, { reassessmentDue: addCalendarDays(yesterday, 731) }))).toBe('customer_restriction_invalid')
        expect(await outcome(apply(t, { gridexRole: 'processor', requestChannel: 'controller', reassessmentDue: day,
          instruction: { reference: 'Elbolag 19v', receivedAt: day, instructedAction: 'restrict' } }))).toBe('customer_erasure_instruction_invalid')
      })
    })
  })

  it('still finds only the own company\'s customer', async () => {
    await at(midnight('2026-03-29'), async () => {
      expect(await outcome(call('gridex_register_customer_erasure_case_v1', B, customerA, handlerB,
        { requestChannel: 'customer', gridexRole: 'controller', receivedAt: '2026-03-29' }))).toBe('customer_not_found_for_tenant')
      expect(await outcome(call('gridex_apply_customer_processing_restriction_v1', A, customerB, handlerA, {
        gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'objection_pending', reason: 'Syntetisk invändning från fel bolag.',
        categories: ['contact_channels'], operations: ['communications'], reassessmentResponsible: handlerA, reassessmentDue: '2026-03-29',
      }))).toBe('customer_not_found_for_tenant')
    })
  })

  it('no patched function reads current_date and each keeps its profile', async () => {
    const { rows } = await db.query<Row>(`select p.proname, p.prosecdef, p.proconfig, p.provolatile,
        position('current_date' in p.prosrc) > 0 as utc_day,
        position('(now() at time zone ''Europe/Stockholm'')::date' in p.prosrc) > 0 as stockholm_day
      from pg_proc p where p.proname = any($1) order by p.proname`, [FUNCTIONS])
    const profile = (proname: string, prosecdef: boolean, provolatile: string) =>
      ({ proname, prosecdef, proconfig: ['search_path=pg_catalog'], provolatile, utc_day: false, stockholm_day: true })
    expect(rows).toEqual([
      profile('gridex_apply_customer_processing_restriction_v1', true, 'v'),
      profile('gridex_customer_restriction_instruction_v1', false, 's'),
      profile('gridex_customer_restriction_reassessment_v1', false, 's'),
      profile('gridex_record_customer_erasure_instruction_v1', true, 'v'),
      profile('gridex_register_customer_erasure_case_v1', true, 'v'),
    ])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    await expect(db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8')))
      .rejects.toThrow('gdpr_stockholm_day_preimage_changed:public.gridex_customer_restriction_instruction_v1(jsonb,text)')
    await db.exec('rollback')
  })
})

describe('the patched preimages are the bodies in the GEN export', () => {
  it('each preimage hash is the sha256 of the function body in supabase/schema.sql', async () => {
    const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
    const migration = fs.readFileSync(MIGRATION_PATH, 'utf8')
    const { createHash } = await import('node:crypto')
    for (const name of FUNCTIONS) {
      const match = schema.match(new RegExp(`CREATE FUNCTION public\\.${name}\\([^\\n]*\\n(?:    [^\\n]*\\n)*?    AS (\\$_?\\$)([\\s\\S]*?)\\1;\\n`))
      expect(match, name).not.toBeNull()
      const hash = createHash('sha256').update(match![2]).digest('hex')
      expect(migration, name).toContain(`'public.${name}(`)
      expect(migration.slice(migration.indexOf(`'public.${name}(`)).split('\n')[1].trim(), name).toBe(`'${hash}',`)
    }
  })
})
