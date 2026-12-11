// ediel-defect: G2-D-Z15-DYGNSSKIFTE, G2-RADERING-TILLSTAND (steg 9)
// Matris v55 ES-07/BD-05: rapporteringen upphör vid nästa dygnsskifte efter
// avslutat tillstånd (327 är inte exakt slut). J1: radering per tillstånd
// styrs av raderingstidsstämpeln och sker inte utan den.
// Migreringen 20261211000500 körs i PGlite; Z15-effektens UPDATE körs ordagrant
// som i gridex_received_sources (20261001044351).
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261211000500_permission_day_boundary_and_erasure.sql'), 'utf8')

const id = (n: number) => `d6150000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const ACTOR = id(99)
const A = id(1), B = id(2), PERMISSION = id(11), PERMISSION_B = id(12), SITE = id(21), SITE_B = id(22)
const POINT = '735999000000000077'

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.metering_permissions (id uuid PRIMARY KEY, company_id uuid NOT NULL, status text NOT NULL, approved_end_at timestamptz, updated_at timestamptz);
CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
  entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
CREATE TABLE public.metering_permission_sites (id uuid PRIMARY KEY, company_id uuid NOT NULL, metering_permission_id uuid NOT NULL, facility_id text,
  status text NOT NULL, end_date date, end_at timestamptz, permission_end_at timestamptz, updated_at timestamptz);
CREATE TABLE public.metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, permission_id uuid, value_kwh numeric);
CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, source_metering_value_id uuid);
-- Beroenden till mätvärdena som i schemat (FK utan ON DELETE).
CREATE SCHEMA gridex_e66_metering_stage; CREATE SCHEMA gridex_billing_source; CREATE SCHEMA gridex_e66_intake;
CREATE TABLE gridex_e66_metering_stage.jobs (source_id uuid PRIMARY KEY, company_id uuid NOT NULL);
CREATE TABLE gridex_e66_metering_stage.effects (source_id uuid NOT NULL REFERENCES gridex_e66_metering_stage.jobs(source_id), ordinal integer NOT NULL,
  metering_id uuid NOT NULL REFERENCES public.metering_values(id), normalized_id uuid NOT NULL REFERENCES public.normalized_metering_values(id),
  PRIMARY KEY (source_id, ordinal));
CREATE TABLE public.billing_underlay_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), meter_value_id uuid REFERENCES public.metering_values(id) ON DELETE RESTRICT);
CREATE TABLE gridex_billing_source.correction_journal (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  new_normalized_value_id uuid REFERENCES public.normalized_metering_values(id), previous_normalized_value_id uuid REFERENCES public.normalized_metering_values(id));
CREATE TABLE gridex_e66_intake.mixed_billing_correction_holds (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  new_normalized_value_id uuid REFERENCES public.normalized_metering_values(id), previous_normalized_value_id uuid REFERENCES public.normalized_metering_values(id));
INSERT INTO public.metering_permissions VALUES ('${PERMISSION}', '${A}', 'active', NULL, now()), ('${PERMISSION_B}', '${B}', 'ended', NULL, now());
INSERT INTO public.metering_permission_sites VALUES
  ('${SITE}', '${A}', '${PERMISSION}', '${POINT}', 'active', NULL, NULL, NULL, now()),
  ('${SITE_B}', '${B}', '${PERMISSION_B}', '${POINT}', 'ended', NULL, NULL, NULL, now());
`

// Z15-effektens uppdatering, ordagrant ur gridex_received_sources.
const z15Effect = (endTime: string) => db.query(`UPDATE public.metering_permission_sites SET end_date=CASE WHEN end_at IS NULL OR $1::timestamptz<end_at THEN ($1::timestamptz AT TIME ZONE 'Europe/Stockholm')::date ELSE end_date END,end_at=least(end_at,$1::timestamptz),permission_end_at=$1::timestamptz,status=CASE WHEN $1::timestamptz>now() THEN status ELSE 'ended' END,updated_at=now()
    WHERE company_id=$2 AND metering_permission_id=$3 AND facility_id=$4`, [endTime, A, PERMISSION, POINT])

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await db.exec(fixture)
  await db.exec(migration)
})
afterEach(async () => { await db.close() })

const site = async () => (await db.query<{ status: string; end_at: Date; permission_end_at: Date }>(
  `SELECT status, end_at, permission_end_at FROM public.metering_permission_sites WHERE id = $1`, [SITE])).rows[0]

describe('G2-D-Z15-DYGNSSKIFTE: tillståndet upphör vid nästa dygnsskifte efter 327', () => {
  it('flyttar slutet till nästa svenska midnatt och behåller 327', async () => {
    // 327 = 2027-03-10 14:00 svensk tid; dygnsskiftet är 2027-03-11 00:00 (+01).
    await z15Effect('2027-03-10T14:00:00+01:00')
    expect(await site()).toEqual({ status: 'active', end_at: new Date('2027-03-10T23:00:00Z'), permission_end_at: new Date('2027-03-10T13:00:00Z') })
  })

  it('327 vid midnatt står kvar', async () => {
    await z15Effect('2027-03-11T00:00:00+01:00')
    expect((await site()).end_at).toEqual(new Date('2027-03-10T23:00:00Z'))
  })

  it('platsen och tillståndet förblir aktiva tills dygnsskiftet har passerats', async () => {
    // 327 tidigare i dag: Z15-effekten vill sätta 'ended' direkt.
    const today = (await db.query<{ at: string }>(`SELECT (date_trunc('day', now() AT TIME ZONE 'Europe/Stockholm') + interval '1 minute') AT TIME ZONE 'Europe/Stockholm' AS at`)).rows[0].at
    await z15Effect(new Date(today).toISOString())
    expect((await site()).status).toBe('active')
    await db.query(`UPDATE public.metering_permissions SET status = 'ended' WHERE id = $1`, [PERMISSION])
    expect((await db.query<{ status: string }>(`SELECT status FROM public.metering_permissions WHERE id = $1`, [PERMISSION])).rows[0].status).toBe('active')
    // Efter dygnsskiftet stänger det dagliga svepet både platsen och tillståndet.
    await db.query(`SELECT public.gridex_close_permissions_at_day_boundary_v1($1, now() + interval '2 days')`, [A])
    expect((await site()).status).toBe('ended')
    expect((await db.query<{ status: string }>(`SELECT status FROM public.metering_permissions WHERE id = $1`, [PERMISSION])).rows[0].status).toBe('ended')
  })

  it('ett 327 som redan passerat dygnsskiftet avslutar direkt', async () => {
    await z15Effect('2026-01-10T14:00:00+01:00')
    expect((await site()).status).toBe('ended')
  })
})

describe('G2-RADERING-TILLSTAND: radering per tillstånd enligt raderingstidsstämpeln (J1, ägarbeslut 2026-12-10)', () => {
  const purge = (company: string | null, dryRun = false, actor: string | null = ACTOR) =>
    db.query<{ r: Record<string, number> }>(`SELECT public.gridex_purge_permission_data_v1($1, $2, $3) AS r`, [company, actor, dryRun]).then(r => r.rows[0].r)
  const eraseAt = async (permission: string) => (await db.query<{ at: Date | null }>(
    `SELECT data_erase_at AS at FROM public.metering_permissions WHERE id = $1`, [permission])).rows[0].at

  beforeEach(async () => {
    await db.exec(`UPDATE public.metering_permissions SET approved_end_at = '2027-03-10T13:00:00Z' WHERE id = '${PERMISSION}';
      INSERT INTO public.metering_values (id, company_id, permission_id, value_kwh) VALUES
        ('${id(31)}', '${A}', '${PERMISSION}', 1), ('${id(32)}', '${A}', NULL, 1), ('${id(33)}', '${B}', '${PERMISSION_B}', 1);
      INSERT INTO public.normalized_metering_values (id, company_id, source_metering_value_id) VALUES
        ('${id(51)}', '${A}', '${id(31)}'), ('${id(52)}', '${A}', '${id(32)}'), ('${id(53)}', '${A}', NULL);
      INSERT INTO gridex_e66_metering_stage.jobs VALUES ('${id(61)}', '${A}');
      -- Effektraden pekar på tillståndets värde och på ett normaliserat värde utan source_metering_value_id.
      INSERT INTO gridex_e66_metering_stage.effects VALUES ('${id(61)}', 0, '${id(31)}', '${id(53)}');`)
  })

  it('sätter standardstämpeln till upphörandet + 30 dagar när tillståndet avslutas', async () => {
    expect(await eraseAt(PERMISSION)).toBeNull()
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended' WHERE id = '${PERMISSION}'`)
    expect(await eraseAt(PERMISSION)).toEqual(new Date('2027-04-09T13:00:00Z'))
  })

  it('skriver aldrig över en avtalad stämpel', async () => {
    await db.exec(`UPDATE public.metering_permissions SET data_erase_at = '2027-12-31T23:00:00Z' WHERE id = '${PERMISSION}';
      UPDATE public.metering_permissions SET status = 'ended' WHERE id = '${PERMISSION}'`)
    expect(await eraseAt(PERMISSION)).toEqual(new Date('2027-12-31T23:00:00Z'))
  })

  it('backfillen ger redan avslutade tillstånd utan stämpel standardstämpeln', async () => {
    // PERMISSION_B var 'ended' när migreringen kördes och saknar approved_end_at och platsslut.
    expect(await eraseAt(PERMISSION_B)).not.toBeNull()
    await db.exec(migration)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.metering_permissions WHERE data_erase_at IS NULL AND status = 'ended'`)).rows[0].n).toBe(0)
  })

  it('raderar inte före stämpeln', async () => {
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended', data_erase_at = now() + interval '1 day' WHERE id = '${PERMISSION}'`)
    expect((await purge(A)).due).toBe(0)
  })

  it('dry-run räknar men raderar inget', async () => {
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended', data_erase_at = now() - interval '1 minute' WHERE id = '${PERMISSION}'`)
    expect(await purge(A, true, null)).toMatchObject({ mode: 'dry_run', due: 1, meteringValues: 0 })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.metering_values`)).rows[0].n).toBe(3)
  })

  it('legal hold spärrar raderingen', async () => {
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended', data_erase_at = now() - interval '1 minute', data_legal_hold = true WHERE id = '${PERMISSION}'`)
    expect(await purge(A)).toMatchObject({ due: 0, legalHold: 1 })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.metering_values`)).rows[0].n).toBe(3)
  })

  it('raderar tillståndets värden efter stämpeln, bara i bolaget och med revisionslogg', async () => {
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended' WHERE id = '${PERMISSION}';
      UPDATE public.metering_permissions SET data_erase_at = now() - interval '1 minute' WHERE id IN ('${PERMISSION}', '${PERMISSION_B}')`)
    expect(await purge(A)).toMatchObject({ mode: 'execute', permissions: 1, meteringValues: 1, normalizedValues: 2, stageEffects: 1 })
    const left = (await db.query<{ id: string }>(`SELECT id FROM public.metering_values ORDER BY id`)).rows.map(row => row.id)
    expect(left).toEqual([id(32), id(33)])
    expect((await db.query<{ id: string }>(`SELECT id FROM public.normalized_metering_values ORDER BY id`)).rows.map(row => row.id)).toEqual([id(52)])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM gridex_e66_metering_stage.effects`)).rows[0].n).toBe(0)
    const audit = (await db.query<{ company_id: string; entity_id: string; action: string; actor_user_id: string; effects: string; sources: string[] }>(
      `SELECT company_id, entity_id, action, actor_user_id, new_values->>'e66_stage_effects' AS effects,
              ARRAY(SELECT jsonb_array_elements_text(metadata->'e66_stage_source_message_ids')) AS sources FROM public.audit_logs`)).rows
    expect(audit).toEqual([{ company_id: A, entity_id: PERMISSION, action: 'metering_permission.data_erased', actor_user_id: ACTOR,
      effects: '1', sources: [id(61)] }])
    // Idempotent: en andra körning gör ingenting.
    expect((await purge(A)).due).toBe(0)
  })

  it('raderar inte värden som ingår i fakturaunderlag eller fakturarättelser', async () => {
    await db.exec(`UPDATE public.metering_permissions SET status = 'ended', data_erase_at = now() - interval '1 minute' WHERE id = '${PERMISSION}';
      INSERT INTO public.billing_underlay_items (meter_value_id) VALUES ('${id(31)}')`)
    expect(await purge(A)).toMatchObject({ due: 0, blockedByBilling: 1, permissions: 0 })
    await db.exec(`DELETE FROM public.billing_underlay_items; INSERT INTO gridex_billing_source.correction_journal (new_normalized_value_id) VALUES ('${id(53)}')`)
    expect(await purge(A)).toMatchObject({ blockedByBilling: 1, permissions: 0 })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.metering_values`)).rows[0].n).toBe(3)
  })

  it('kräver bolag och, vid skarp körning, aktör', async () => {
    await expect(purge(null)).rejects.toThrow(/permission_data_retention_invalid_command/)
    await expect(purge(A, false, null)).rejects.toThrow(/permission_data_retention_invalid_command/)
  })
})
