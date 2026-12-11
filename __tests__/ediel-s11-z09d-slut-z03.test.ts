// ediel-defect: G2-Z09D-SLUT-Z03
// Avslut av produktionsavtal anmäls med egen Z09D även när leveransen startats via Z03L/LK
// (Elmarknadshandboken 26B §4.1.12). Utan egen starthändelse godtas avslutet när en gällande
// leveransperiod startats av ett eget leverantörsbyte; en egen starthändelse prövas som förut.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { patchedBodies } from './helpers/schemaFunctionPatch'

const MIGRATION = '20261213100200_ediel_z09d_end_after_switch_start.sql'
const FUNCTION = 'gridex_received_sources.production_contract_source_before_site_v1('

describe('Z09D-avslut efter start via Z03L/LK (G2-Z09D-SLUT-Z03)', () => {
  it('byter startvillkoret, håller utan byte och prövar egen start som förut', async () => {
    const { db, bodies } = await patchedBodies(MIGRATION, [FUNCTION], ['gridex_received_sources'])
    const body = bodies[FUNCTION]
    const villkor = /IF (start\.id IS NULL AND NOT EXISTS\([\s\S]*?\)\n THEN) RETURN jsonb_build_object\('status','held','missing',jsonb_build_array\('production_contract_original_start_required'\)\)/.exec(body)
    expect(villkor).not.toBeNull()
    expect(villkor![1]).toContain('sp.source_switch_request_id IS NOT NULL')
    // Predikatet prövas med en tabell för leveransperioder och en starthändelse.
    await db.exec(`CREATE SCHEMA IF NOT EXISTS public; CREATE TABLE public.customer_supply_periods(company_id uuid, customer_id uuid, metering_point_id uuid, source_switch_request_id uuid, status text, start_date date);
      CREATE TABLE gridex_received_sources.production_contract_revocations(event_id uuid);`)
    const c = '00000000-0000-4000-8000-000000000001', k = '00000000-0000-4000-8000-000000000002', m = '00000000-0000-4000-8000-000000000003'
    const pred = villkor![1].replace(/\n THEN$/, '')
    const held = async (start: Record<string, unknown> | null) => (await db.query<{ held: boolean }>(
      `SELECT (${pred}) AS held FROM (SELECT $1::uuid company_id, $2::uuid customer_id, $3::uuid metering_point_id, 'test'::text environment, null::uuid contract_id, '2027-01-01T00:00:00+01:00'::timestamptz boundary_at) e,
        (SELECT ($4::jsonb->>'id')::uuid id, $4::jsonb->>'event_kind' event_kind, 'test'::text environment, null::uuid contract_id, $3::uuid metering_point_id, $2::uuid customer_id, ($4::jsonb->>'boundary_at')::timestamptz boundary_at) start`,
      [c, k, m, JSON.stringify(start ?? {})])).rows[0].held
    expect(await held(null)).toBe(true)
    await db.query(`INSERT INTO public.customer_supply_periods VALUES ($1,$2,$3,gen_random_uuid(),'active','2026-06-01')`, [c, k, m])
    expect(await held(null)).toBe(false)
    expect(await held({ id: '00000000-0000-4000-8000-000000000009', event_kind: 'ceased', boundary_at: '2026-01-01T00:00:00Z' })).toBe(true)
    expect(await held({ id: '00000000-0000-4000-8000-000000000009', event_kind: 'signed', boundary_at: '2026-01-01T00:00:00Z' })).toBe(false)
    await expect(db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow(/z09d_end_prerequisite_changed/)
    await db.close()
  })
})
