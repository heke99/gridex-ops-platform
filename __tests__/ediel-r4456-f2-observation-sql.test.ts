// r4456: F2
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const samples = process.env.F2_MONTH === '1' ? 744 : 96
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Keep the original oracle even after the canonical schema is refreshed.
  const source = readFileSync('supabase/migrations/20260930175405_ediel_billing_qualified_exact_source_basis.sql', 'utf8')
  const signature = 'CREATE FUNCTION gridex_billing_source.observation_v1'
  const start = source.indexOf(signature)
  const oracle = source.slice(start, source.indexOf('END $$;', start) + 7)
  await db.exec(oracle.replace(signature, 'CREATE FUNCTION gridex_billing_source.before_f2'))
  await db.exec('SET check_function_bodies = on')
  await db.exec(readFileSync('supabase/migrations/20270120000002_r4456_f2_observation.sql', 'utf8'))
}, 120_000)

afterAll(async () => { await db?.close() })

it('keeps both decoders private', async () => {
  const { rows } = await db.query(`
    SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')) AS exposed, count(*)::int AS checks
    FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r
    WHERE pronamespace = 'gridex_billing_source'::regnamespace
      AND proname IN ('observation_v1', 'observations_e66_quarter_v1')
  `)
  expect(rows).toEqual([{ exposed: false, checks: 6 }])
})

it('preserves register, quality, transaction, decimal and company boundaries', async () => {
  await db.exec(`
CREATE TEMP TABLE examples(company_id text, sample text, tokens jsonb, mark text);
INSERT INTO examples
SELECT company_id, sample, gridex_utilts_binding.wire_tokens_v1(
  $$UNB+UNOC:3+A:ZZ+B:ZZ+230831:1200+I++23-DDQ-E66-T++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+D+9+AB'DTM+735:?+0200:406'IDE+24+OWN'LIN+++8716867000030:::9'DTM+324:202307010000202308010000:719'DTM+354:15:806'MEA+AAZ++MWH'$$ ||
  replace(body, '@', amount) || $$IDE+24+OTHER'SEQ++1'QTY+136:700'UNT+12+1'UNZ+1+I'$$
), mark
FROM (VALUES ('Gridex', '9007199254740993.125', '.'), ('A', '-1,234', ','), ('B', '0.002', '.')) c(company_id,amount,mark)
CROSS JOIN (VALUES
 ('registers', $$SEQ++1'RFF+AES:A'QTY+136:@'STS+8+21'QTY+136:@'SEQ++2'RFF+AES:B'QTY+136:@'SEQ++3'RFF+AES:A'QTY+136:@'$$),
 ('missing', $$SEQ++1'QTY+136:@'SEQ++2'RFF+AES:'QTY+136:@'SEQ++3'QTY+136:@'$$),
 ('other', $$SEQ++1'QTY+136:@'QTY+135:0'STS+8+46'QTY+136:@'STS+8+113'$$),
 ('bad quality', $$SEQ++1'QTY+136:@'STS+8+21'STS+8+56'QTY+136:@'STS+8+INVALID'$$),
 ('no sequence', $$QTY+136:@'$$),
 ('edge', $$QTY+136:@'SEQ++1'QTY+136:@'RFF+AES:A'QTY+136:@'STS+8+125'$$)
) cases(sample,body);

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM examples CROSS JOIN generate_series(0,4) i
 WHERE gridex_billing_source.observation_v1(tokens,'OWN',i,mark)
 IS DISTINCT FROM gridex_billing_source.before_f2(tokens,'OWN',i,mark);
 IF n <> 0 THEN RAISE EXCEPTION '% observation mismatches',n; END IF;
 IF (SELECT count(DISTINCT gridex_billing_source.observation_v1(tokens,'OWN',0,mark)->>'quantityKwh')
     FROM examples WHERE sample='registers') <> 3 THEN RAISE EXCEPTION 'company inputs mixed or missing'; END IF;
 IF EXISTS (SELECT FROM examples WHERE sample IN ('bad quality','no sequence')
    AND gridex_billing_source.observation_v1(tokens,'OWN',0,mark) IS NOT NULL)
 THEN RAISE EXCEPTION 'invalid observation accepted'; END IF;
END $$;
  `)
})

it('keeps the previous rejection for ambiguous prior register references', async () => {
  await db.exec(`
DO $$
DECLARE
 t jsonb:=gridex_utilts_binding.wire_tokens_v1(
   $wire$UNB+UNOC:3+A:ZZ+B:ZZ+230831:1200+I++23-DDQ-E66-T++++1'BGM+E66::260+D+9+AB'DTM+735:?+0200:406'IDE+24+OWN'LIN+++8716867000030:::9'DTM+324:202307010000202308010000:719'DTM+354:60:806'MEA+AAZ++KWH'SEQ++1'RFF+AES:A'RFF+AES:B'QTY+136:1'QTY+136:2'UNT+13+1'$wire$);
BEGIN
 IF gridex_billing_source.observation_v1(t,'OWN',0)
    IS DISTINCT FROM gridex_billing_source.before_f2(t,'OWN',0)
 THEN RAISE EXCEPTION 'changed choice of register for current quantity'; END IF;
 BEGIN
   PERFORM gridex_billing_source.before_f2(t,'OWN',1);
   RAISE EXCEPTION 'broken fixture for ambiguous prior register';
 EXCEPTION WHEN cardinality_violation THEN NULL;
 END;
 BEGIN
   PERFORM gridex_billing_source.observation_v1(t,'OWN',1);
   RAISE EXCEPTION 'ambiguous prior register accepted';
 EXCEPTION WHEN cardinality_violation THEN NULL;
 END;
END $$;
  `)
})

it('matches the scalar decoder for hourly and quarter-hour bulk input and rejects invalid input', async () => {
  await db.exec(`
DO $$
DECLARE
 body text := $wire$UNB+UNOC:3+A:ZZ+B:ZZ+230831:1200+I++23-DDQ-E66-T++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+D+9+AB'DTM+735:?+0200:406'IDE+24+OWN'LIN+++8716867000030:::9'DTM+324:202307010000202308010000:719'DTM+354:@'MEA+AAZ++KWH'SEQ++1'QTY+136:-0.010'STS+8+21'QTY+136:2'SEQ++2'QTY+136:9007199254740993.125'STS+8+125'UNT+15+1'UNZ+1+I'$wire$;
 tokens jsonb;
 interval_code text;
 actual jsonb;
 expected jsonb;
BEGIN
 FOREACH interval_code IN ARRAY ARRAY['15:806','60:806'] LOOP
   tokens:=gridex_utilts_binding.wire_tokens_v1(replace(body,'@',interval_code));
   actual:=gridex_billing_source.observations_e66_quarter_v1(tokens,'OWN','.');
   SELECT jsonb_agg(gridex_billing_source.before_f2(tokens,'OWN',i) ORDER BY i)
     INTO expected FROM generate_series(0,2) i;
   IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'bulk mismatch %',interval_code; END IF;
   IF gridex_billing_source.observations_e66_quarter_v1(tokens,'MISSING','.') IS NOT NULL
      OR gridex_billing_source.observations_e66_quarter_v1(
        gridex_utilts_binding.wire_tokens_v1(replace(replace(body,'@',interval_code),'STS+8+21','STS+8+INVALID')),'OWN','.') IS NOT NULL
   THEN RAISE EXCEPTION 'invalid observation admitted to bulk path'; END IF;
 END LOOP;
END $$;
  `)
})

it('uses a single AES only when it applies to all hourly quantities', async () => {
  await db.exec(`
DO $$
DECLARE
 body text := $wire$UNB+UNOC:3+A:ZZ+B:ZZ+230831:1200+I++23-DDQ-E66-T++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+D+9+AB'DTM+735:?+0200:406'IDE+24+OWN'LIN+++8716867000030:::9'DTM+324:202307010000202308010000:719'DTM+354:60:806'MEA+AAZ++KWH'SEQ++1'RFF+AES:A'QTY+136:-0.010'STS+8+21'QTY+136:2'QTY+136:9007199254740993.125'STS+8+125'UNT+15+1'UNZ+1+I'$wire$;
 tokens jsonb;
 rejected text;
 actual jsonb;
 expected jsonb;
BEGIN
 tokens:=gridex_utilts_binding.wire_tokens_v1(body);
 actual:=gridex_billing_source.observations_e66_quarter_v1(tokens,'OWN','.');
 SELECT jsonb_agg(gridex_billing_source.before_f2(tokens,'OWN',i) ORDER BY i)
 INTO expected FROM generate_series(0,2) i;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'single-register bulk mismatch'; END IF;
 FOREACH rejected IN ARRAY ARRAY[
  replace(body,'RFF+AES:A','RFF+AES:A''RFF+AES:B'),
  replace(body,'STS+8+21','STS+8+21''SEQ++2'),
  replace(body,'RFF+AES:A','QTY+136:1''RFF+AES:A'),
  replace(body,'RFF+AES:A','RFF+AES:'),
  replace(body,'60:806','15:806')
 ] LOOP
   IF gridex_billing_source.observations_e66_quarter_v1(gridex_utilts_binding.wire_tokens_v1(rejected),'OWN','.') IS NOT NULL
   THEN RAISE EXCEPTION 'expected scalar fallback'; END IF;
 END LOOP;
END $$;
  `)
})

// F2_MONTH=1 also times the original cubic algorithm on all 744 hours of July.
it.each([true, false])('matches each hourly observation (AES register present: %s)', async (hasRegister) => {
  await db.exec(`
DO $$
DECLARE
 tokens jsonb := gridex_utilts_binding.wire_tokens_v1(
   $wire$UNB+UNOC:3+A:ZZ+B:ZZ+230831:1200+I++23-DDQ-E66-T++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+D+9+AB'DTM+735:?+0200:406'IDE+24+OWN'LIN+++8716867000030:::9'DTM+324:202307010000202308010000:719'DTM+354:60:806'MEA+AAZ++KWH'SEQ++1'${hasRegister ? "RFF+AES:REG'" : ''}$wire$
   || (SELECT string_agg('QTY+136:' || i || '''','' ORDER BY i) FROM generate_series(1,${samples}) i)
   || $wire$UNT+${samples + (hasRegister ? 11 : 10)}+1'UNZ+1+I'$wire$);
 started timestamptz;
 old_time interval;
 new_time interval;
 expected jsonb[];
 actual jsonb[];
BEGIN
 started := clock_timestamp();
 expected := ARRAY(SELECT gridex_billing_source.before_f2(tokens,'OWN',i) FROM generate_series(0,${samples - 1}) i ORDER BY i);
 old_time := clock_timestamp()-started;
 started := clock_timestamp();
 IF ${hasRegister} THEN
   IF gridex_billing_source.observations_e66_quarter_v1(tokens,'OWN','.') IS DISTINCT FROM to_jsonb(expected)
   THEN RAISE EXCEPTION 'wrong hourly register'; END IF;
   actual := ARRAY(SELECT gridex_billing_source.observation_v1(tokens,'OWN',i) FROM generate_series(0,${samples - 1}) i ORDER BY i);
 ELSE
   actual := ARRAY(SELECT jsonb_array_elements(gridex_billing_source.observations_e66_quarter_v1(tokens,'OWN','.')));
 END IF;
 new_time := clock_timestamp()-started;
 RAISE NOTICE 'E66 ${hasRegister ? 'scalar' : 'bulk'} % observations, before %, after %',cardinality(actual),old_time,new_time;
 IF actual IS DISTINCT FROM expected OR array_position(actual,NULL) IS NOT NULL THEN RAISE EXCEPTION 'hourly results changed'; END IF;
 IF new_time >= old_time THEN RAISE EXCEPTION 'no speedup'; END IF;
END $$;
  `, { onNotice: n => { if (n.message?.startsWith('E66 ')) console.log(n.message) } })
}, 600_000)
