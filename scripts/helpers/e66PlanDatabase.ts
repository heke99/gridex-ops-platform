import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

// En egen engångsdatabas med samma tabeller, index och funktioner som den lokala databasen men utan statistik.
// Alla uppgifter är påhittade och databasen tas bort efteråt.
const SERVER = 'postgresql://postgres:postgres@127.0.0.1:54322/'
const REWRITE = 'supabase/migrations/20270120680263_e66_value_lookup_by_key.sql'
export const NEWER = 'gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)'
export const SEAL = 'public.gridex_seal_e66_completion_v1(uuid,text,uuid,uuid,uuid,uuid)'
const TABLES = ['gridex_e66_intake.qualified', 'gridex_e66_intake.work', 'gridex_e66_intake.completions', 'gridex_e66_metering_stage.jobs',
  'gridex_e66_metering_stage.effects', 'gridex_utilts_binding.contracts', 'gridex_utilts_binding.receipts',
  'gridex_utilts_binding.metering_application_receipts', 'public.meter_reading_series', 'public.metering_values',
  'public.normalized_metering_values', 'public.billing_underlays']
const tables = `array[${TABLES.map(name => `'${name}'`).join(',')}]`

/** Planval som databasen kan hamna i. Varje rad stänger av de andra sätten att slå ihop tabeller. */
export const PLANS = {
  fri: '', 'utan merge': 'SET enable_mergejoin=off;', 'bara nested loop': 'SET enable_mergejoin=off; SET enable_hashjoin=off;',
  'helst hash': 'SET enable_mergejoin=off; SET enable_nestloop=off;', 'helst merge': 'SET enable_hashjoin=off; SET enable_nestloop=off;',
}

export const id = (name: string) => `md5('${name}')::uuid`

export function psql(name: string, input: string) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('owned_native_local_only')
  return execFileSync('psql', [SERVER + name, '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    { input, encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
}

/** Funktionen före omskrivningen, med namnet NAMN_before. Den gamla texten står i migreringen. */
function before(signature: string) {
  const [, old, updated] = readFileSync(REWRITE, 'utf8').split(`('${signature}'`)[1].match(/\$a\$([\s\S]*?)\$a\$[\s\S]*?\$b\$([\s\S]*?)\$b\$/)!
  const definition = psql('postgres', `SELECT pg_get_functiondef('${signature}'::regprocedure);`)
  const text = definition.split(updated).length === 2 ? definition.replace(updated, () => old) : definition
  if (text.split(old).length !== 2) throw Error('e66_plan_predecessor_changed')
  const name = signature.split('(')[0]
  return text.replace(`FUNCTION ${name}(`, `FUNCTION ${name}_before(`) + ';'
}

export function createPlanDatabase(extra: string) {
  const name = `gridex_e66_plan_${randomUUID().replaceAll('-', '')}`
  const copy = psql('postgres', `
    SELECT format('CREATE SCHEMA %I;',name) FROM unnest(array['gridex_e66_intake','gridex_utilts_binding','gridex_e66_metering_stage']) name;
    SELECT format('CREATE TABLE %I.%I (%s) WITH (autovacuum_enabled=off);',n.nspname,c.relname,
      string_agg(format('%I %s',a.attname,format_type(a.atttypid,a.atttypmod)),',' ORDER BY a.attnum))
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE a.attrelid=ANY(${tables}::regclass[]) AND a.attnum>0 AND NOT a.attisdropped GROUP BY n.nspname,c.relname;
    SELECT indexdef||';' FROM pg_indexes WHERE schemaname||'.'||tablename=ANY(${tables}) AND indexdef NOT LIKE '%USING gist%';`)
  const installed = psql('postgres', `SELECT pg_get_functiondef(x::regprocedure)||';' FROM unnest(array['${NEWER}','${SEAL}']) x;`)
  psql('postgres', `CREATE DATABASE ${name} TEMPLATE template0;`)
  try { psql(name, copy + extra + installed + before(NEWER) + before(SEAL)) } catch (error) { dropPlanDatabase(name); throw error }
  return name
}
export const dropPlanDatabase = (name: string) => { psql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE);`) }

/** Statistiken räknas som tabellerna ser ut just då. */
export const analyze = TABLES.map(name => `ANALYZE ${name};`).join('')
