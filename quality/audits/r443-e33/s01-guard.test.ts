import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest'
import { utiltsReadingSql } from '../../../__tests__/helpers/utiltsReadingSql'

// Executes the actual persistence, decimal, contract and stored-return owners.
// Finite external authority ports below do not prove native RLS, provider,
// concurrent sessions, reception provenance or legal eSett certification.
const schema = readFileSync('supabase/schema.sql', 'utf8')
let environment: 'test' | 'production' = 'test'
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
function wire(id = 'L359-A', latest = '202607010100') {
  return ["UNA:+.? '",'UNH+M+UTILTS:D:02B:UN:E5SE5A', 'BGM+S01:SVK:260+DOC+9+AB', 'DTM+735:?+0100:406',
    'MKS+23+E03::260','NAD+MS+SYNTHETIC:SVK:260','NAD+MR+BRP:SVK:260','NAD+DDK', `IDE+24+${id}`,
    'LOC+239+TES:SVK:260','LIN+++8716867000030:::9',
    'PIA+1+Z04:PC:SVK:260+U46:PT:SVK:260+Z02:OT:SVK:260+Z58:LOD:SVK:260+Z05:BAP:SVK:260',
    'DTM+324:202606010000202607010000:719',`DTM+368:${latest}:203`,'DTM+354:1:802',
    'STS+7++E43::260','MEA+AAZ++KWH','CCI+++E02::260','CAV+E01::260','SEQ++1','QTY+136:1','UNT+22+M',
  ].map((s, i) => i === 0 ? s : s + "'").join('\n')
}
function item(id = 'L359-A', latest = '2026-07-01T00:00:00.000Z') {
  const attribution = { capability:'skip', reason:'aggregate',customerId:null as string | null,siteId:null,customerSiteId:null,meteringPointId:null,gridOwnerId:null,sourceRequestId:null }
  return { transactionId:id,disposition:'accepted',responseType:'positive_aperak',issueCodes:[],seriesKind:'aggregate',
    meteringPointId:null,externalMeteringPointId:null as string | null,gridAreaId:'TES',productId:'8716867000030',
    periodStart:'2026-05-31T23:00:00.000Z',periodEnd:'2026-06-30T23:00:00.000Z',registrationDate:null,
    latestUpdateDate:latest,resolution:'1',unit:'KWH',reasonForTransaction:'E43',quantities:[{qualifier:'136',value:'1',raw:'QTY+136:1',observationId:'1'}],
    consumptionContract:{ version:2,projectionVersion:'utilts-consumption-v2',attributionVersion:'tenant-match-v1',companyId:company,
      environment,messageCode:'S01',transactionId:id,seriesKind:'aggregate',profileKey:null,profileVersion:null,rulePackHash:null,guideRevision:'25-A-5',
      interpretation:{localPeriodStart:'2026-06-01T00:00:00',localPeriodEnd:'2026-07-01T00:00:00',localRegistration:null,
        resolutionValue:'1',resolutionFormat:'802',timezoneRaw:'+0100',timezoneFormat:'406',offsetMinutes:60,timestampPolicy:'no-consumption-v1'},
      observations:[],metering:attribution,billing:{...attribution,requestScope:null,periodStart:null,periodEnd:null,month:null,year:null,status:'received',sourceSystem:'ediel_utilts',currency:'SEK'},billingContributionOrdinals:[],sourceType:'ediel_utilts' },
  }
}
async function seed(raw = wire(), sid = source, code = 'S01') {
  await db.query(`insert into public.ediel_messages(id,company_id,environment,test_flag,direction,message_family,message_code,raw_payload) values($1,$2,$5,$6,'inbound','UTILTS',$4,$3)`, [sid,company,raw,code,environment,environment==='test'?1:0])
  const basis = {version:'25-A-5:r5',snapshot:{version:'25-A-5:r5',rulePack:{market:'electricity',family:'UTILTS',guide_version:'25-A-5',guide_revision:'5'},guideSources:[{source_type:'technical_guide',revision:'25-A-5',source_hash:guideHash,source_locator:'https://www.ediel.se/Portal/Document/3364'}]}}
  await db.query(`insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence) values($1,$2,$5,'inbound',encode(sha256(convert_to($3,'UTF8')),'hex'),$4)`,[sid,company,raw,JSON.stringify(basis),environment])
}
async function effects() {
  return (await db.query<{state: Record<string, number>}>(`select jsonb_build_object('receipts',(select count(*) from gridex_utilts_binding.receipts),'acks',(select count(*) from public.ediel_ack_transaction_results),'series',(select count(*) from public.meter_reading_series),'values',(select count(*) from public.meter_reading_values),'contracts',(select count(*) from gridex_utilts_binding.contracts)) state`)).rows[0].state
}
async function denied(operation: () => Promise<unknown>, message: string) {
  const before = await effects()
  await db.exec('savepoint negative_case')
  try { await expect(operation()).rejects.toMatchObject({code:'P0U01',message}) }
  finally { await db.exec('rollback to savepoint negative_case; release savepoint negative_case') }
  expect(await effects()).toEqual(before)
}
async function publicPersist(raw = wire(), transactions: unknown[] = [item()], sid = source, code = 'S01') {
  await db.exec('set local role service_role')
  const answer = (await db.query<{result: Record<string, unknown>[]}>(`select public.gridex_persist_utilts_consumption_v1($1,$6,$2,$3,$4,$5::jsonb,null) result`,[company,sid,code,raw,JSON.stringify(transactions),environment])).rows[0].result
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
  await db.exec('set check_function_bodies=off')
  await db.exec(utiltsReadingSql(schema))
  for (const routine of routines) await db.exec(definition('gridex_utilts_binding.' + routine))
  await db.exec('reset check_function_bodies')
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
    create function gridex_utilts_binding.require_execution_actor_v1(uuid,uuid) returns void language plpgsql as $$begin
      if current_setting('fixture.actor',true)='deny' then raise exception 'fixture_actor_denied' using errcode='42501';end if;end$$;
    create function gridex_utilts_binding.area_series_state_v1(public.ediel_messages,jsonb,text) returns text language sql as $$select 'ready'$$;
    create function gridex_utilts_binding.require_response_execution_actor_v1(p_company_id uuid,p_actor_user_id uuid,p_original_id uuid) returns void language sql as $$select gridex_utilts_binding.require_execution_actor_v1(p_company_id,p_actor_user_id)$$;
    create function gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb) returns void language sql as $$select$$;
    create function gridex_received_sources.require_utilts_transaction_v1(uuid,uuid,text,text,text,jsonb) returns void language sql as $$select$$;
    create function gridex_ediel_inbound_context.require_v1(uuid,uuid) returns jsonb language sql as $$select jsonb_build_object('actorRole',coalesce(nullif(current_setting('fixture.role',true),''),'balance_responsible'))$$;
    create function gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid) returns void language sql as $$select$$;`)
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
describe('actual SQL S01 and E31 storage', () => {
  beforeAll(boot, 30_000)
  afterAll(async () => { await db?.close() })
  afterEach(async () => { await db.exec('rollback') })

  it.each([
    ['production',false,false],
    ['production',true,true],
    ['test',true,false],
  ] as const)('S01 DDK environment=%s guard=%s blocked=%s', async (env,guard,blocked) => {
    environment = env
    await db.exec('begin')
    if (guard) await db.exec(readFileSync('quality/audits/r443-e33/guard.sql','utf8'))
    const raw = wire().replace('UNH+M', "UNB+UNOC:3+1+2+261219:1430+X++23-DDK-S01-S'UNH+M") + "UNZ+1+X'"
    await seed(raw)
    if (blocked) {
      await denied(() => publicPersist(raw), 'utilts_settlement_recipient_review')
      expect(await effects()).toEqual({receipts:0,acks:0,series:0,values:0,contracts:0})
    } else {
      expect((await publicPersist(raw))[0]).toMatchObject({persistenceStatus:'persisted',versionState:'current'})
      expect((await publicPersist(raw))[0]).toMatchObject({idempotentReplay:true})
      expect(await effects()).toEqual({receipts:1,acks:1,series:1,values:1,contracts:1})
    }
  })

  function e31(role = 'DDQ', period = 'S') {
    // Synthetic L918 monthly series for one grid area, addressed to one supplier.
    return wire()
      .replace('UNH+M', `UNB+UNOC:3+1+2+261219:1430+X++23-${role}-E31-${period}'UNH+M`)
      .replace('BGM+S01', 'BGM+E31')
      .replace('MKS+23+E03', 'MKS+23+E02')
      .replace('NAD+DDK', 'NAD+' + role)
      .replace("LIN+++", "NAD+DDQ+BRP:SVK:260'\nLIN+++")
      .replace('U46:PT', 'Z86:PT').replace('Z02:OT', 'Z05:OT').replace('Z05:BAP', 'Z04:BAP') + "UNZ+1+X'"
  }
  function e31Item() {
    const transaction = item()
    transaction.consumptionContract.messageCode = 'E31'
    return transaction
  }

  for (const env of ['test', 'production'] as const) {
    it.each([['DDK','S'], ['DDQ','T']])(`E31 ${env} holds %s/%s without partial writes`, async (role, period) => {
      environment = env
      await db.exec('begin')
      if (role === 'DDQ') await db.exec("set local fixture.role = 'electricity_supplier'")
      const raw = e31(role, period)
      await seed(raw, source, 'E31')
      const persist = () => publicPersist(raw, [e31Item()], source, 'E31')
      await db.exec('savepoint baseline')
      // The storage owner itself accepts an area series only for the electricity supplier.
      if (role === 'DDK') await denied(persist, 'utilts_consumption_identity_unsupported')
      else expect((await persist())[0]).toMatchObject({ persistenceStatus: 'persisted' })
      await db.exec('rollback to baseline')
      await db.exec(readFileSync('quality/audits/r443-e33/guard.sql', 'utf8'))
      await denied(persist, role === 'DDK' ? 'utilts_consumption_identity_unsupported' : 'utilts_settlement_recipient_review')
      expect(await effects()).toEqual({ receipts: 0, acks: 0, series: 0, values: 0, contracts: 0 })
    })

    it(`E31 ${env} reuses a series only with intact storage evidence`, async () => {
      environment = env
      await db.exec('begin')
      await db.exec(readFileSync('quality/audits/r443-e33/guard.sql', 'utf8'))
      await db.exec(table('gridex_ediel_inbound_context.receipts'))
      await db.exec(`create schema gridex_ediel_ack_replay;
        create function gridex_ediel_ack_replay.lock_current_graph_v2() returns void language sql as $$select$$;
        create function gridex_e66_intake.request_upgrade_state_v1(uuid) returns text language plpgsql
          as $$begin raise exception 'unexpected E66';end$$;
        create function gridex_e66_intake.has_mixed_positive_create_context_v1(uuid,text,uuid,text,text,uuid)
          returns boolean language plpgsql as $$begin raise exception 'unexpected E66';end$$;`)
      // 25.12: a point delivery that is not finished also counts. The real read runs on real, empty tables here.
      await db.exec('create schema gridex_e66_metering_stage; set local check_function_bodies = off')
      for (const name of ['gridex_e66_intake.point_deliveries', 'gridex_e66_intake.mixed_accepted_transactions', 'gridex_e66_intake.point_replaced_hours', 'gridex_e66_intake.received_deliveries',
        'gridex_e66_metering_stage.mixed_normalization_receipts', 'gridex_utilts_binding.metering_application_receipts', 'public.metering_values']) await db.exec(table(name))
      for (const name of ['gridex_utilts_binding.application_value_hash_v1', 'gridex_e66_metering_stage.current_mixed_application_v1',
        'gridex_e66_intake.point_request_v1', 'gridex_e66_intake.point_delivery_stored_v1', 'gridex_e66_intake.received_before_use_v1']) await db.exec(definition(name))
      await db.exec(definition('gridex_utilts_binding.require_positive_storage_authority_v1'))
      await db.exec("set local fixture.role = 'electricity_supplier'")
      const raw = e31()
      const replay = '20000000-0000-4000-8000-000000000002'
      const persist = (sid: string) => publicPersist(raw, [e31Item()], sid, 'E31')
      const authority = async (sid: string) => (await db.query(
        "select gridex_utilts_binding.require_positive_storage_authority_v1($1,$2,$3,'L359-A') v",
        [company, environment, sid],
      )).rows[0]
      for (const sid of [source, replay]) {
        await seed(raw, sid, 'E31')
        expect((await persist(sid))[0]).toMatchObject({ persistenceStatus: 'persisted' })
        expect((await persist(sid))[0]).toMatchObject({ idempotentReplay: true })
        expect(await authority(sid)).toMatchObject({ v: { sourceMessageId: sid, companyId: company, environment } })
      }
      const stored = await db.query("select gridex_utilts_binding.stored_contract_v1($1,$2,'L359-A') v", [company, source])
      expect(stored.rows[0]).toEqual({ v: e31Item().consumptionContract })
      expect(await effects()).toEqual({ receipts: 2, acks: 2, series: 1, values: 1, contracts: 1 })

      // Inject one fault as fixture owner, then prove the ordinary authority recovers.
      const faults = [
        "update gridex_utilts_binding.contracts set contract_hash=repeat('0',64)",
        'update gridex_utilts_binding.contracts set company_id=gen_random_uuid()',
        'update gridex_utilts_binding.contracts set source_message_id=gen_random_uuid()',
        "update gridex_utilts_binding.contracts set transaction_id='Y'",
        "update gridex_utilts_binding.contracts set environment=case environment when 'test' then 'production' else 'test' end",
        'delete from gridex_utilts_binding.contracts',
        `delete from gridex_utilts_binding.receipts where source_message_id='${source}'`,
        `update gridex_utilts_binding.receipts set company_id=gen_random_uuid() where source_message_id='${source}'`,
        `update gridex_utilts_binding.receipts set raw_hash=repeat('0',64) where source_message_id='${replay}'`,
        `update public.ediel_ack_transaction_results set persisted_series_id=gen_random_uuid() where source_message_id='${replay}'`,
      ]
      for (const sql of faults) {
        await db.exec('savepoint fault')
        await db.exec(sql)
        await denied(() => authority(replay), 'utilts_positive_ack_storage_unavailable')
        await db.exec('rollback to fault; release fault')
        expect(await authority(replay)).toMatchObject({ v: { sourceMessageId: replay } })
      }
    })
  }
})
