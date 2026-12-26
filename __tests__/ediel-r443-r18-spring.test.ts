import { installResponseActor, responseActor } from './helpers/r443ResponseActor'
import { utiltsReadingSql } from './helpers/utiltsReadingSql'
import { measurementQuarter } from '@/lib/ediel/operations/messages166'
import { parseMeteringObservations } from '@/lib/ediel/utilts/meteringObservationParser'
import { parseUtilts } from '@/lib/ediel/utilts/parseUtilts'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
vi.mock('@/lib/ediel/matching', () => ({matchMeteringPointIdByIdentifier:async()=>null,matchSiteAndCustomerForMeteringPoint:async()=>null}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const reportedAt='2027-03-28T03:45:00+02:00'
const receivedAt='2027-03-28T03:47:00+02:00'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { vi, beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest'

// Executes the actual persistence, decimal, contract and stored-return owners.
// Finite external authority ports below do not prove native RLS, provider,
// concurrent sessions, reception provenance or legal eSett certification.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const environment = 'test'
const company = '10000000-0000-4000-8000-000000000001'
const source = '20000000-0000-4000-8000-000000000001'
const guideHash = 'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2'
let db: PGlite
function definition(name: string) {
  const start = schema.indexOf('CREATE FUNCTION ' + name + '(')
  if (start < 0) throw Error('Missing actual routine ' + name)
  const tail = schema.slice(start), delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(tail)!
  const ddl = tail.slice(0, tail.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length) + delimiter[1].length + 1)
  return ddl
}
function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw Error('Missing actual table ' + name)
  return schema.slice(start, schema.indexOf('\n);', start) + 3)
}
const routines = [
  'area_product_v1','settlement_area_identity_v1','settlement_area_item_matches_v1',
  's01_l359_area_identity_v1','s01_l359_item_matches_v1','require_s01_l359_basis_v1','esco_local_time_v1','wire_tokens_by_split_v1','wire_tokens_v1','source_context_v1','canonical_decimal_v2','exact_keys_v1','absolute_v1',
  'valid_transaction_reference_v2','validate_contract_base_v1','validate_legacy_contract_v1','validate_contract_v1',
  'missing_source_quality_v2','validate_decimal_source_v2','unowned_regulating_object_v1','supported_point_v1',
  'validate_rejected_contract_v3','valid_rejected_item_v3','legacy_retry_item_v1','persist_series_v2','persist_series_v1','persist_consumption_before_precision_v1','stored_contract_tokens_v1','stored_contract_v1','decimal_rules_v1','preserve_committed_projection_v1','persist_consumption_before_actor_v1',
]
async function seed(raw: string, sid = source, code = 'E66') {
  await db.query(`insert into public.ediel_messages(id,company_id,environment,test_flag,message_received_at,direction,message_family,message_code,raw_payload) values($1,$2,$5,$6,$7,'inbound','UTILTS',$4,$3)`, [sid,company,raw,code,environment,1,receivedAt])
  const basis = {version:'25-A-5:r5',snapshot:{version:'25-A-5:r5',rulePack:{market:'electricity',family:'UTILTS',guide_version:'25-A-5',guide_revision:'5'},guideSources:[{source_type:'technical_guide',revision:'25-A-5',source_hash:guideHash,source_locator:'https://www.ediel.se/Portal/Document/3364'}]}}
  await db.query(`insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence) values($1,$2,$5,'inbound',encode(sha256(convert_to($3,'UTF8')),'hex'),$4)`,[sid,company,raw,JSON.stringify(basis),environment])
}
async function effects() {
  return (await db.query<{state: Record<string, number>}>(`select jsonb_build_object('receipts',(select count(*) from gridex_utilts_binding.receipts),'acks',(select count(*) from public.ediel_ack_transaction_results),'series',(select count(*) from public.meter_reading_series),'values',(select count(*) from public.meter_reading_values),'contracts',(select count(*) from gridex_utilts_binding.contracts)) state`)).rows[0].state
}
async function publicPersist(raw: string, transactions: unknown[], sid = source, code = 'E66') {
  await db.exec('set local role service_role')
  const answer = (await db.query<{result: Record<string, unknown>[]}>(`select public.gridex_persist_utilts_consumption_v1($1,$6,$2,$3,$4,$5::jsonb,$7) result`,[company,sid,code,raw,JSON.stringify(transactions),environment,responseActor])).rows[0].result
  await db.exec('reset role')
  return answer
}
async function boot() {
  db = new PGlite()
  await db.exec(`create schema gridex_utilts_binding;create schema gridex_ediel_source_rules;create schema gridex_e66_intake;create schema extensions;
    create function public.digest(value bytea, algorithm text) returns bytea language sql immutable as $$select case when algorithm='sha256' then sha256(value) end$$;`)
  for (const name of [
    'public.ediel_messages','public.ediel_ack_transaction_results','public.meter_reading_series','public.meter_reading_values',
    'gridex_utilts_binding.receipts','gridex_utilts_binding.contracts','gridex_ediel_source_rules.receipts',
    'gridex_e66_intake.work','gridex_e66_intake.sg11_compatibility_holds',
  ]) await db.exec(table(name))
  await db.exec(`alter table public.ediel_messages add primary key(id);
    alter table public.ediel_ack_transaction_results add unique(company_id,environment,source_message_id,source_transaction_id);
    alter table public.meter_reading_series add primary key(id);alter table public.meter_reading_series add unique(company_id,dedupe_key);
    alter table gridex_utilts_binding.receipts add primary key(source_message_id);
    alter table gridex_utilts_binding.contracts add primary key(series_id);`)
  await db.exec(utiltsReadingSql(schema))
  for (const routine of routines) await db.exec(definition('gridex_utilts_binding.' + routine))
  for (const name of ['gridex_guard_meter_reading_series_tenant','gridex_guard_immutable_meter_reading_series','gridex_guard_meter_reading_value_tenant','gridex_guard_immutable_meter_reading_value']) await db.exec(definition('public.' + name))
  await db.exec(`create trigger meter_reading_series_tenant_guard before insert or update on public.meter_reading_series for each row execute function public.gridex_guard_meter_reading_series_tenant();
    create trigger meter_reading_series_immutable_guard before delete or update on public.meter_reading_series for each row execute function public.gridex_guard_immutable_meter_reading_series();
    create trigger meter_reading_values_tenant_guard before insert or update on public.meter_reading_values for each row execute function public.gridex_guard_meter_reading_value_tenant();
    create trigger meter_reading_values_immutable_guard before delete or update on public.meter_reading_values for each row execute function public.gridex_guard_immutable_meter_reading_value();`)
  await db.exec(definition('gridex_ediel_source_rules.require_v1'))
  // Finite external authority ports: the actual actor wrapper and public return
  // owner execute, but this harness does not reproduce their external graphs.
  await db.exec(`create role service_role;create role anon;create role authenticated;
    create schema gridex_received_sources;create schema gridex_ediel_inbound_context;create schema gridex_received_reading_expectations;
    create function gridex_utilts_binding.lock_storage_graph_v1() returns void language sql as $$select$$;
    create function gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb) returns void language sql as $$select$$;
    create function gridex_received_sources.require_utilts_transaction_v1(uuid,uuid,text,text,text,jsonb) returns void language sql as $$select$$;
    create function gridex_ediel_inbound_context.require_v1(uuid,uuid) returns jsonb language sql as $$select '{"actorRole":"electricity_supplier"}'::jsonb$$;
    create function gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid) returns void language sql as $$select$$;`)
  await installResponseActor(db, company)
  // The current public wrapper delegates to the actual owner retained by the E66 cutover.
  await db.exec(definition('gridex_e66_intake.persist_owned_utilts_v1'))
  await db.exec(`revoke all on function gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)
    from public,anon,authenticated,service_role`)
  await db.exec(definition('public.gridex_persist_utilts_consumption_v1'))

  for (const name of ['persist_consumption_before_precision_v1','stored_contract_v1']) {
    const signature = name === 'stored_contract_v1' ? '(uuid,uuid,text)' : '(uuid,text,uuid,text,text,jsonb)'
    await db.exec(`revoke all on function gridex_utilts_binding.${name}${signature} from public`)
  }
}
describe('R18 spring E66 SQL persistence', () => {
  beforeAll(boot, 30_000)
  afterAll(async () => { await db?.close() })
  afterEach(async () => { await db.exec('rollback') })


  it('stores adjacent fixed-market-time spring quarters and separates registration and receipt from independent report evidence', async () => {
    await db.exec('begin')
    const original=energyHandoffMessage('2027-03-28',company)
    // DTM+735 +0100 fixes the measurement and registration wall clock.
    // The local civil clock jumps from 01:59 to 03:00. Receipt occurs two minutes after reporting.
    const head=original.raw_payload!.split("SEQ++1'")[0].replace('260831:1811','270328:0343')
      .replace('202703281811','202703280240').replace('?+0200:406','?+0100:406')
      .replace('202607010000202607010015','202703280145202703280215').replace('202607010020','202703280230')
    const prefix = head + "SEQ++1'QTY+136:2'SEQ++2'QTY+136:3'"
    const raw=prefix+"UNT+"+(prefix.split("UNH+")[1].split("'").length)+"+1'UNZ+1+260831181101'"
    await db.exec('create function public.ediel_is_qualified_retention_transition_v1(public.ediel_messages,public.ediel_messages) returns boolean language sql as $$select false$$')
    await db.exec(definition('gridex_received_sources.seal_utilts_insert_v1'))
    await db.exec('CREATE TRIGGER gridex_seal_received_utilts_source BEFORE INSERT OR UPDATE ON public.ediel_messages FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.seal_utilts_insert_v1()')
    await seed(raw)
    const snapshot=(await db.query<{execution_context_snapshot:typeof original.execution_context_snapshot}>('select execution_context_snapshot from public.ediel_messages where id=$1 and company_id=$2',[source,company])).rows[0]
    const message={...original,...snapshot,id:source,raw_payload:raw,message_received_at:receivedAt,created_at:receivedAt,
      customer_id:null,site_id:null,metering_point_id:null,grid_owner_id:null}
    const expected=[
      {periodStart:'2027-03-28T00:45:00.000Z',periodEnd:'2027-03-28T01:00:00.000Z'},
      {periodStart:'2027-03-28T01:00:00.000Z',periodEnd:'2027-03-28T01:15:00.000Z'},
    ]
    const parsed=parseMeteringObservations(parseUtilts(raw))
    expect(parsed).toMatchObject(expected)
    const policy=resolveCanonicalMessagePolicy(message)!
    const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy:policy})
    expect(runtime.validation.ok,JSON.stringify(runtime.validation.issues)).toBe(true)
    expect(runtime.transactionDispositions).toMatchObject([{disposition:'accepted',responseType:'positive_aperak'}])
    const transactions=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:runtime.facts.transactions,
      dispositions:runtime.transactionDispositions,matches:[],rawSegments:runtime.facts.rawSegments})
    const contracts=await prepareUtiltsConsumptionContracts({message,runtime,policy,matches:[],dataRequest:null,
      fallback:{customerId:null,siteId:null,meteringPointId:null,gridOwnerId:null},allowConsumption:true})
    expect(contracts[0].observations).toMatchObject(expected)
    const args=prepareUtiltsPersistenceRpcArguments({companyId:company,environment,sourceMessageId:source,messageCode:'E66',rawPayload:raw,transactions,contracts,actorUserId:responseActor})
    const result=await publicPersist(raw,args.p_transactions)
    expect(result[0]).toMatchObject({persistenceStatus:'persisted',versionState:'current'})
    expect((await publicPersist(raw,args.p_transactions))[0]).toMatchObject({idempotentReplay:true})
    expect(await effects()).toEqual({receipts:1,acks:1,series:1,values:2,contracts:1})
    await db.exec('commit;begin')
    const read=await db.query<{at:Date,quantity:string,received:Date,registered:Date,local_registration:string,contract:typeof contracts[number]}>(`
       select v.reading_at at,v.quantity::text quantity,m.message_received_at received,s.registration_date registered,
       to_char(s.registration_date at time zone 'Europe/Stockholm','YYYY-MM-DD HH24:MI') local_registration,
       gridex_utilts_binding.stored_contract_v1(m.company_id,m.id,s.source_transaction_reference) contract
       from public.ediel_messages m join public.meter_reading_series s on s.source_ediel_message_id=m.id and s.company_id=m.company_id
       join public.meter_reading_values v on v.series_id=s.id and v.company_id=s.company_id
       where m.company_id=$1 and m.id=$2 order by v.source_order`,[company,source])
    expect(read.rows).toHaveLength(2)
    for(const [i,row] of read.rows.entries()){
      expect(row.at.toISOString()).toBe(expected[i].periodStart)
      expect(row.quantity).toBe(String(i+2))
      expect(row.contract.observations[i]).toMatchObject(expected[i])
      expect(row.registered.toISOString()).toBe('2027-03-28T01:30:00.000Z')
      expect(row.local_registration).toBe('2027-03-28 03:30')
      // Neither DTM+597, DTM+137, UNB nor receipt is a reporting event.
      // This separate fixture only checks the scoped review of the stored quarters.
      const scope = { companyId: company, environment, caseId: row.contract.transactionId,
        legalPartyId: '91100', objectId: '735999260731000007' } as const
      const report = { ...scope, at: reportedAt, reference: 'synthetic-report' }
      const wall = i === 0 ? '2027-03-28T01:45:00' : '2027-03-28T02:00:00'
      expect(measurementQuarter(scope, wall, report)).toEqual({
        start: row.at.toISOString(), end: row.contract.observations[i].periodEnd, reportedAt,
      })
      expect(measurementQuarter(scope, wall, { ...report, reference: '' })).toBeNull()
      expect(measurementQuarter(scope, wall, { ...report, companyId: 'other' })).toBeNull()
      expect(row.received.toISOString()).toBe('2027-03-28T01:47:00.000Z')
    }
  }, 30000)
})
