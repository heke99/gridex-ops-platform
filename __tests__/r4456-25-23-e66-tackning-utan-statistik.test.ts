// r4456: 25.23
// Frågan om vilka timmar ett svar täcker ska ge samma svar som förut och vara linjär i antalet timmar även utan statistik. Alla uppgifter är påhittade.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { isCaptured } from './helpers/forwardMigration'

const FILE = '20270120661021_e66_coverage_without_statistics.sql', MIGRATION = readFileSync(`supabase/migrations/${FILE}`, 'utf8')
const HOURS = 240
const NAME = 'gridex_utilts_binding.e66_protected_request_coverage_v1'
const id = (kind: string, n: number | string = 1) => `md5('${kind}'||${n})::uuid`
const scope = `company_id=${id('c')}`
/** Två filer med egna transaktioner på samma begäran. Tabellerna analyseras aldrig, så planen saknar statistik. */
const seed = `
  insert into grid_owner_data_requests(id,company_id,customer_id,metering_point_id,request_scope) values(${id('q')},${id('c')},${id('k')},${id('p')},'meter_values');
  alter table metering_points disable trigger all;
  insert into metering_points(id,company_id,site_id,product_direction,measurement_type,metering_point_id) values(${id('p')},${id('c')},${id('s')},'consumption','consumption','735999000000000101');
  insert into ediel_messages(id,company_id,environment,grid_owner_data_request_id,direction,message_standard,message_family,message_code,metering_point_id,customer_id)
    select ${id('m', 'f')},${id('c')},'test',${id('q')},'inbound','edifact','UTILTS','E66',${id('p')},${id('k')} from generate_series(1,2) f;
  insert into metering_values(id,company_id,metering_point_id,customer_id,source_request_id,source_ediel_message_id,source_transaction_reference,is_current,revision_status,source_system,reading_type,direction,period_start,period_end,read_at,value_kwh)
    select ${id('v', 'i')},${id('c')},${id('p')},${id('k')},${id('q')},${id('m', 'f')},'T'||f,true,'current','ediel_utilts','consumption','consumption','2026-10-01Z'::timestamptz+i*interval '1h','2026-10-01Z'::timestamptz+(i+1)*interval '1h',now(),i
    from (select i,1+(i>${HOURS / 2})::int f from generate_series(1,${HOURS}) i) z;
  insert into normalized_metering_values(id,company_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_metering_value_id,revision_status,direction)
    select ${id('n', 'value_kwh::int')},company_id,metering_point_id,period_start,period_end,value_kwh,'ediel_utilts',id,'current','consumption' from metering_values where ${scope};
  insert into metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference,source_type)
    select ${id('l', 'value_kwh::int')},company_id,id,${id('n', 'value_kwh::int')},source_ediel_message_id,source_transaction_reference,'ediel_utilts' from metering_values where ${scope};
  insert into gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,contract_hash,value_id,normalized_id,source_link_id,value_hash,normalized_hash)
    select v.company_id,'test',v.source_ediel_message_id,v.source_transaction_reference,v.value_kwh::int,decode(repeat('aa',32),'hex'),v.id,n.id,${id('l', 'v.value_kwh::int')},
      gridex_utilts_binding.application_value_hash_v1(v),gridex_utilts_binding.application_normalized_hash_v1(n)
    from metering_values v join normalized_metering_values n on n.source_metering_value_id=v.id where v.${scope};
  insert into ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,syntax_result,guide_validation_result,processability_result,disposition,persistence_status,planned_response_type,persisted_series_id)
    select ${id('c')},'test',${id('m', 'f')},'T'||f,'positive','positive','positive','accepted','persisted','positive_aperak',${id('h', 'f')} from generate_series(1,2) f;
  insert into meter_reading_series(id,company_id,dedupe_key,source_ediel_message_id,is_current) select ${id('h', 'f')},${id('c')},'d'||f,${id('m', 'f')},true from generate_series(1,2) f;
  insert into gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_version,contract,contract_hash)
    select ${id('h', 'f')},${id('c')},'test',${id('m', 'f')},'T'||f,1,jsonb_build_object('metering',jsonb_build_object('capability','write','sourceRequestId',${id('q')},'customerId',${id('k')},'meteringPointId',${id('p')})),repeat('aa',32) from generate_series(1,2) f`
/** En ändring per villkor. Varje ska ta bort eller behålla exakt samma timmar i båda versionerna. */
const CHANGES: Array<[string, string]> = [
  ['oförändrat', 'select 1'],
  ['ersatta timmar', `update metering_values set is_current=false where ${scope} and value_kwh::int%7=0`],
  ['ändrade värden efter kvittot', `update metering_values set value_kwh=value_kwh+0.5 where ${scope} and value_kwh::int%5=0`],
  ['äldre normaliserade värden', `update normalized_metering_values set revision_status='superseded' where ${scope} and quantity_kwh::int%4=0`],
  ['annan kund på en timme', `update metering_values set customer_id=${id('k', 2)} where ${scope} and value_kwh::int=11`],
  ['annan begäran på en timme', `update metering_values set source_request_id=${id('q', 2)} where ${scope} and value_kwh::int between 20 and 40`],
  ['annat bolag på källraderna', `update metering_value_sources set company_id=${id('c', 2)} where ${scope} and normalized_metering_value_id=${id('n', 12)}`],
  ['annan riktning', `update metering_values set direction='production',reading_type='production' where ${scope} and value_kwh::int=13`],
  ['en fil är inte godkänd', `update ediel_ack_transaction_results set disposition='processability_rejected',planned_response_type='negative_aperak' where ${scope} and source_transaction_id='T1'`],
  ['en ersatt serie', `update meter_reading_series set is_current=false where ${scope} and dedupe_key='d2'`],
  ['annat kontrakt', `update gridex_utilts_binding.contracts set contract_hash=repeat('bb',32) where ${scope} and transaction_id='T2'`],
  ['filen i en annan miljö', `update ediel_messages set environment='production' where ${scope} and id=${id('m', 2)}`],
  ['bara faktureringsunderlag', `update grid_owner_data_requests set request_scope='billing_underlay' where ${scope}`],
  ['en timme utan slut', `update metering_values set period_end='infinity' where ${scope} and value_kwh::int=14`],
]
let db: PGlite
const coverage = async (range = '[2026-10-01Z,2027-01-01Z)', company = id('c')) =>
  (await db.query<{ value: string }>(`select ${NAME}(${company},${id('q')},'test','${range}')::text as value`)).rows[0].value
/** Flest rader som något led i planen har läst. */
async function largestStep(): Promise<number> {
  const { rows: [{ body }] } = await db.query<{ body: string }>(`select prosrc as body from pg_proc where oid='${NAME}(uuid,uuid,text,tstzrange)'::regprocedure`)
  const text = body.replaceAll('p_company_id', id('c')).replaceAll('p_request_id', id('q')).replaceAll('p_environment', `'test'::text`).replaceAll('p_sent_range', `'[2026-10-01Z,2027-01-01Z)'::tstzrange`)
  const plan = (await db.query<{ 'QUERY PLAN': Array<{ Plan: Step }> }>(`explain (analyze,format json) ${text}`)).rows[0]['QUERY PLAN'][0].Plan
  const size = (step: Step): number => Math.max(step['Actual Loops'] * (step['Actual Rows'] + (step['Rows Removed by Join Filter'] ?? 0) + (step['Rows Removed by Filter'] ?? 0)), ...(step.Plans ?? []).map(size))
  return size(plan)
}
type Step = { 'Actual Loops': number; 'Actual Rows': number; 'Rows Removed by Join Filter'?: number; 'Rows Removed by Filter'?: number; Plans?: Step[] }
const answers = async () => {
  const result: Record<string, string[]> = {}
  for (const [name, change] of CHANGES) {
    await db.exec(`begin; set local session_replication_role=replica; ${change}`)
    try { result[name] = [await coverage(), await coverage('[2026-10-02Z,2026-10-03Z)'), await coverage(undefined, id('c', 2))] } finally { await db.exec('rollback') }
  }
  return result
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set session_replication_role=replica; ${seed}; set session_replication_role=origin`)
}, 600_000)
afterAll(() => db?.close())

describe('vilka timmar ett svar på vår begäran täcker', () => {
  it('ger samma svar som förut och läser varje timme ett fåtal gånger utan statistik', async () => {
    const source = async () => (await db.query<{ ddl: string }>(`select pg_get_functiondef('${NAME}(uuid,uuid,text,tstzrange)'::regprocedure) ddl`)).rows[0].ddl
    const captured = isCaptured(FILE) ? await source() : null
    if (captured) {
      // schema.sql har redan ändringen. Filens egna textbyten görs baklänges, och filen ska sedan ge exakt samma text igen.
      const swaps = [...MIGRATION.matchAll(/\$o\$([\s\S]*?)\$o\$,\$n\$([\s\S]*?)\$n\$/g)].reverse()
      await db.exec(swaps.reduce((text, [, old, next]) => text.replaceAll(next, () => old), captured))
      expect(await source()).not.toBe(captured)
    }
    const before = await answers(), slow = await largestStep()
    expect(new Set(Object.values(before).map(value => value[0])).size).toBeGreaterThan(9)
    expect(before['oförändrat'][0]).toBe('{["2026-10-01 01:00:00+00","2026-10-11 01:00:00+00")}')
    expect(slow).toBeGreaterThan(HOURS * HOURS / 4)
    await db.exec(MIGRATION)
    if (captured) expect(await source()).toBe(captured)
    expect(await answers()).toEqual(before)
    expect(await largestStep()).toBeLessThan(HOURS * 10)
  }, 120_000)
})
