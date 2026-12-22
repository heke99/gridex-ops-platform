// finding: row 4v (samlad åtgärdsplan 2026-12-19), FK-09 — a meter value is billed in one underlay only
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// The captured tables come from supabase/schema.sql and the migration runs unchanged.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261224640000_meter_value_billed_once.sql', 'utf8')
const report = readFileSync('scripts/sql/meter-value-billed-once-conflicts.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `64000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2)
const pointA = id(10), pointA2 = id(11), pointB = id(12)
const valueX = id(20), valueY = id(21), valueZ = id(22)

let db: PGlite
afterEach(async () => { if (db && !db.closed) await db.close() })

async function setup() {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_billing_source;
  `)
  await db.exec(table('public.billing_underlays'))
  await db.exec(table('public.billing_underlay_items'))
  await db.exec(`alter table public.billing_underlays add primary key (id);`)
  await db.exec(table('gridex_billing_source.underlay_bindings'))
  await db.exec(`alter table gridex_billing_source.underlay_bindings add primary key (underlay_id);`)
  return db
}

let underlaySeq = 100
// An underlay with items, optionally finalized (bound) in the same transaction as the store does.
async function underlay(company: string, point: string, values: string[], options: { bind?: boolean; legacy?: string[] } = {}) {
  const underlayId = id(underlaySeq++)
  await db.query(`insert into public.billing_underlays(id, company_id, customer_id, metering_point_id, underlay_year, underlay_month)
    values ($1,$2,$4,$3,2026,11)`, [underlayId, company, point, company === companyA ? id(30) : id(31)])
  for (const [index, value] of values.entries()) {
    await db.query(`insert into public.billing_underlay_items(company_id, billing_underlay_id, metering_point_id,
      source_normalized_metering_value_id, meter_value_id, period_start, period_end, quantity, unit)
      values ($1,$2,$3,$4,$5,'2026-11-01T00:00:00Z','2026-11-01T01:00:00Z',1,'kWh')`,
    [company, underlayId, point, value, options.legacy?.[index] ?? null])
  }
  if (options.bind !== false) await bind(company, underlayId)
  return underlayId
}

async function bind(company: string, underlayId: string) {
  await db.query(`insert into gridex_billing_source.underlay_bindings(underlay_id, company_id, source_basis, source_basis_hash, exact_total_kwh)
    values ($1,$2,'{}','h',1)`, [underlayId, company])
}

async function billed() {
  return (await db.query<{ company_id: string; metering_point_id: string; source_kind: string; source_value_id: string }>(
    `select company_id, metering_point_id, source_kind, source_value_id from gridex_billing_source.billed_meter_values
     order by company_id, source_kind, source_value_id`)).rows
}

describe('20261224640000 meter value billed once', () => {
  it('records each value of a finalized underlay and refuses the same value in a second finalized underlay', async () => {
    await setup()
    await db.exec(migration)
    const first = await underlay(companyA, pointA, [valueX, valueY])
    expect(await billed()).toEqual([
      { company_id: companyA, metering_point_id: pointA, source_kind: 'normalized_metering_value', source_value_id: valueX },
      { company_id: companyA, metering_point_id: pointA, source_kind: 'normalized_metering_value', source_value_id: valueY },
    ])
    const second = await underlay(companyA, pointA, [valueY, valueZ], { bind: false })
    await expect(bind(companyA, second)).rejects.toMatchObject({ message: 'billing_meter_value_already_billed', code: '23505' })
    // The refused finalization left nothing behind; the first underlay still owns the value.
    expect((await billed()).map(row => row.source_value_id)).toEqual([valueX, valueY])
    expect((await db.query(`select underlay_id from gridex_billing_source.billed_meter_values where source_value_id=$1`, [valueY])).rows)
      .toEqual([{ underlay_id: first }])
  })

  it('allows a value in an unfinalized draft next to a finalized underlay', async () => {
    await setup()
    await db.exec(migration)
    await underlay(companyA, pointA, [valueX])
    await underlay(companyA, pointA, [valueX], { bind: false })
    expect((await billed()).map(row => row.source_value_id)).toEqual([valueX])
  })

  it('keeps companies apart: the same value id in another company does not collide', async () => {
    await setup()
    await db.exec(migration)
    await underlay(companyA, pointA, [valueX])
    await underlay(companyB, pointB, [valueX])
    expect((await billed()).map(row => [row.company_id, row.source_value_id])).toEqual([[companyA, valueX], [companyB, valueX]])
  })

  it('records legacy meter values too and refuses them twice', async () => {
    await setup()
    await db.exec(migration)
    const legacy = id(30)
    await underlay(companyA, pointA, [valueX], { legacy: [legacy] })
    const again = await underlay(companyA, pointA, [valueY], { bind: false, legacy: [legacy] })
    await expect(bind(companyA, again)).rejects.toMatchObject({ message: 'billing_meter_value_already_billed' })
  })

  it('refuses an item whose metering point differs from the underlay', async () => {
    await setup()
    await db.exec(migration)
    const mixed = await underlay(companyA, pointA, [valueX], { bind: false })
    await db.query(`update public.billing_underlay_items set metering_point_id=$1 where billing_underlay_id=$2`, [pointA2, mixed])
    await expect(bind(companyA, mixed)).rejects.toMatchObject({ message: 'billing_meter_value_scope_mismatch', code: '23514' })
  })

  it('cannot be changed or deleted afterwards', async () => {
    await setup()
    await db.exec(migration)
    await underlay(companyA, pointA, [valueX])
    await expect(db.exec(`delete from gridex_billing_source.billed_meter_values`)).rejects.toThrow('billed_meter_values_immutable')
    await expect(db.exec(`update gridex_billing_source.billed_meter_values set source_value_id='${valueZ}'`))
      .rejects.toThrow('billed_meter_values_immutable')
  })

  it('takes over existing finalized underlays', async () => {
    await setup()
    await underlay(companyA, pointA, [valueX, valueY])
    await underlay(companyB, pointB, [valueX])
    await db.exec(migration)
    expect(await billed()).toHaveLength(3)
  })

  it('stops with counts and changes nothing when existing finalized underlays already share a value', async () => {
    await setup()
    const first = await underlay(companyA, pointA, [valueX, valueY])
    const second = await underlay(companyA, pointA, [valueY, valueZ])
    await expect(db.exec(migration)).rejects.toThrow(
      'meter_value_billed_once_existing_conflicts: 1 källvärden i 2 låsta underlag, 0 värden utan giltig mätpunkt')
    await db.exec('rollback')
    // Nothing was created or removed.
    expect((await db.query(`select to_regclass('gridex_billing_source.billed_meter_values') as t`)).rows).toEqual([{ t: null }])
    expect((await db.query(`select count(*)::int as n from public.billing_underlay_items`)).rows).toEqual([{ n: 4 }])
    // The read-only report names the value and both underlays.
    const results = await db.exec(report)
    const conflicts = results.find(result => result.fields.some(field => field.name === 'finding'))!.rows as Array<Record<string, unknown>>
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ finding: 'conflict', company_id: companyA, metering_point_id: pointA, source_value_id: valueY })
    expect([...(conflicts[0].underlay_ids as string[])].sort()).toEqual([first, second].sort())
  })
})
