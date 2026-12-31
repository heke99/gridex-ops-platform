import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'

// r4456: frågan "äger en nyare period timmen?" ställs varje gång en E66-fil ska få sitt svar.
// Provet bygger en egen engångsdatabas med samma tabeller, index och funktion som den lokala databasen,
// utan statistik om tabellerna. Alla uppgifter är påhittade och databasen tas bort efteråt.
const SERVER = 'postgresql://postgres:postgres@127.0.0.1:54322/'
const database = `gridex_period_plan_${randomUUID().replaceAll('-', '')}`
const FUNCTION = 'gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)'
const TABLES = ['gridex_e66_intake.qualified', 'gridex_utilts_binding.contracts', 'public.meter_reading_series',
  'public.metering_values', 'gridex_e66_metering_stage.effects', 'gridex_utilts_binding.metering_application_receipts']
const tables = `array[${TABLES.map(name => `'${name}'`).join(',')}]`
// Databasens gräns för tjänstens anrop. En hel månad med kvartsvärden ska rymmas i den.
const LIMIT_MS = 8000
const MONTH = 2976

function psql(name: string, input: string) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('owned_native_local_only')
  return execFileSync('psql', [SERVER + name, '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    { input, encoding: 'utf8', timeout: 60000, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
}
const id = (name: string) => `md5('${name}')::uuid`
const ask = (file: string, company = 'bolag') =>
  psql(database, `SET statement_timeout=${LIMIT_MS}; SELECT gridex_e66_intake.newer_period_owns_hour_v1(${id(company)},${id(file)});`)

const series = (name: string, company: string, count: number, end: string, registered: string) => `
  INSERT INTO public.meter_reading_series(id,company_id,series_kind,message_code,external_metering_point_id,resolution,period_start,period_end,registration_date)
  VALUES(${id('serie-' + name)},${id(company)},'consumption','E66','735999000000000001','PT15M','2026-10-01','${end}','${registered}');
  INSERT INTO gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_version,contract_hash,contract)
  SELECT ${id('serie-' + name)},${id(company)},'test',${id(name)},'T-${name}',1,repeat('a',64),
    jsonb_build_object('metering',jsonb_build_object('meteringPointId',${id('punkt')}),'observations',(SELECT jsonb_agg(jsonb_build_object(
      'periodStart','${name}-'||i,'periodEnd','${name}-'||i+1,'direction','consumption','unit','kWh','quantity','1','quality','measured') ORDER BY i)
      FROM generate_series(1,${count}) i));`

/** En godkänd fil där varje värde är lagrat och gällande. */
const file = (name: string, count: number) => series(name, 'bolag', count, '2026-10-29', '2026-10-30') + `
  INSERT INTO gridex_e66_intake.qualified(source_id,transaction_id,series_id,contract_hash)
  VALUES(${id(name)},'T-${name}',${id('serie-' + name)},repeat('a',64));
  INSERT INTO public.metering_values(id,company_id,metering_point_id,is_current,revision_status,value_kwh,quality_code,canonical_dedupe_key)
  SELECT md5('${name}-varde-'||i)::uuid,${id('bolag')},${id('punkt')},true,'current',1,'measured',concat_ws('|',${id('bolag')}::text,${id('punkt')}::text,
    '${name}-'||i,'${name}-'||i+1,'default-register','default-product','consumption','kWh') FROM generate_series(1,${count}) i;
  INSERT INTO gridex_e66_metering_stage.effects(source_id,ordinal,metering_id,normalized_id)
  SELECT ${id(name)},i-1,md5('${name}-varde-'||i)::uuid,md5('${name}-norm-'||i)::uuid FROM generate_series(1,${count}) i;
  INSERT INTO gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,value_id)
  SELECT ${id('bolag')},'test',${id(name)},'T-${name}',i-1,md5('${name}-varde-'||i)::uuid FROM generate_series(1,${count}) i;`

/** Filens sista värde ersätts av en fil med en annan, nyare period. */
const newerPeriod = (name: string, owner: string, count: number) => series(name + '-nyare', owner, 1, '2026-10-30', '2026-11-02') + `
  INSERT INTO public.metering_values(id,company_id,metering_point_id,is_current,revision_status,value_kwh,quality_code,canonical_dedupe_key)
  SELECT ${id(name + '-ersatt')},company_id,metering_point_id,true,'current',2,'measured',canonical_dedupe_key
  FROM public.metering_values WHERE id=${id(`${name}-varde-${count}`)};
  UPDATE public.metering_values SET is_current=false,revision_status='replaced' WHERE id=${id(`${name}-varde-${count}`)};
  INSERT INTO gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,value_id)
  VALUES(${id(owner)},'test',${id(name + '-nyare')},'T-${name}-nyare',0,${id(name + '-ersatt')});`

beforeAll(() => {
  const copy = psql('postgres', `
    SELECT format('CREATE SCHEMA %I;',name) FROM unnest(array['gridex_e66_intake','gridex_utilts_binding','gridex_e66_metering_stage']) name;
    SELECT format('CREATE TABLE %I.%I (%s) WITH (autovacuum_enabled=off);',n.nspname,c.relname,
      string_agg(format('%I %s',a.attname,format_type(a.atttypid,a.atttypmod)),',' ORDER BY a.attnum))
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE a.attrelid=ANY(${tables}::regclass[]) AND a.attnum>0 AND NOT a.attisdropped GROUP BY n.nspname,c.relname;
    SELECT indexdef||';' FROM pg_indexes WHERE schemaname||'.'||tablename=ANY(${tables});
    SELECT pg_get_functiondef('${FUNCTION}'::regprocedure)||';';`)
  psql('postgres', `CREATE DATABASE ${database} TEMPLATE template0;`)
  psql(database, copy)
}, 60000)
afterAll(() => { psql('postgres', `DROP DATABASE IF EXISTS ${database} WITH (FORCE);`) })

it('svarar inom databasens gräns för en hel månad med kvartsvärden utan statistik', () => {
  psql(database, file('manad', MONTH))
  expect(psql(database, `SELECT count(*) FROM pg_stats WHERE schemaname IN ('public','gridex_e66_intake','gridex_utilts_binding','gridex_e66_metering_stage');`)).toBe('0')
  expect(ask('manad')).toBe('f')
  psql(database, newerPeriod('manad', 'bolag', MONTH))
  expect(ask('manad')).toBe('t')
}, 60000)

it('hinner inte utan inställningen, så provet visar det verkliga felet', () => {
  expect(() => psql(database, `BEGIN; ALTER FUNCTION ${FUNCTION} RESET enable_mergejoin; SET LOCAL statement_timeout=${LIMIT_MS};
    SELECT gridex_e66_intake.newer_period_owns_hour_v1(${id('bolag')},${id('manad')}); ROLLBACK;`)).toThrow(/statement timeout/)
}, 60000)

it('ger samma svar med och utan inställningen', () => {
  psql(database, ['ensam', 'nyare', 'granne'].map(name => file(name, 24)).join('')
    + newerPeriod('nyare', 'bolag', 24) + newerPeriod('granne', 'annat bolag', 24))
  const answers = (setting: string) => psql(database, `BEGIN; ALTER FUNCTION ${FUNCTION} ${setting} enable_mergejoin${setting === 'SET' ? '=off' : ''};
    SELECT string_agg(name||':'||gridex_e66_intake.newer_period_owns_hour_v1(md5(company)::uuid,md5(name)::uuid),',' ORDER BY slot)
    FROM (VALUES(1,'ensam','bolag'),(2,'nyare','bolag'),(3,'granne','bolag'),(4,'nyare','annat bolag')) asked(slot,name,company); ROLLBACK;`)
  expect(answers('RESET')).toBe('ensam:false,nyare:true,granne:false,nyare:false')
  expect(answers('SET')).toBe(answers('RESET'))
})
