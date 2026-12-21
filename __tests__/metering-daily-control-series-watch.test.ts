// ediel-defect: G2-ELHANDEL-KONTROLLER, G2-SAKNADE-SERIER (steg 9)
// Matris v55 H-7.4.3-01: elhandlaren kontrollerar dagligen att mätvärdesserierna
// finns, efterlyser saknade värden efter kl. 09.00 dagen efter mätdygnet och
// bevakar den tolfte dagen (helgflytt). Migreringen 20261211000400 körs i PGlite.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dailyMeteringControlDays } from '@/lib/metering/dailyMeteringControl'

const root = path.resolve(import.meta.dirname, '..')
const read = (file: string) => fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8')

const id = (n: number) => `c0a70000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER_A = id(11), CUSTOMER_B = id(12), POINT_A = id(31), POINT_A2 = id(32), POINT_B = id(33)

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.gridex_can_write_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, product_direction text, measurement_type text NOT NULL DEFAULT 'consumption', company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid, updated_at timestamptz);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid, metering_point_id uuid, status text, revoked_at timestamptz);
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text, revoked_at timestamptz, metadata jsonb, updated_at timestamptz);
CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid,
  status text, energy_direction text, actual_start_date date, actual_start_at date, confirmed_start_date date, confirmed_start_at date,
  grid_owner_confirmed_start_at date, ediel_confirmed_start_at date, ends_at date);
CREATE TABLE public.customer_supply_periods (contract_id uuid, customer_contract_id uuid, id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL,
  metering_point_id uuid NOT NULL, start_date date NOT NULL, end_date date, actual_start_date date, actual_end_date date,
  market_start_at timestamptz, market_end_at timestamptz, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid,
  metering_point_id uuid NOT NULL, period_start timestamptz NOT NULL, period_end timestamptz NOT NULL, quantity_kwh numeric NOT NULL DEFAULT 1, direction text NOT NULL DEFAULT 'consumption',
  status text NOT NULL DEFAULT 'stored', revision_status text NOT NULL DEFAULT 'current', billing_status text NOT NULL DEFAULT 'pending_match',
  billing_gate_status text NOT NULL DEFAULT 'pending_match', billing_gate_reasons jsonb NOT NULL DEFAULT '[]', supply_period_id uuid,
  source_type text NOT NULL DEFAULT 'import', quality_status text, source_message_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ediel_messages (id uuid PRIMARY KEY, company_id uuid, message_received_at timestamptz);
CREATE TABLE public.meter_reading_series (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, metering_point_id uuid, period_start timestamptz, period_end timestamptz);
CREATE TABLE public.metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid,
  permission_id uuid, period_start timestamptz, period_end timestamptz, status text, billing_status text, billing_gate_status text,
  billing_gate_reasons jsonb, supply_period_id uuid, updated_at timestamptz);
INSERT INTO public.companies VALUES ('${A}'), ('${B}');
INSERT INTO public.customers VALUES ('${CUSTOMER_A}', '${A}'), ('${CUSTOMER_B}', '${B}');
INSERT INTO public.metering_points (id, company_id, customer_id) VALUES ('${POINT_A}', '${A}', '${CUSTOMER_A}'), ('${POINT_A2}', '${A}', '${CUSTOMER_A}'), ('${POINT_B}', '${B}', '${CUSTOMER_B}');
INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date) VALUES
  ('${A}', '${CUSTOMER_A}', '${POINT_A}', '2027-01-01'), ('${A}', '${CUSTOMER_A}', '${POINT_A2}', '2027-01-01'), ('${B}', '${CUSTOMER_B}', '${POINT_B}', '2027-01-01');
`

let db: PGlite
const control = (company: string, day: string, now: string, finalDue: string | null = null) =>
  db.query<{ r: Record<string, number> }>('SELECT public.gridex_metering_daily_control_v1($1, $2, $3, $4) AS r', [company, day, finalDue, now]).then(r => r.rows[0].r)
const watch = () => db.query<{ company_id: string; metering_point_id: string; status: string; final_due_date: string }>(
  `SELECT company_id, metering_point_id, status, final_due_date::text FROM public.metering_series_watch ORDER BY company_id, metering_point_id`).then(r => r.rows)
const storeDay = (company: string, point: string, customer: string, day: string) => db.query(
  `INSERT INTO public.normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end)
   SELECT $1, $3, $2, h, h + interval '1 hour' FROM generate_series(($4::date)::timestamp AT TIME ZONE 'Europe/Stockholm',
     (($4::date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm') - interval '1 hour', interval '1 hour') h`, [company, point, customer, day])

describe('daglig mätvärdeskontroll och bevakning av saknade serier', () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(fixture)
    for (const file of ['20261211000100_data_attribution_poa_company_point.sql', '20261211000300_metering_value_supply_period_attribution.sql',
      '20261211000400_metering_daily_control_series_watch.sql', '20261218000200_metering_fixed_day.sql',
      '20261218000300_metering_direction_coverage.sql', '20261218000400_metering_watch_supply_recheck.sql',
      '20261219000200_metering_mixed_contract_direction.sql',
      '20261223200000_metering_watch_reception_and_final_value.sql']) await db.exec(read(file))
  }, 30_000)
  afterAll(async () => { await db.close() })

  it('slutdagen är tolfte dagen efter mätdygnet med helgflytt; mätdygnet är gårdagen i svensk tid', () => {
    // 00:30 svensk tid 2027-02-02: mätdygnet är 2027-02-01, tolfte dagen 2027-02-13 är en lördag -> måndag 2027-02-15.
    expect(dailyMeteringControlDays(new Date('2027-02-01T23:30:00Z'))).toEqual({ measurementDay: '2027-02-01', finalDueDate: '2027-02-15' })
    expect(dailyMeteringControlDays(new Date('2027-02-03T12:00:00Z'))).toEqual({ measurementDay: '2027-02-02', finalDueDate: '2027-02-15' })
  })

  it('räknar interna bevakningsdygn även före en månadsrapporterad punkts månadsslut', async () => {
    await db.exec('BEGIN')
    try {
      await db.exec("ALTER TABLE public.metering_points ADD COLUMN IF NOT EXISTS reading_frequency text DEFAULT 'hourly'")
      await db.query("UPDATE public.metering_points SET reading_frequency='monthly' WHERE company_id=$1 AND id=$2", [A, POINT_A2])
      await control(A, '2027-02-01', '2027-02-02T09:00:00+01:00')
      await control(A, '2027-02-02', '2027-02-03T09:00:00+01:00')
      const result = await db.query(`SELECT w.measurement_day::text AS day
        FROM public.metering_series_watch w JOIN public.metering_points p
          ON p.company_id=w.company_id AND p.id=w.metering_point_id
        WHERE w.company_id=$1 AND p.id=$2 AND p.reading_frequency='monthly'
          AND w.status IN ('saknas','efterlys','forsenad') ORDER BY 1`, [A, POINT_A2])
      expect(result.rows).toEqual([{ day: '2027-02-01' }, { day: '2027-02-02' }])
      expect((await watch()).every(row => row.company_id === A)).toBe(true)
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it('bevakar bara dygn som saknar serie, per bolag', async () => {
    await storeDay(A, POINT_A, CUSTOMER_A, '2027-02-01')
    const result = await control(A, '2027-02-01', '2027-02-02T03:25:00+01:00', '2027-02-15')
    expect(result).toMatchObject({ created: 1, requested: 0, open: 1 })
    expect(await watch()).toEqual([{ company_id: A, metering_point_id: POINT_A2, status: 'saknas', final_due_date: '2027-02-15' }])
  })

  it('efterlyser efter kl. 09.00 dagen efter mätdygnet', async () => {
    expect(await control(A, '2027-02-02', '2027-02-02T08:59:00+01:00', '2027-02-15')).toMatchObject({ requested: 0 })
    expect(await control(A, '2027-02-02', '2027-02-02T09:00:00+01:00', '2027-02-15')).toMatchObject({ requested: 1 })
    const rows = (await db.query<{ day: string; status: string }>(
      `SELECT measurement_day::text AS day, status FROM public.metering_series_watch WHERE metering_point_id = $1 ORDER BY 1`, [POINT_A2])).rows
    // Mätdygnet 2027-02-01 efterlyses; 2027-02-02 är ännu inte förfallet.
    expect(rows).toEqual([{ day: '2027-02-01', status: 'efterlys' }, { day: '2027-02-02', status: 'saknas' }])
  })

  it('markerar mottagen när värdena kommer och försenad efter slutdagen', async () => {
    await storeDay(A, POINT_A2, CUSTOMER_A, '2027-02-01')
    expect(await control(A, '2027-02-02', '2027-02-03T03:25:00+01:00', '2027-02-15')).toMatchObject({ received: 1 })
    // 2027-02-02 saknar serie för båda punkterna; efter slutdagen blir de försenade.
    const late = await control(A, '2027-02-15', '2027-02-16T03:25:00+01:00', '2027-02-28')
    expect(late.overdue).toBeGreaterThanOrEqual(2)
    const statuses = (await db.query<{ day: string; status: string }>(
      `SELECT measurement_day::text AS day, status FROM public.metering_series_watch WHERE company_id = $1 AND metering_point_id = $2 ORDER BY 1`,
      [A, POINT_A2])).rows
    expect(statuses.slice(0, 2)).toEqual([{ day: '2027-02-01', status: 'mottagen' }, { day: '2027-02-02', status: 'forsenad' }])
  })

  it('räknar unionen av intervallen: överlappande timme och kvart för halva dygnet täcker inte dygnet', async () => {
    await db.query(`INSERT INTO public.normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end)
      SELECT $1::uuid, $2::uuid, $3::uuid, h, h + interval '1 hour' FROM generate_series('2027-02-20T00:00:00+01:00'::timestamptz, '2027-02-20T11:00:00+01:00', interval '1 hour') h
      UNION ALL
      SELECT $1::uuid, $2::uuid, $3::uuid, q, q + interval '15 minutes' FROM generate_series('2027-02-20T00:00:00+01:00'::timestamptz, '2027-02-20T11:45:00+01:00', interval '15 minutes') q`,
      [A, CUSTOMER_A, POINT_A])
    const covered = (await db.query<{ s: string }>(`SELECT public.gridex_metering_day_coverage_seconds_v1($1, $2, $3,
      '2027-02-20T00:00:00+01:00', '2027-02-21T00:00:00+01:00')::text AS s`, [A, POINT_A, CUSTOMER_A])).rows[0].s
    expect(Number(covered)).toBe(12 * 3600)
  })

  it('rör aldrig ett annat bolags bevakning', async () => {
    const before = (await watch()).filter(row => row.company_id === B)
    expect(before).toEqual([])
    await control(B, '2027-02-01', '2027-02-02T10:00:00+01:00', '2027-02-15')
    const rowsB = (await watch()).filter(row => row.company_id === B)
    expect(rowsB).toEqual([{ company_id: B, metering_point_id: POINT_B, status: 'efterlys', final_due_date: '2027-02-15' }])
  })

  it('tabellen har RLS per bolag med restriktivt bolagsskydd och bolag i unika nyckeln (F-6, F-8)', async () => {
    const rows = (await db.query(`
      SELECT 'policy:' || cmd AS breach FROM unnest(array['r','a','w','d']) AS cmd WHERE NOT EXISTS (
        SELECT 1 FROM pg_policy p WHERE p.polrelid = 'public.metering_series_watch'::regclass AND NOT p.polpermissive
          AND p.polcmd IN (cmd, '*') AND coalesce(pg_get_expr(p.polqual, p.polrelid), '') LIKE '%company_id%')
      UNION ALL
      SELECT 'index:' || i.relname FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
       WHERE x.indrelid = 'public.metering_series_watch'::regclass AND x.indisunique AND NOT x.indisprimary
         AND pg_get_indexdef(x.indexrelid) NOT LIKE '%company_id%'`)).rows
    expect(rows).toEqual([])
  })

  it.each([
    ['2027-03-28', '2027-03-29T07:00:00Z'],
    ['2027-07-14', '2027-07-15T07:00:00Z'],
    ['2027-10-31', '2027-11-01T08:00:00Z'],
  ])('K06 mäter 96 kvartar i fast UTC+01 och bevakar från svensk kl 09 för %s', async (day, due) => {
    const add = (point: string, first: number, last: number) => db.query(
      `INSERT INTO public.normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end)
       SELECT $1, $2, $3, $4::timestamptz + n * interval '15 minutes', $4::timestamptz + (n+1) * interval '15 minutes'
       FROM generate_series($5::int, $6::int) n`, [A, CUSTOMER_A, point, day + 'T00:00:00+01:00', first, last])
    const states = async () => (await db.query(
      'SELECT metering_point_id, status FROM public.metering_series_watch WHERE company_id=$1 AND measurement_day=$2',
      [A, day])).rows
    await add(POINT_A, 0, 95)
    await add(POINT_A2, 0, 91)
    await control(A, day, new Date(Date.parse(due) - 1).toISOString())
    expect(await states()).toEqual([{ metering_point_id: POINT_A2, status: 'saknas' }])
    await control(A, day, due)
    expect(await states()).toEqual([{ metering_point_id: POINT_A2, status: 'efterlys' }])
    await add(POINT_A2, 92, 95)
    await control(A, day, due)
    expect(await states()).toEqual([{ metering_point_id: POINT_A2, status: 'mottagen' }])
  })

  it.each([
    { end: '2027-07-14T23:00:00Z', coversDay: true },
    { end: '2027-07-14T22:00:00Z', coversDay: false },
    { end: null, coversDay: false },
  ])('skiljer K06 från leveransslut $end vid kundbyte under sommaren', async ({ end, coversDay }) => {
    const nextCustomer = id(44)
    const day = '2027-07-14'
    await db.exec('BEGIN')
    try {
      // Use a point without earlier watches, with the same company but two successive customers.
      const point = id(45)
      const previous = id(46)
      const next = id(47)
      await db.query('INSERT INTO public.customers VALUES ($1, $2)', [nextCustomer, A])
      await db.query('INSERT INTO public.metering_points (id, company_id, customer_id) VALUES ($1, $2, $3)', [point, A, nextCustomer])
      await db.query(`INSERT INTO public.customer_supply_periods
        (id, company_id, metering_point_id, customer_id, start_date, end_date, market_start_at, market_end_at, status)
        VALUES ($1, $2, $3, $4, '2027-01-01', '2027-07-14', NULL, $5, 'ended'),
               ($6, $2, $3, $7, '2027-07-15', NULL, $5, NULL, 'active')`,
      [previous, A, point, CUSTOMER_A, end, next, nextCustomer])
      const match = async (start: string) => (await db.query<{ result: unknown }>(
        `SELECT public.gridex_metering_supply_period_match_v1($1, $2, $3, '2027-07-14T23:00:00Z') AS result`,
        [A, point, start])).rows[0].result
      const oldOwner = { status: 'matched', supplyPeriodId: previous, customerId: CUSTOMER_A }
      expect(await match('2027-07-13T23:00:00Z')).toEqual(coversDay ? oldOwner : { status: 'none' })
      expect(await match('2027-07-14T22:00:00Z')).toEqual(coversDay ? oldOwner :
        { status: 'matched', supplyPeriodId: next, customerId: nextCustomer })
      await control(A, day, '2027-07-15T07:00:00Z')
      const rows = await db.query(`SELECT supply_period_id, status FROM public.metering_series_watch
        WHERE company_id=$1 AND metering_point_id=$2 AND measurement_day=$3`, [A, point, day])
      expect(rows.rows).toEqual(coversDay ? [{ supply_period_id: previous, status: 'efterlys' }] : [])
    } finally {
      await db.exec('ROLLBACK')
    }
  })
  it.each([
    { open: false, product: 'production' }, { open: true, product: 'production' },
    { open: false, product: null }, { open: true, product: null },
  ])('skiljer uttag från produktion (öppen: $open, produktriktning: $product)', async ({ open, product }) => {
    await db.exec('BEGIN')
    try {
      const day = '2027-02-23'
      const run = () => control(A, day, '2027-02-24T10:00:00Z')
      const states = async () => (await db.query<{ status: string }>(
        'SELECT status FROM public.metering_series_watch WHERE company_id=$1 AND measurement_day=$2 ORDER BY metering_point_id',
        [A, day])).rows.map(row => row.status)
      await db.query("UPDATE public.metering_points SET product_direction=$2, measurement_type='production' WHERE id=$1", [POINT_A2, product])
      if (open) await run()
      await db.query(`INSERT INTO public.normalized_metering_values
        (company_id, customer_id, metering_point_id, period_start, period_end, direction)
        SELECT company_id, customer_id, id, h, h + interval '15 minutes',
               CASE WHEN h < $2::timestamptz + interval '12 hours' THEN 'consumption' ELSE 'production' END
          FROM public.metering_points CROSS JOIN generate_series($2::timestamptz,
            $2::timestamptz + interval '23 hours 45 minutes', interval '15 minutes') h
         WHERE company_id=$1`, [A, day + 'T00:00:00+01'])
      await run()
      expect(await states()).toEqual(['efterlys', 'efterlys'])
      // Full täckning i fel riktning får inte stänga en produktionsbevakning.
      await db.query(`UPDATE public.normalized_metering_values SET direction='consumption' WHERE company_id=$1
        AND period_start >= $2::timestamptz AND period_start < $2::timestamptz + interval '24 hours'`,
      [A, day + 'T00:00:00+01'])
      await run()
      expect(await states()).toEqual(['mottagen', 'efterlys'])
      await db.query(`UPDATE public.normalized_metering_values SET direction='production'
        WHERE company_id=$1 AND metering_point_id=$2 AND period_start >= $3::timestamptz AND period_start < $3::timestamptz + interval '24 hours'`,
      [A, POINT_A2, day + 'T00:00:00+01'])
      await run()
      expect(await states()).toEqual(['mottagen', 'mottagen'])
    } finally {
      await db.exec('ROLLBACK')
    }
  })
  const mixedStatus = async (day: string) => (await db.query<{ status: string }>(
    'SELECT status FROM public.metering_series_watch WHERE company_id=$1 AND metering_point_id=$2 AND measurement_day=$3',
    [A, POINT_A, day])).rows[0]?.status

  async function mixedContract(direction: 'consumption' | 'production') {
    await db.query("UPDATE public.metering_points SET product_direction='mixed' WHERE id=$1", [POINT_A])
    await db.query(`WITH contract AS (
      INSERT INTO public.customer_contracts (id, company_id, customer_id, metering_point_id, status, energy_direction)
      VALUES (gen_random_uuid(), $1, $2, $3, 'active', $4) RETURNING id)
      UPDATE public.customer_supply_periods SET contract_id=contract.id FROM contract
      WHERE company_id=$1 AND customer_id=$2 AND metering_point_id=$3`, [A, CUSTOMER_A, POINT_A, direction])
  }

  it.each(['consumption', 'production'] as const)('blandad punkt kräver avtalets riktning %s för ny och öppen bevakning', async direction => {
    await db.exec('BEGIN')
    try {
      await mixedContract(direction)
      const day = '2027-02-24'
      const run = () => control(A, day, '2027-02-25T09:00:00Z')
      await storeDay(A, POINT_A, CUSTOMER_A, day)
      const setDirection = (value: string) => db.query(
        'UPDATE public.normalized_metering_values SET direction=$1 WHERE company_id=$2 AND metering_point_id=$3',
        [value, A, POINT_A])
      await setDirection(direction === 'production' ? 'consumption' : 'production')
      await run()
      expect(await mixedStatus(day)).toBe('efterlys')
      await run()
      expect(await mixedStatus(day)).toBe('efterlys')
      await setDirection(direction)
      await db.exec('UPDATE normalized_metering_values SET supply_period_id=gen_random_uuid()')
      await run()
      expect(await mixedStatus(day)).toBe('efterlys')
      // Äldre värden utan period-ID kräver fortfarande exakt kund, punkt, avtal och riktning.
      await db.exec('UPDATE normalized_metering_values SET supply_period_id=NULL')
      await run()
      expect(await mixedStatus(day)).toBe('mottagen')
    } finally { await db.exec('ROLLBACK') }
  })

  it('låter inte oklart eller felaktigt avtal avsluta en öppen bevakning på blandad punkt', async () => {
    await db.exec('BEGIN')
    try {
      await mixedContract('consumption')
      const day = '2027-02-24'
      const run = () => control(A, day, '2027-02-25T07:00:00Z')
      await run()
      await storeDay(A, POINT_A, CUSTOMER_A, day)
      for (const change of [
        'UPDATE customer_supply_periods SET contract_id=NULL',
        'UPDATE customer_supply_periods SET customer_contract_id=gen_random_uuid()',
        "UPDATE customer_contracts SET status='cancelled'",
        "UPDATE customer_contracts SET status='terminated'",
        "UPDATE customer_contracts SET status='expired'",
        "UPDATE customer_contracts SET actual_start_date='2027-02-25'",
        "UPDATE customer_contracts SET ends_at='2027-02-23'",
        'UPDATE customer_contracts SET company_id=gen_random_uuid()',
        'UPDATE customer_contracts SET customer_id=gen_random_uuid()',
        'UPDATE customer_contracts SET metering_point_id=gen_random_uuid()',
      ]) {
        await db.exec('SAVEPOINT mismatch')
        await db.exec(change)
        await control(A, day, '2027-02-25T09:00:00Z')
        expect(await mixedStatus(day), change).toBe('saknas')
        await control(A, day, '2027-03-15T12:00:00Z')
        expect(await mixedStatus(day), change).toBe('saknas')
        await db.exec('ROLLBACK TO mismatch; RELEASE mismatch')
      }
      await db.exec('UPDATE customer_supply_periods SET customer_contract_id=contract_id, contract_id=NULL')
      await run()
      expect(await mixedStatus(day)).toBe('mottagen')
    } finally { await db.exec('ROLLBACK') }
  })

  it('behåller tidigare efterlysning utan ny eskalering om avtalet blir oklart', async () => {
    await db.exec('BEGIN')
    try {
      await mixedContract('consumption')
      const day = '2027-02-24'
      await control(A, day, '2027-02-25T09:00:00Z')
      const evidence = async () => (await db.query(
        'SELECT status, request_due_since, received_at FROM metering_series_watch WHERE company_id=$1 AND metering_point_id=$2 AND measurement_day=$3',
        [A, POINT_A, day])).rows[0]
      const before = await evidence()
      expect(before).toMatchObject({ status: 'efterlys', received_at: null })
      await db.exec('UPDATE customer_supply_periods SET customer_contract_id=gen_random_uuid()')
      await storeDay(A, POINT_A, CUSTOMER_A, day)
      await control(A, day, '2027-03-15T12:00:00Z')
      expect(await evidence()).toEqual(before)
    } finally { await db.exec('ROLLBACK') }
  })

  it('håller ny blandad punkt under utredning tills rätt riktning kan fastställas', async () => {
    await db.exec('BEGIN')
    try {
      const day = '2027-02-24'
      await db.query("UPDATE public.metering_points SET measurement_type='mixed' WHERE id=$1", [POINT_A])
      await storeDay(A, POINT_A, CUSTOMER_A, day)
      await control(A, day, '2027-02-25T09:00:00Z')
      expect(await mixedStatus(day)).toBe('saknas')
      await mixedContract('consumption')
      await db.exec("UPDATE customer_contracts SET status='terminated', ends_at='2027-02-24'")
      await control(A, day, '2027-03-15T12:00:00Z')
      expect(await mixedStatus(day)).toBe('mottagen')
    } finally { await db.exec('ROLLBACK') }
  })

  it('håller isär netto och brutto även på blandade punkter', async () => {
    await db.exec('BEGIN')
    try {
      await mixedContract('consumption')
      const from = '2027-02-24T00:00:00+01'
      const coverage = async () => Number((await db.query<{ s: string }>(
        `SELECT public.gridex_metering_day_coverage_seconds_v1($1, $2, $3, $4, $4::timestamptz + interval '24 hours') AS s`,
        [A, POINT_A, CUSTOMER_A, from])).rows[0].s)
      await db.query(`INSERT INTO public.normalized_metering_values
        (company_id, customer_id, metering_point_id, period_start, period_end, direction)
        VALUES ($1,$2,$3,$4,$4::timestamptz + interval '12 hours','net_consumption'),
               ($1,$2,$3,$4::timestamptz + interval '12 hours',$4::timestamptz + interval '24 hours','consumption')`,
      [A, CUSTOMER_A, POINT_A, from])
      expect(await coverage()).toBe(43200)
      await db.query(`UPDATE public.normalized_metering_values SET direction='consumption'
        WHERE company_id=$1 AND metering_point_id=$2 AND period_start=$3`, [A, POINT_A, from])
      expect(await coverage()).toBe(86400)
    } finally {
      await db.exec('ROLLBACK')
    }
  })
  it('stoppar både ny och öppen bevakning vid delvis överlapp mitt i mätdygnet', async () => {
    await db.exec('BEGIN')
    try {
      const day = '2028-07-07'
      const checkpoint = async () => (await db.query(
        `SELECT metering_point_id, status FROM public.metering_series_watch
         WHERE company_id=$1 AND measurement_day IN ('2028-07-07', '2028-07-08') ORDER BY metering_point_id`,
        [A])).rows
      await control(A, day, '2028-07-08T06:30:00Z')
      const before = await checkpoint()
      expect(before).toHaveLength(2)
      await db.query(`INSERT INTO public.customer_supply_periods
        (company_id, customer_id, metering_point_id, start_date, market_start_at, market_end_at)
        SELECT company_id, customer_id, id, '2028-07-07', '2028-07-07T22:30:00Z', '2028-07-08T10:00:00Z'
        FROM public.metering_points WHERE company_id=$1`, [A])
      await control(A, '2028-07-08', '2028-07-09T10:00:00Z')
      expect(await checkpoint()).toEqual(before)
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it('behåller en efterlyst rad oförändrad om leveransen förkortas innan värdena behandlas', async () => {
    await db.exec('BEGIN')
    try {
      const day = '2027-02-19'
      const watch = async () => (await db.query(
        `SELECT supply_period_id, status, received_at, last_checked_at, request_due_since
         FROM public.metering_series_watch WHERE company_id=$1 AND metering_point_id=$2 AND measurement_day=$3`,
        [A, POINT_A, day])).rows
      await control(A, day, '2027-02-20T12:00:00Z')
      const before = await watch()
      expect(before).toMatchObject([{ status: 'efterlys', received_at: null, request_due_since: expect.any(Date) }])
      await storeDay(A, POINT_A, CUSTOMER_A, day)
      await db.query(`UPDATE public.customer_supply_periods SET actual_end_date='2027-02-17', status='ended'
        WHERE company_id=$1 AND metering_point_id=$2`, [A, POINT_A])
      await control(A, day, '2027-02-20T13:00:00Z')
      expect(await watch()).toEqual(before)
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it.each(['förkortad', 'överlapp', 'ersatt', 'borttagen'])(
    'låter en öppen bevakning vila när ursprunglig leverans är %s', async change => {
      await db.exec('BEGIN')
      try {
        const day = '2028-01-03'
        const readWatch = async () => (await db.query(
          `SELECT supply_period_id, status, received_at, last_checked_at, request_due_since
           FROM public.metering_series_watch WHERE company_id=$1 AND metering_point_id=$2 AND measurement_day=$3`,
          [A, POINT_A, day])).rows
        await control(A, day, '2028-01-04T07:30:00Z')
        const before = await readWatch()
        expect(before).toMatchObject([{ status: 'saknas', received_at: null }])
        await db.exec('SAVEPOINT original_supply')
        if (change === 'borttagen') {
          await db.query('DELETE FROM public.customer_supply_periods WHERE company_id=$1 AND metering_point_id=$2', [A, POINT_A])
        } else if (change !== 'överlapp') {
          await db.query(`UPDATE public.customer_supply_periods SET actual_end_date='2028-01-01', status='ended'
            WHERE company_id=$1 AND metering_point_id=$2`, [A, POINT_A])
        }
        if (change === 'överlapp' || change === 'ersatt') {
          await db.query(`INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date)
            VALUES ($1,$2,$3,'2028-01-02')`, [A, CUSTOMER_A, POINT_A])
        }
        await control(A, day, '2028-01-04T08:00:00Z')
        expect(await readWatch()).toEqual(before)
        await control(A, '2028-01-18', '2028-01-19T10:00:00Z')
        expect(await readWatch()).toEqual(before)
        await db.exec('ROLLBACK TO original_supply')
        await storeDay(A, POINT_A, CUSTOMER_A, day)
        await db.query(`UPDATE public.customer_supply_periods SET actual_end_date='2028-01-01', status='ended'
          WHERE company_id=$1 AND metering_point_id=$2`, [A, POINT_A])
        await control(A, '2028-01-18', '2028-01-19T10:00:00Z')
        expect(await readWatch()).toEqual(before)
        // Den avslutade leveransen täcker nu bevakningens dygn men inte körningens dygn.
        await db.query(`UPDATE public.customer_supply_periods SET actual_end_date='2028-01-06'
          WHERE company_id=$1 AND metering_point_id=$2`, [A, POINT_A])
        await control(A, '2028-01-18', '2028-01-19T11:00:00Z')
        const resolved = await readWatch()
        expect(resolved).toMatchObject([{ status: 'mottagen', received_at: expect.any(Date) }])
        await control(A, '2028-01-19', '2028-01-20T11:00:00Z')
        expect(await readWatch()).toEqual(resolved)
      } finally {
        await db.exec('ROLLBACK')
      }
    },
  )

  // r443: M01, M02, M04, M05, M06 (R44.3 rad 40, 41, 43, 44, 45). Ordinarie SQL-kontroll.
  describe('mottagningstid och slutvärde i bevakningen', () => {
    const day = '2027-02-24'
    const start = day + 'T00:00:00+01:00'
    const message = async (n: number, receivedAt: string | null, company = A) => {
      await db.query('INSERT INTO public.ediel_messages VALUES ($1, $2, $3)', [id(n), company, receivedAt])
      return id(n)
    }
    const quarters = (from: number, to: number, quality: string | null, source: string | null, extra: { recorded?: string; revision?: string } = {}) => db.query(
      `INSERT INTO public.normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end,
         source_type, quality_status, source_message_id, created_at, revision_status)
       SELECT $1, $2, $3, $4::timestamptz + n * interval '15 minutes', $4::timestamptz + (n + 1) * interval '15 minutes',
         'ediel_utilts', $5, $6, $7, $8 FROM generate_series($9::int, $10::int) n`,
      [A, CUSTOMER_A, POINT_A, start, quality, source, extra.recorded ?? '2027-02-25T06:00:00Z', extra.revision ?? 'current', from, to])
    const row = async () => (await db.query<Record<string, unknown>>(
      `SELECT status, received_at, received_basis, received_message_id, preliminary_received_at, final_recorded_at, request_due_since
         FROM public.metering_series_watch WHERE company_id = $1 AND metering_point_id = $2 AND measurement_day = $3`,
      [A, POINT_A, day])).rows[0]
    const scoped = (name: string, run: () => Promise<void>) => it(name, async () => {
      await db.exec('BEGIN')
      try { await run() } finally { await db.exec('ROLLBACK') }
    }, 30_000)

    scoped('sparar meddelandets mottagningstid och inte jobbets körtid', async () => {
      await control(A, day, '2027-02-25T09:00:00+01:00')
      expect(await row()).toMatchObject({ status: 'efterlys', received_at: null, received_basis: null })
      await quarters(0, 47, null, await message(90, '2027-02-25T08:20:00.123456Z'))
      await quarters(48, 95, '56', await message(91, '2027-02-25T11:05:06.789Z'), { recorded: '2027-02-25T11:06:00Z' })
      await control(A, day, '2027-02-26T03:25:00Z')
      const closed = await row()
      expect(closed).toMatchObject({ status: 'mottagen', received_at: new Date('2027-02-25T11:05:06.789Z'),
        received_basis: 'ediel_message', received_message_id: id(91), final_recorded_at: new Date('2027-02-25T11:06:00Z') })
      // Samma kontroll igen skapar ingen ny rad och flyttar inte mottagningstiden.
      expect(await control(A, day, '2027-02-27T03:25:00Z')).toMatchObject({ created: 0, received: 0 })
      expect(await row()).toEqual(closed)
    })

    scoped('en registreringstid utan meddelande märks som det', async () => {
      await control(A, day, '2027-02-25T03:25:00Z')
      await quarters(0, 95, null, null, { recorded: '2027-02-25T07:30:00Z' })
      await control(A, day, '2027-02-26T03:25:00Z')
      expect(await row()).toMatchObject({ status: 'mottagen', received_at: new Date('2027-02-25T07:30:00Z'),
        received_basis: 'value_registered', received_message_id: null })
    })

    scoped('ett annat bolags meddelande ger aldrig mottagningstiden', async () => {
      await control(A, day, '2027-02-25T03:25:00Z')
      await quarters(0, 95, null, await message(92, '2027-02-20T00:00:00Z', B), { recorded: '2027-02-25T07:30:00Z' })
      await control(A, day, '2027-02-26T03:25:00Z')
      expect(await row()).toMatchObject({ received_at: new Date('2027-02-25T07:30:00Z'), received_basis: 'value_registered' })
      await control(B, day, '2027-02-26T03:25:00Z')
      expect((await watch()).filter(entry => entry.company_id === B).map(entry => entry.metering_point_id)).toEqual(expect.arrayContaining([POINT_B]))
    })

    scoped('full täckning med kvalitet 21 är preliminär och blir försenad efter slutdagen', async () => {
      await quarters(0, 95, '21', await message(93, '2027-02-25T07:10:00Z'))
      // Dygnet är fullt redan vid första kontrollen men saknar slutvärde.
      expect(await control(A, day, '2027-02-25T09:00:00+01:00', '2027-03-08')).toMatchObject({ preliminary: 1, received: 0 })
      expect(await row()).toMatchObject({ status: 'preliminar', received_at: null, received_basis: null,
        preliminary_received_at: new Date('2027-02-25T07:10:00Z'), request_due_since: null })
      await control(A, day, '2027-03-08T22:59:59Z', '2027-03-08')
      expect((await row()).status).toBe('preliminar')
      await control(A, day, '2027-03-08T23:00:00Z', '2027-03-08')
      expect((await row()).status).toBe('forsenad')
    })

    scoped('ett enda preliminärt värde räcker för att hålla dygnet öppet; slutrevisionen stänger det', async () => {
      await quarters(0, 94, null, await message(94, '2027-02-25T07:10:00Z'))
      await quarters(95, 95, '21', id(94))
      await control(A, day, '2027-02-25T09:00:00+01:00')
      expect((await row()).status).toBe('preliminar')
      await db.query(`UPDATE public.normalized_metering_values SET revision_status = 'replaced', status = 'replaced'
        WHERE company_id = $1 AND quality_status = '21'`, [A])
      await quarters(95, 95, '56', await message(95, '2027-03-02T10:00:00Z'), { recorded: '2027-03-02T10:00:30Z' })
      await control(A, day, '2027-03-03T03:25:00Z')
      expect(await row()).toMatchObject({ status: 'mottagen', preliminary_received_at: new Date('2027-02-25T07:10:00Z'),
        received_at: new Date('2027-03-02T10:00:00Z'), received_message_id: id(95), final_recorded_at: new Date('2027-03-02T10:00:30Z') })
    })

    scoped('en senare rättelse flyttar inte tiden då dygnet först fick slutvärden', async () => {
      await control(A, day, '2027-02-25T03:25:00Z')
      await quarters(0, 95, null, await message(96, '2027-02-25T07:10:00Z'))
      await db.query(`UPDATE public.normalized_metering_values SET revision_status = 'replaced', status = 'replaced'
        WHERE company_id = $1 AND source_message_id = $2 AND period_start = $3::timestamptz`, [A, id(96), start])
      await quarters(0, 0, null, await message(97, '2027-03-01T12:00:00Z'))
      await control(A, day, '2027-03-02T03:25:00Z')
      expect(await row()).toMatchObject({ status: 'mottagen', received_at: new Date('2027-02-25T07:10:00Z'), received_message_id: id(96) })
    })

    it.each([['ediel_utilts', null, true], ['ediel_utilts', '56', true], ['ediel_utilts', '21', false], ['ediel_utilts', '46', false],
      ['ediel_utilts', '113', false], ['ediel_utilts', '125', false], ['import', null, true], ['import', 'measured', true],
      ['import', '21', true], ['import', 'Preliminary', false], ['import', 'temporary', false]])(
      'källa %s med kvalitet %s är slutvärde: %s', async (source, quality, expected) => {
        const { rows } = await db.query<{ final: boolean }>('SELECT public.gridex_metering_value_is_final_v1($1, $2) AS final', [source, quality])
        expect(rows[0].final).toBe(expected)
      })

    it('hjälpfunktionerna kan bara köras av service_role', async () => {
      const { rows } = await db.query(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND (p.proname LIKE 'gridex_metering_day_%' OR p.proname IN ('gridex_metering_value_is_final_v1', 'gridex_metering_daily_control_v1'))
        AND (p.proconfig IS NULL OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)
      expect(rows).toEqual([])
    })
  })
})
