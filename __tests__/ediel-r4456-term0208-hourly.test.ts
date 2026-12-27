// r4456: F2, TERM02.08
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(addProductionConstraints(false))
  await db.exec("SET check_function_bodies=on; SET track_functions='all'")
  await applyForwardMigration(db, '20270120542000_term0208_hourly_source')
  await db.exec(readFileSync('__tests__/fixtures/term0208-hourly-source.sql', 'utf8'))
}, 180_000)
afterAll(async () => { await db?.close() })

it('läser alla 745 timmar som 31 separata dygn, också vid återgång till normaltid', async () => {
  const { rows } = await db.query(`
    SELECT count(*)::int days,count(decoded)::int fast,sum(n)::int hours,
      count(*) FILTER(WHERE decoded IS DISTINCT FROM expected)::int mismatches
    FROM term_days d CROSS JOIN LATERAL (
      SELECT gridex_billing_source.observations_e66_quarter_v1(tokens,tx,'.') AS decoded,
        jsonb_agg(gridex_billing_source.observation_v1(tokens,tx,i,'.') ORDER BY i) AS expected
      FROM generate_series(0,d.n-1) i
    ) x`)
  expect(rows).toEqual([{ days: 31, fast: 31, hours: 745, mismatches: 0 }])
}, 120_000)

it('kontrollerar källan en gång per anrop och återanvänder aldrig mellan anrop eller bolag', async () => {
  const read = async (count: number) => db.transaction(async tx => {
    const counts = () => tx.query<{ parses: number, singles: number }>(`
      SELECT coalesce(sum(calls) FILTER(WHERE funcname='wire_tokens_v1'),0)::int parses,
        coalesce(sum(calls) FILTER(WHERE funcname='observation_v1'),0)::int singles
      FROM pg_stat_xact_user_functions WHERE schemaname IN ('gridex_utilts_binding','gridex_billing_source')`)
    const before = (await counts()).rows[0]
    await tx.exec('SET LOCAL ROLE service_role')
    const values = await tx.query(`
      SELECT count(*)::int n,count(*) FILTER(WHERE e#>>'{billing_source_basis,qualified}'='true'
        AND e->>'company_id'=company::text AND e->>'quantity_kwh'='0')::int qualified
      FROM term_args CROSS JOIN LATERAL jsonb_array_elements(
        public.gridex_read_billing_source_values_compact_v1(company,ids[1:$1])) e WHERE party=1`, [count])
    await tx.exec('RESET ROLE')
    const after = (await counts()).rows[0]
    const stats = { parses: after.parses - before.parses, singles: after.singles - before.singles }
    return { data: values.rows[0], stats }
  })
  expect(await read(48)).toEqual({ data: { n: 48, qualified: 48 }, stats: { parses: 2, singles: 0 } })
  expect(await read(1)).toEqual({ data: { n: 1, qualified: 1 }, stats: { parses: 1, singles: 1 } })
  for (const party of [2, 3]) {
    const { rows } = await db.query<{ company: string, ids: string[] }>('SELECT company,ids FROM term_args WHERE party IN (1,$1) ORDER BY party', [party])
    await db.exec('SET ROLE service_role')
    try {
      const readOwn = 'SELECT jsonb_array_length(public.gridex_read_billing_source_values_compact_v1($1,$2)) n'
      expect((await db.query(readOwn, [rows[1].company, rows[1].ids])).rows).toEqual([{ n: 25 }])
      await expect(db.query(readOwn, [rows[1].company, [rows[0].ids[0]]])).rejects.toThrow('billing_source_value_missing')
    } finally { await db.exec('RESET ROLE') }
  }
}, 120_000)

it('lämnar tvetydiga och skadade besked till den ordinarie prövningen', async () => {
  const { rows } = await db.query(`
    SELECT count(*)::int n,count(gridex_billing_source.observations_e66_quarter_v1(
      gridex_utilts_binding.wire_tokens_v1(replace(raw,old_part,new_part)),tx,'.'))::int accepted
    FROM term_days CROSS JOIN (VALUES
      ($$DTM+354:1:805'$$,$$DTM+354:1:805'DTM+354:1:805'$$),
      ($$SEQ++1'$$,$$SEQ++1'RFF+AES:A'RFF+AES:B'$$),
      ($$QTY+136:0'$$,$$QTY+136:0'STS+8+INVALID'$$),
      ($$QTY+136:0'$$,$$QTY+136:NULL'$$),
      ($$MEA+AAZ++KWH'$$,$$MEA+AAZ++MWH'$$)
    ) v(old_part,new_part) WHERE n=25`)
  expect(rows).toEqual([{ n: 5, accepted: 0 }])
})

it('behåller anropet för lagrade avtal och lämnar inte ut avtalet eller källan direkt', async () => {
  const { rows } = await db.query(`
    SELECT count(*)::int n,count(*) FILTER (WHERE gridex_utilts_binding.stored_contract_v1(
      b.company,b.source,b.tx) IS DISTINCT FROM b.contract)::int changed FROM term_bound b`)
  expect(rows).toEqual([{ n: 33, changed: 0 }])
  expect((await db.query(`
    SELECT count(*)::int checks,count(DISTINCT p.oid)::int functions,bool_or(has_function_privilege(r, p.oid,'execute')) exposed
    FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r
    WHERE (pronamespace='gridex_utilts_binding'::regnamespace AND proname IN ('stored_contract_v1','stored_contract_tokens_v1'))
       OR (pronamespace='gridex_billing_source'::regnamespace AND proname IN ('bases_v1','observations_e66_quarter_v1'))`)).rows)
    // Fem funktioner gånger tre roller. Den femte är stored_contract_tokens_v1 med p_with_tokens (20270120673101).
    .toEqual([{ checks: 15, functions: 5, exposed: false }])
  await expect(db.query(`
    SELECT gridex_utilts_binding.stored_contract_v1(a.company,b.source,b.tx)
    FROM term_party a JOIN term_bound b ON b.party=1 AND b.n=25 WHERE a.party=2`))
    .rejects.toThrow('utilts_consumption_source_unavailable')
}, 60_000)

it('bevarar register, decimaler och kvalitet för en timme angiven som 1:805', async () => {
  const { rows } = await db.query(`
    WITH input AS (
      SELECT tx,gridex_utilts_binding.wire_tokens_v1(
        split_part(raw,'SEQ++1',1)||$$SEQ++1'RFF+AES:A'QTY+136:-0,010'STS+8+21'QTY+136:9007199254740993,125'UNT+25+1'UNZ+1+I'$$
      ) AS wire FROM term_days WHERE n=25
    )
    SELECT gridex_billing_source.observations_e66_quarter_v1(wire,tx,',')=jsonb_build_array(
      gridex_billing_source.observation_v1(wire,tx,0,','),gridex_billing_source.observation_v1(wire,tx,1,',')) AS same
    FROM input`)
  expect(rows).toEqual([{ same: true }])
})
