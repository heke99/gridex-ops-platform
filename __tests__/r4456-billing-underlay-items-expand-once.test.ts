// r4456: månadsskrivningen av fakturaunderlagets rader ska packa upp varje rad en gång.
// Funktionerna är de verkliga ur migreringarna. Provet räknar uppackningar i stället för att mäta tid:
// en extra kolumn med en egen domän anropar en räknare varje gång hela raden packas upp.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bootConstraintDatabase } from './helpers/r443ProductionForm'

const LIMIT = 60_000
const migration = (name: string) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')
const FIX = migration('20261231400000_billing_underlay_items_expand_once.sql')
const WRITER = 'gridex_billing_source.gridex_store_billing_underlay_before_source_v2'
const corrections = migration('20261223820000_billing_underlay_corrections.sql')
const start = corrections.indexOf(`CREATE OR REPLACE FUNCTION ${WRITER}(`)
const PREDECESSOR = corrections.slice(start, corrections.indexOf('\n$$;', start) + 4)

const uuid = (n: number) => `22000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const COMPANY = uuid(1), OTHER = uuid(2), CUSTOMER = uuid(3), POINT = uuid(4), SITE = uuid(5), ACTOR = uuid(6)
const ROWS = 24
const hour = (n: number) => new Date(Date.UTC(2026, 9, 31, 23 + n)).toISOString()
const underlay = { customer_id: CUSTOMER, metering_point_id: POINT, underlay_year: 2026, underlay_month: 11, billing_period_start: '2026-10-31T23:00:00Z', billing_period_end: '2026-11-30T23:00:00Z',
  energy_direction: 'consumption', settlement_type: 'invoice', status: 'pending', readiness_status: 'blocked', total_kwh: '12.5' }
// Raden försöker själv bestämma id och bolag; skrivaren ska alltid sätta sina egna.
const items = Array.from({ length: ROWS }, (_, n) => ({ id: uuid(99), company_id: OTHER, billing_underlay_id: uuid(98), customer_id: CUSTOMER, metering_point_id: POINT,
  period_start: hour(n), period_end: hour(n + 1), quantity_kwh: `0.${n}01`, quantity: `0.${n}01`, unit: 'kWh', status: 'included', warnings: [], energy_direction: 'consumption', settlement_type: 'invoice', metadata: { ordinal: n, note: 'å "ä" ö', source_basis: { version: 1, qualified: true } } }))

type Stored = { id: string; company_id: string; billing_underlay_id: string; metadata: { ordinal: number } } & Record<string, unknown>
let db: PGlite
const definition = async () => (await db.query<{ d: Record<string, unknown> }>(
  `select to_jsonb(p) - 'prosrc' || jsonb_build_object('args', pg_get_function_identity_arguments(oid)) d from pg_proc p where oid = '${WRITER}(uuid,jsonb,jsonb,uuid)'::regprocedure`)).rows[0].d
async function store() {
  await db.exec('truncate public.billing_underlays, public.billing_underlay_items, public.billing_underlay_events; alter sequence public.probe_calls restart')
  const { rows: [{ id }] } = await db.query<{ id: string }>(`select ${WRITER}($1, $2, $3, $4) id`, [COMPANY, JSON.stringify(underlay), JSON.stringify(items), ACTOR])
  const calls = (await db.query<{ n: string }>(`select nextval('public.probe_calls') - 1 n`)).rows[0].n
  const stored = (await db.query<{ r: Stored }>('select to_jsonb(i) r from public.billing_underlay_items i order by period_start')).rows.map((row) => row.r)
  return { id, calls: Number(calls), stored }
}

describe('fakturaunderlagets rader packas upp en gång', () => {
  let before: Awaited<ReturnType<typeof store>>, after: typeof before, columns: number
  let definitionBefore: Record<string, unknown>
  beforeAll(async () => {
    db = await bootConstraintDatabase('main')
    await db.exec(`create sequence public.probe_calls;
      create function public.probe_tick() returns boolean language sql volatile as $f$ select nextval('public.probe_calls') > 0 $f$;
      create domain public.probe as text check (public.probe_tick());
      alter table public.billing_underlay_items add column probe public.probe;
      insert into public.customers(id, company_id) values ('${CUSTOMER}', '${COMPANY}');
      insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id) values ('${POINT}', '${COMPANY}', '${CUSTOMER}', '${SITE}', '735999000000000001')`)
    await db.exec(PREDECESSOR)
    await db.exec(`revoke all on function ${WRITER}(uuid,jsonb,jsonb,uuid) from public`)
    columns = (await db.query<{ n: number }>(`select count(*)::int n from pg_attribute where attrelid = 'public.billing_underlay_items'::regclass and attnum > 0 and not attisdropped`)).rows[0].n
    definitionBefore = await definition()
    before = await store()
    await db.exec(FIX)
    after = await store()
  }, LIMIT)
  afterAll(async () => { await db?.close() })

  it('före rättningen packades varje rad upp en gång per kolumn, efteråt en gång', () => {
    expect(columns).toBeGreaterThan(30)
    expect(before.calls).toBe(ROWS * columns)
    expect(after.calls).toBe(ROWS)
  })

  it('samma rader sparas, med skrivarens eget bolag, underlag och nya id', () => {
    const own = new Set(['id', 'billing_underlay_id', 'created_at', 'updated_at'])
    const comparable = (rows: Stored[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !own.has(key))))
    expect(after.stored).toHaveLength(ROWS)
    expect(comparable(after.stored)).toEqual(comparable(before.stored))
    expect(after.stored.map((row) => row.metadata.ordinal)).toEqual(items.map((item) => item.metadata.ordinal))
    expect(new Set(after.stored.map((row) => row.id)).size).toBe(ROWS)
    expect(after.stored.some((row) => row.id === uuid(99))).toBe(false)
    expect(new Set(after.stored.map((row) => row.company_id))).toEqual(new Set([COMPANY]))
    expect(new Set(after.stored.map((row) => row.billing_underlay_id))).toEqual(new Set([after.id]))
  })

  it('ägare, behörigheter, sökväg och övriga egenskaper är oförändrade', async () => {
    expect(await definition()).toEqual(definitionBefore)
    expect(definitionBefore).toMatchObject({ prosecdef: true, proconfig: ['search_path=public, extensions, pg_temp'] })
  })

  it('en kund i ett annat bolag nekas fortfarande', async () => {
    await expect(db.query(`select ${WRITER}($1, $2, $3, $4)`, [OTHER, JSON.stringify(underlay), JSON.stringify(items), ACTOR])).rejects.toThrow('billing_underlay_customer_tenant_mismatch')
  })

  it('migreringen stoppar om funktionen inte är den kända förbilden', async () => {
    await expect(db.exec(FIX)).rejects.toThrow('billing_underlay_items_predecessor_changed')
    await db.exec('rollback')
  })
})
