// ediel-defect: D-MATVARDE-PERIOD, G2-UTILTS-E10-E50 (karantändelen) (steg 9, E2E-fall 4 och 5)
// E2E-fall 4: byte av samma mätpunkt från X till Y; värdena delas vid bytesdagen
// och X kund ser bara värden fram till bytet.
// E2E-fall 5: ny kund på samma mätpunkt hos X; båda kunderna finns och värdena
// delas efter period.
// Migreringarna 20261211000100 och 20261211000300 körs i PGlite mot ett minimalt
// underlag. Syntetiska id och mätpunkts-id.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')
const read = (file: string) => fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8')
const anomalyMigration = read('20261211000100_data_attribution_poa_company_point.sql')
const periodMigration = read('20261211000300_metering_value_supply_period_attribution.sql')

const id = (n: number) => `e2e40000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const X = id(1), Y = id(2)
const CUSTOMER_X = id(11), CUSTOMER_Y = id(12), CUSTOMER_X_NEW = id(13)
const SITE_X = id(21), SITE_Y = id(22), SITE_X_NEW = id(23)
const POINT_X = id(31), POINT_Y = id(32)
const USER_X = id(41)
const EXTERNAL_POINT = '735999000000000042'

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, service_role;
CREATE TABLE public.test_members (user_id uuid, company_id uuid);
CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.test_members m WHERE m.user_id = auth.uid() AND m.company_id = p_company_id) $$;
CREATE FUNCTION public.gridex_can_write_company(p_company_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_company_id = '${X}'::uuid $$;
GRANT EXECUTE ON FUNCTION public.gridex_can_read_company(uuid) TO authenticated;
CREATE FUNCTION public.gridex_user_is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.admin', true) = 'on' $$;
CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
  entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
CREATE TABLE public.meter_reading_series (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, metering_point_id uuid,
  period_start timestamptz, period_end timestamptz, actor_context jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid,
  ediel_metering_point_id text, updated_at timestamptz);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid,
  metering_point_id uuid, status text, revoked_at timestamptz);
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text, revoked_at timestamptz, metadata jsonb, updated_at timestamptz);
CREATE TABLE public.customer_supply_periods (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL,
  metering_point_id uuid NOT NULL, start_date date NOT NULL, end_date date, actual_start_date date, actual_end_date date,
  market_start_at timestamptz, market_end_at timestamptz, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid,
  metering_point_id uuid NOT NULL, period_start timestamptz NOT NULL, period_end timestamptz NOT NULL, quantity_kwh numeric NOT NULL,
  status text NOT NULL DEFAULT 'stored', billing_status text NOT NULL DEFAULT 'pending_match', billing_gate_status text NOT NULL DEFAULT 'pending_match',
  billing_gate_reasons jsonb NOT NULL DEFAULT '[]', supply_period_id uuid, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid,
  permission_id uuid, period_start timestamptz, period_end timestamptz, value_kwh numeric, status text,
  billing_status text NOT NULL DEFAULT 'pending_match', billing_gate_status text NOT NULL DEFAULT 'pending_match',
  billing_gate_reasons jsonb NOT NULL DEFAULT '[]', supply_period_id uuid, updated_at timestamptz);
INSERT INTO public.companies VALUES ('${X}'), ('${Y}');
INSERT INTO public.customers VALUES ('${CUSTOMER_X}', '${X}'), ('${CUSTOMER_Y}', '${Y}'), ('${CUSTOMER_X_NEW}', '${X}');
INSERT INTO public.customer_sites VALUES ('${SITE_X}', '${X}', '${CUSTOMER_X}'), ('${SITE_Y}', '${Y}', '${CUSTOMER_Y}'), ('${SITE_X_NEW}', '${X}', '${CUSTOMER_X_NEW}');
-- Samma fysiska mätpunkt hos två bolag: en rad per bolag.
INSERT INTO public.metering_points VALUES
  ('${POINT_X}', '${X}', '${CUSTOMER_X}', '${SITE_X}', '${SITE_X}', '${EXTERNAL_POINT}', now()),
  ('${POINT_Y}', '${Y}', '${CUSTOMER_Y}', '${SITE_Y}', '${SITE_Y}', '${EXTERNAL_POINT}', now());
INSERT INTO public.test_members VALUES ('${USER_X}', '${X}');
`

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(fixture)
  await db.exec(anomalyMigration)
  await db.exec(periodMigration)
  await db.exec(read('20270120542100_market_day_point_transfer.sql'))
})
afterEach(async () => { await db.close() })

const setMode = (company: string, mode: 'logg' | 'aktiv') =>
  db.query(`INSERT INTO public.metering_period_attribution_settings (company_id, mode) VALUES ($1, $2)
    ON CONFLICT (company_id) DO UPDATE SET mode = excluded.mode`, [company, mode])

/** Timvärden [from, to) som motorn lagrar dem: kunden är mätpunktens nuvarande ägare. */
async function storeHours(company: string, point: string, customer: string, from: string, to: string) {
  await db.query(`INSERT INTO public.normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end, quantity_kwh)
    SELECT $1, $3, $2, h, h + interval '1 hour', 1 FROM generate_series($4::timestamptz, $5::timestamptz - interval '1 hour', interval '1 hour') h`,
  [company, point, customer, from, to])
}

const visibleFor = async (customer: string) => (await db.query<{ first: string; last: string; n: number }>(
  `SELECT min(period_start) AS first, max(period_end) AS last, count(*)::int AS n FROM public.normalized_metering_values WHERE customer_id = $1`,
  [customer])).rows[0]

describe('E2E-fall 4: byte av samma mätpunkt från X till Y', () => {
  beforeEach(async () => {
    await setMode(X, 'aktiv')
    await setMode(Y, 'aktiv')
    // X levererar till och med 2027-02-14; Y från 2027-02-15 (bytesdagen).
    await db.exec(`INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date, end_date, status) VALUES
      ('${X}', '${CUSTOMER_X}', '${POINT_X}', '2027-01-01', '2027-02-14', 'ended'),
      ('${Y}', '${CUSTOMER_Y}', '${POINT_Y}', '2027-02-15', NULL, 'active')`)
  })

  it('E66 delas vid bytesdagen och X kund ser bara värden fram till bytet', async () => {
    // Samma E66 över bytet når båda bolagen (svensk tid: bytet sker 2027-02-14T23:00Z).
    await storeHours(X, POINT_X, CUSTOMER_X, '2027-02-14T00:00:00+01:00', '2027-02-16T00:00:00+01:00')
    await storeHours(Y, POINT_Y, CUSTOMER_Y, '2027-02-14T00:00:00+01:00', '2027-02-16T00:00:00+01:00')
    expect(await visibleFor(CUSTOMER_X)).toEqual({ first: new Date('2027-02-13T23:00:00Z'), last: new Date('2027-02-14T23:00:00Z'), n: 24 })
    expect(await visibleFor(CUSTOMER_Y)).toEqual({ first: new Date('2027-02-14T23:00:00Z'), last: new Date('2027-02-15T23:00:00Z'), n: 24 })
    const quarantined = (await db.query<{ company_id: string; n: number; billing: string }>(
      `SELECT company_id, count(*)::int AS n, min(billing_gate_status) AS billing FROM public.normalized_metering_values
        WHERE status = 'quarantined' GROUP BY company_id ORDER BY company_id`)).rows
    expect(quarantined).toEqual([{ company_id: X, n: 24, billing: 'blocked' }, { company_id: Y, n: 24, billing: 'blocked' }])
    // En avvikelse per sats och mätpunkt, med antalet värden.
    const anomalies = (await db.query<{ company_id: string; anomaly_kind: string; occurrences: string }>(
      `SELECT company_id, anomaly_kind, details->>'occurrences' AS occurrences FROM public.data_attribution_anomalies ORDER BY company_id`)).rows
    expect(anomalies).toEqual([
      { company_id: X, anomaly_kind: 'metering_value_period_missing', occurrences: '24' },
      { company_id: Y, anomaly_kind: 'metering_value_period_missing', occurrences: '24' },
    ])
  })

  it('en användare hos X ser bara X:s avvikelser (RLS)', async () => {
    await storeHours(X, POINT_X, CUSTOMER_X, '2027-02-15T00:00:00+01:00', '2027-02-15T02:00:00+01:00')
    await storeHours(Y, POINT_Y, CUSTOMER_Y, '2027-02-13T00:00:00+01:00', '2027-02-13T02:00:00+01:00')
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.uid', '${USER_X}', false);`)
    const rows = (await db.query<{ company_id: string }>(`SELECT company_id FROM public.data_attribution_anomalies`)).rows
    await db.exec('RESET ROLE')
    expect(rows).toEqual([{ company_id: X }])
  })
})

describe('E2E-fall 5: ny kund på samma mätpunkt hos X', () => {
  beforeEach(async () => {
    await setMode(X, 'aktiv')
    await db.exec(`INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date, end_date, status)
      VALUES ('${X}', '${CUSTOMER_X}', '${POINT_X}', '2026-01-01', NULL, 'active')`)
  })

  const transfer = (date: string, company = X) => db.query<{ r: { transferred: boolean; previousCustomerId: string } }>(
    `SELECT public.gridex_transfer_metering_point_customer_v1($1, $2, $3, $4, $5::date) AS r`,
    [company, POINT_X, CUSTOMER_X_NEW, SITE_X_NEW, date]).then(result => result.rows[0].r)
  const tomorrow = async () => (await db.query<{ d: string }>(
    `SELECT ((now() AT TIME ZONE 'Europe/Stockholm')::date + 1)::text AS d`)).rows[0].d
  const owner = async () => (await db.query<{ customer_id: string }>(`SELECT customer_id FROM public.metering_points WHERE id = $1`, [POINT_X])).rows[0].customer_id

  it('flyttar inte i läget logg, även när leveransen har slutat (uppgiften ligger kvar)', async () => {
    await setMode(X, 'logg')
    await db.exec(`UPDATE public.customer_supply_periods SET end_date = '2026-03-31', status = 'ended' WHERE customer_id = '${CUSTOMER_X}'`)
    await expect(transfer('2026-04-01')).rejects.toThrow(/metering_point_transfer_requires_active_mode/)
    expect(await owner()).toBe(CUSTOMER_X)
  })

  it('flyttar inte med en framtida bytesdag, även när leveransen slutar dagen före (status ending)', async () => {
    const day = await tomorrow()
    await db.exec(`UPDATE public.customer_supply_periods SET end_date = (('${day}'::date) - 1), status = 'ending' WHERE customer_id = '${CUSTOMER_X}'`)
    await expect(transfer(day)).rejects.toThrow(/metering_point_transfer_effective_date_in_future/)
    expect(await owner()).toBe(CUSTOMER_X)
  })

  it('en avbruten tidigare period räknas inte som avslutad leverans', async () => {
    await db.exec(`UPDATE public.customer_supply_periods SET end_date = '2026-03-31', status = 'cancelled' WHERE customer_id = '${CUSTOMER_X}'`)
    await expect(transfer('2026-04-01')).rejects.toThrow(/previous_supply_period_not_ended/)
  })

  it('ett annat bolag kan inte flytta X:s mätpunkt', async () => {
    await expect(db.query(`SELECT public.gridex_transfer_metering_point_customer_v1($1, $2, $3, $4, '2026-04-01')`,
      [Y, POINT_X, CUSTOMER_X_NEW, SITE_X_NEW])).rejects.toThrow(/metering_point_transfer_forbidden/)
  })

  it('mätpunkten flyttas inte när den tidigare kunden saknar avslutad leverans (t.ex. i onboarding)', async () => {
    await db.exec(`DELETE FROM public.customer_supply_periods WHERE customer_id = '${CUSTOMER_X}'`)
    await expect(db.query(`SELECT public.gridex_transfer_metering_point_customer_v1($1, $2, $3, $4, '2026-04-01')`,
      [X, POINT_X, CUSTOMER_X_NEW, SITE_X_NEW])).rejects.toThrow(/previous_supply_period_not_ended/)
  })

  it('mätpunkten flyttas inte medan den tidigare kundens leverans pågår', async () => {
    await expect(db.query(`SELECT public.gridex_transfer_metering_point_customer_v1($1, $2, $3, $4, '2026-04-01')`,
      [X, POINT_X, CUSTOMER_X_NEW, SITE_X_NEW])).rejects.toThrow(/previous_supply_period_not_ended/)
  })

  // r4456: D-MATVARDE-PERIOD
  it('14.1 inte ens en mikrosekunds överlapp får flytta punkten', async () => {
    await db.exec(`UPDATE public.customer_supply_periods SET end_date='2026-11-15',
      market_end_at='2026-11-15T23:00:00.000001Z',status='ended' WHERE customer_id='${CUSTOMER_X}'`)
    await expect(transfer('2026-11-16')).rejects.toThrow(/previous_supply_period_not_ended/)
    expect(await owner()).toBe(CUSTOMER_X)
  })

  it('14.1 byter ägare exakt vid marknadsslutet och fördelar hela månaden en gång', async () => {
    await db.exec(`UPDATE public.customer_supply_periods SET end_date='2026-11-16',
      market_end_at='2026-11-15T23:00:00Z',status='ended' WHERE customer_id='${CUSTOMER_X}'`)
    const own = id(3)
    await db.exec(`insert into customers values ('${id(14)}','${own}');
      insert into metering_points values ('${id(33)}','${own}','${id(14)}',null,null,'${EXTERNAL_POINT}',now())`)
    for (const other of [Y,own]) await expect(transfer('2026-11-16',other)).rejects.toThrow()
    await expect(transfer('2026-11-15')).rejects.toThrow(/previous_supply_period_not_ended/)
    expect(await transfer('2026-11-16')).toMatchObject({ transferred:true,previousCustomerId:CUSTOMER_X })
    await db.exec(`INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,market_start_at,status)
      VALUES ('${X}','${CUSTOMER_X_NEW}','${POINT_X}','2026-11-16','2026-11-15T23:00:00Z','active')`)
    await storeHours(X, POINT_X, CUSTOMER_X_NEW, '2026-10-31T23:00:00Z','2026-11-30T23:00:00Z')
    expect((await db.query('select customer_id from metering_points where company_id<>$1 order by company_id',[X])).rows)
      .toEqual([{customer_id:CUSTOMER_Y},{customer_id:id(14)}])
    const old = await visibleFor(CUSTOMER_X), next = await visibleFor(CUSTOMER_X_NEW)
    expect([old.n,next.n,old.last,next.first]).toEqual([360,360,new Date('2026-11-15T23:00Z'),new Date('2026-11-15T23:00Z')])
  })

  it('båda kunderna finns och värdena delas efter period', async () => {
    await db.exec(`UPDATE public.customer_supply_periods SET end_date = '2026-03-31', status = 'ended' WHERE customer_id = '${CUSTOMER_X}'`)
    // Bytesdagen 2026-04-01 har passerats och bolaget har läget aktiv.
    expect(await transfer('2026-04-01')).toMatchObject({ transferred: true, previousCustomerId: CUSTOMER_X })
    // Värden i april innan den nya kundens period är registrerad hålls i karantän.
    await storeHours(X, POINT_X, CUSTOMER_X_NEW, '2026-03-31T22:00:00+02:00', '2026-04-01T02:00:00+02:00')
    expect((await visibleFor(CUSTOMER_X_NEW)).n).toBe(0)
    await db.exec(`INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date, status)
      VALUES ('${X}', '${CUSTOMER_X_NEW}', '${POINT_X}', '2026-04-01', 'active')`)
    // Perioden frisläpper aprilvärdena; marsvärdena hör till den tidigare kunden.
    expect(await visibleFor(CUSTOMER_X)).toEqual({ first: new Date('2026-03-31T20:00:00Z'), last: new Date('2026-03-31T22:00:00Z'), n: 2 })
    expect(await visibleFor(CUSTOMER_X_NEW)).toEqual({ first: new Date('2026-03-31T22:00:00Z'), last: new Date('2026-04-01T00:00:00Z'), n: 2 })
    // En rättelse för mars efter flytten följer inte den nya ägaren.
    await storeHours(X, POINT_X, CUSTOMER_X_NEW, '2026-03-15T00:00:00+01:00', '2026-03-15T01:00:00+01:00')
    expect((await visibleFor(CUSTOMER_X)).n).toBe(3)
    const owners = (await db.query<{ customer_id: string }>(`SELECT DISTINCT customer_id FROM public.normalized_metering_values ORDER BY 1`)).rows
    expect(owners.map(row => row.customer_id)).toEqual([CUSTOMER_X, CUSTOMER_X_NEW].sort())
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.normalized_metering_values WHERE status = 'quarantined'`)).rows[0].n).toBe(0)
  })
})

describe('läget logg ändrar inget men listar avvikelsen', () => {
  it('stämplar perioden när kunden stämmer och listar värden utanför period', async () => {
    await db.exec(`INSERT INTO public.customer_supply_periods (id, company_id, customer_id, metering_point_id, start_date, end_date, status)
      VALUES ('${id(91)}', '${X}', '${CUSTOMER_X}', '${POINT_X}', '2027-01-01', '2027-01-31', 'ended')`)
    await storeHours(X, POINT_X, CUSTOMER_X, '2027-01-31T23:00:00+01:00', '2027-02-01T01:00:00+01:00')
    const rows = (await db.query<{ customer_id: string; supply_period_id: string | null; status: string }>(
      `SELECT customer_id, supply_period_id, status FROM public.normalized_metering_values ORDER BY period_start`)).rows
    expect(rows).toEqual([
      { customer_id: CUSTOMER_X, supply_period_id: id(91), status: 'stored' },
      { customer_id: CUSTOMER_X, supply_period_id: null, status: 'stored' },
    ])
    const anomalies = (await db.query<{ anomaly_kind: string; mode: string }>(
      `SELECT anomaly_kind, details->>'mode' AS mode FROM public.data_attribution_anomalies`)).rows
    expect(anomalies).toEqual([{ anomaly_kind: 'metering_value_period_missing', mode: 'logg' }])
  })

  it('lämnar DGI-värden (tillstånd) orörda', async () => {
    await setMode(X, 'aktiv')
    await db.exec(`INSERT INTO public.metering_values (company_id, customer_id, metering_point_id, permission_id, period_start, period_end, value_kwh)
      VALUES ('${X}', '${CUSTOMER_X}', '${POINT_X}', '${id(77)}', '2027-05-01T00:00:00+02:00', '2027-05-01T01:00:00+02:00', 1)`)
    const row = (await db.query<{ customer_id: string; status: string | null }>(`SELECT customer_id, status FROM public.metering_values`)).rows[0]
    expect(row).toEqual({ customer_id: CUSTOMER_X, status: null })
  })
})

describe('serien följer perioden (ägarbeslut 2026-12-10, punkt 3)', () => {
  it('serien får periodens kund, inte mätpunktens nuvarande ägare, och ingen kund över ett byte', async () => {
    await db.exec(`INSERT INTO public.customer_supply_periods (id, company_id, customer_id, metering_point_id, start_date, end_date, status) VALUES
      ('${id(81)}', '${X}', '${CUSTOMER_X}', '${POINT_X}', '2027-01-01', '2027-03-31', 'ended'),
      ('${id(82)}', '${X}', '${CUSTOMER_X_NEW}', '${POINT_X}', '2027-04-01', NULL, 'active');
      UPDATE public.metering_points SET customer_id = '${CUSTOMER_X_NEW}', site_id = '${SITE_X_NEW}', customer_site_id = '${SITE_X_NEW}' WHERE id = '${POINT_X}';
      INSERT INTO public.meter_reading_series (id, company_id, metering_point_id, period_start, period_end, actor_context) VALUES
        ('${id(83)}', '${X}', '${POINT_X}', '2027-03-01T00:00:00+01:00', '2027-04-01T00:00:00+02:00', '{"customerId":"${CUSTOMER_X_NEW}"}'),
        ('${id(84)}', '${X}', '${POINT_X}', '2027-03-15T00:00:00+01:00', '2027-04-15T00:00:00+02:00', '{}');`)
    const rows = (await db.query<{ id: string; attributed_customer_id: string | null; supply_period_id: string | null; actor: string | null }>(
      `SELECT id, attributed_customer_id, supply_period_id, actor_context->>'customerId' AS actor FROM public.meter_reading_series ORDER BY id`)).rows
    expect(rows).toEqual([
      // Originalets actor_context skrivs inte om.
      { id: id(83), attributed_customer_id: CUSTOMER_X, supply_period_id: id(81), actor: CUSTOMER_X_NEW },
      { id: id(84), attributed_customer_id: null, supply_period_id: null, actor: null },
    ])
  })
})

describe('plattformsadmin slår på läget aktiv efter mätning (ägarbeslut 2026-12-10)', () => {
  const asAdmin = async <T,>(admin: boolean, sql: string, params: unknown[] = []) => {
    await db.exec(`SELECT set_config('test.admin', '${admin ? 'on' : 'off'}', false); SELECT set_config('test.uid', '${USER_X}', false);`)
    return (await db.query<T>(sql, params)).rows
  }

  it('visar hur många värden som skulle hamnat i karantän i läget logg', async () => {
    await storeHours(X, POINT_X, CUSTOMER_X, '2027-06-01T00:00:00+02:00', '2027-06-01T05:00:00+02:00')
    const rows = await asAdmin<{ company_id: string; mode: string; would_quarantine: string; affected_points: string }>(true,
      `SELECT company_id, mode, would_quarantine::text, affected_points::text FROM public.gridex_metering_period_attribution_overview_v1()`)
    expect(rows.find(row => row.company_id === X)).toEqual({ company_id: X, mode: 'logg', would_quarantine: '5', affected_points: '1' })
    expect(rows.find(row => row.company_id === Y)).toMatchObject({ would_quarantine: '0' })
    // Inget värde har ändrats i läget logg.
    expect((await visibleFor(CUSTOMER_X)).n).toBe(5)
    await expect(asAdmin(false, `SELECT * FROM public.gridex_metering_period_attribution_overview_v1()`)).rejects.toThrow(/platform_admin_required/)
  })

  it('byter läge bara som plattformsadmin, med motivering och revisionslogg', async () => {
    const set = (admin: boolean, note: string) => asAdmin(admin, `SELECT public.gridex_set_metering_period_attribution_mode_v1($1, 'aktiv', $2)`, [X, note])
    await expect(set(false, 'Mätt i logg i två veckor')).rejects.toThrow(/platform_admin_required/)
    await expect(set(true, 'kort')).rejects.toThrow(/metering_period_attribution_note_required/)
    await set(true, 'Mätt i logg i två veckor')
    expect((await db.query<{ mode: string; changed_by: string }>(`SELECT mode, changed_by FROM public.metering_period_attribution_settings WHERE company_id = $1`, [X])).rows)
      .toEqual([{ mode: 'aktiv', changed_by: USER_X }])
    const audit = (await db.query<{ company_id: string; action: string; old: string; new: string; actor_user_id: string }>(
      `SELECT company_id, action, old_values->>'mode' AS old, new_values->>'mode' AS new, actor_user_id FROM public.audit_logs`)).rows
    expect(audit).toEqual([{ company_id: X, action: 'metering_period_attribution.mode_changed', old: 'logg', new: 'aktiv', actor_user_id: USER_X }])
  })
})

describe('inställningstabellen är per bolag (F-6, F-8)', () => {
  it('har RLS och restriktivt bolagsskydd för alla kommandon', async () => {
    const breaches = (await db.query(`
      SELECT cmd FROM unnest(array['r','a','w','d']) AS cmd WHERE NOT EXISTS (
        SELECT 1 FROM pg_policy p WHERE p.polrelid = 'public.metering_period_attribution_settings'::regclass AND NOT p.polpermissive
          AND p.polcmd IN (cmd, '*') AND coalesce(pg_get_expr(p.polqual, p.polrelid), '') LIKE '%company_id%')`)).rows
    expect(breaches).toEqual([])
  })
})
