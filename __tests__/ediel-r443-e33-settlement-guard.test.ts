// r443: rad 196 E33, E16 — databasparitet för intern mottagarspärr
// Exercises the actual UTILTS persistence owners from supabase/schema.sql plus the
// forward migration 20261221100000_ediel_e33_settlement_recipient_guard.sql.
// Finite external authority ports (actor, ESCO, inbound context) are stubbed below;
// they do not prove native RLS, provider transport or legal eSett certification.
import { installResponseActor, responseActor } from './helpers/r443ResponseActor'
import { utiltsReadingSql } from './helpers/utiltsReadingSql'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest'
import { e31Area } from './helpers/omradesserieMeddelande'
import { topLevelStatements } from './helpers/forwardMigration'
import { settlementRecipientReview } from '@/lib/ediel/utilts/settlementRecipientReview'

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
  'area_owner_ids_v1','area_series_state_v1','area_product_v1','settlement_area_identity_v1','settlement_area_item_matches_v1',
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
    'public.tenant_bilateral_agreements',
    'public.grid_owners','public.platform_grid_owners','public.platform_grid_areas','gridex_utilts_binding.area_series_approvals',
    'gridex_utilts_binding.receipts','gridex_utilts_binding.contracts','gridex_ediel_source_rules.receipts',
    'gridex_e66_intake.work','gridex_e66_intake.sg11_compatibility_holds',
  ]) await db.exec(table(name))
  await db.exec(`alter table public.ediel_messages add primary key(id);
    alter table public.ediel_ack_transaction_results add unique(company_id,environment,source_message_id,source_transaction_id);
    alter table public.meter_reading_series add primary key(id);alter table public.meter_reading_series add unique(company_id,dedupe_key);
    alter table gridex_utilts_binding.receipts add primary key(source_message_id);
    alter table gridex_utilts_binding.contracts add primary key(series_id);`)
  await db.query(`insert into public.grid_owners(company_id,environment,owner_code,name,ediel_id)
    values ($1,'test','TES','Synthetic','SYNTHETIC'),($1,'production','TES','Synthetic','SYNTHETIC')`, [company])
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
    create function gridex_ediel_inbound_context.require_v1(uuid,uuid) returns jsonb language sql as $$select jsonb_build_object('actorRole',coalesce(nullif(current_setting('fixture.role',true),''),'balance_responsible'))$$;
    create function gridex_received_reading_expectations.consider_utilts_source_v1(uuid,text,uuid) returns void language sql as $$select$$;`)
  await installResponseActor(db, company)
  // Replace the helper's empty lock target with the actual registry schema.
  await db.exec('drop table public.platform_actor_identifiers; ' + table('public.platform_actor_identifiers'))
  await db.exec(definition('gridex_utilts_binding.s05_product_agreed_v1'))
  // The current public wrapper delegates to the actual owner retained by the E66 cutover.
  await db.exec(definition('gridex_e66_intake.persist_owned_utilts_v1'))
  await db.exec(`revoke all on function gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)
    from public,anon,authenticated,service_role`)
  await db.exec(definition('public.gridex_persist_utilts_consumption_v1'))

  for (const name of ['persist_consumption_before_precision_v1','stored_contract_v1']) {
    const signature = name === 'stored_contract_v1' ? '(uuid,uuid,text)' : '(uuid,text,uuid,text,text,jsonb)'
    await db.exec(`revoke all on function gridex_utilts_binding.${name}${signature} from public`)
  }
  // Production privileges (read from gridex-ops-dev 2026-12-21): service_role may write
  // series and values directly and insert transaction results, but not update them.
  await db.exec(`grant select on public.ediel_messages to service_role;
    grant select,insert,update,delete on public.meter_reading_series, public.meter_reading_values to service_role;
    grant select,insert,delete on public.ediel_ack_transaction_results to service_role;`)
  await db.exec(readFileSync(MIGRATION, 'utf8'))
  // The owner decided (R44.5.6, SV.06): E31-T to a supplier alone is received like other E31.
  const later = topLevelStatements(readFileSync(SUPPLIER, 'utf8')).filter(sql => sql.startsWith('CREATE FUNCTION pg_temp.r4456_patch') || sql.includes('settlement_recipient_review_v1'))
  expect(later).toHaveLength(2)
  await db.exec(later.join('\n'))
}

const MIGRATION = 'supabase/migrations/20261221100000_ediel_e33_settlement_recipient_guard.sql'
const SUPPLIER = 'supabase/migrations/20270120222000_ediel_settlement_area_series.sql'
const ALLOWED = {
  E31: ['23-DDQ-E31-S','23-DDQ-E31-T','23-DDK-E31-S','23-DDK-E31-T','23-DEA-E31-T','23-DDX-E31-S','23-DDX-E31-T'],
  S01: ['23-DDK-S01-S','23-DEA-S01-T'],
} as const

/** Synthetic interchange. Header NADs precede IDE; sg5 adds a transaction NAD after IDE. */
function interchange(code: string, app: string, headerNads: string[], sg5: string[] = [], before?: { code: string; nads: string[] }) {
  const message = (c: string, nads: string[], tx: string[]) => [
    'UNH+M+UTILTS:D:02B:UN:E5SE5A', `BGM+${c}+DOC+9+AB`, 'DTM+735:?+0100:406', 'MKS+23+E03::260',
    'NAD+MS+SYNTHETIC:SVK:260', ...nads.map(n => `NAD+${n}`), 'IDE+24+L359-A', ...tx.map(n => `NAD+${n}+X:SVK:260`), 'UNT+9+M',
  ]
  return ["UNA:+.? '", ...[`UNB+UNOC:3+1+2+261219:1430+X++${app}`,
    ...(before ? message(before.code, before.nads, []) : []), ...message(code, headerNads, sg5), 'UNZ+1+X'].map(s => s + "'")].join('\n')
}

async function sqlReview(raw: string, code: string) {
  return (await db.query<{ v: string | null }>('select gridex_utilts_binding.settlement_recipient_review_v1($1,$2) v', [raw, code])).rows[0].v ?? undefined
}

function settlementWire(role: string, code: 'E31' | 'S01', period: 'S' | 'T') {
  // A point E31 stops at the identity check before it reaches the recipient guard.
  // Use a listed area series, keeping the header recipient independent of the SG5 parties.
  const appRole = code === 'E31' ? 'DDQ' : role
  const raw = wire().replace('UNH+M', `UNB+UNOC:3+1+2+261219:1430+X++23-${appRole}-${code}-${period}'UNH+M`)
    .replace('NAD+DDK', 'NAD+' + role)
  if (code === 'S01') return raw + "UNZ+1+X'"
  const segments = e31Area('L359-A', { balance: 'EXTERNALBRP', supplier: 'BRP', quantity: '1', latest: '202607010100' })
  const head = raw.slice(0, raw.indexOf('IDE+')).replace('BGM+S01','BGM+E31').replace('MKS+23+E03','MKS+23+E02')
  const body = segments.join("'").replace('202610010000202611010000','202606010000202607010000')
  return head + body + `'UNT+${segments.length + 8}+M'UNZ+1+X'`
}
function codedItem(code: 'E31' | 'S01', id = 'L359-A') {
  const transaction = item(id)
  transaction.consumptionContract.messageCode = code
  return transaction
}

describe('E33/E16 settlement recipient review: SQL parity with the application rule', () => {
  beforeAll(boot, 60_000)
  afterAll(async () => { await db?.close() })

  it('matches settlementRecipientReview for every allowed and foreign application reference, header and SG5 role', async () => {
    let compared = 0
    for (const code of ['E31', 'S01'] as const) {
      const apps = [...ALLOWED[code], '23-DDK-E66-S', `23-DDQ-${code}-X`, '']
      for (const app of apps) for (const nads of [[], ['DDK'], ['DDQ'], ['MR+BRP:SVK:260'], ['DDQ', 'DDK'], ['DDQ', 'DDQ'], ['MR+BRP:SVK:260', 'DDQ']])
        for (const sg5 of [[], ['DDK']]) {
          const raw = interchange(code, app, nads, sg5)
          expect({ raw, sql: await sqlReview(raw, code) }).toEqual({ raw, sql: settlementRecipientReview(raw, code) })
          compared++
        }
      // A preceding message of another code addressing DDK never decides this code.
      const mixed = interchange(code, `23-DDQ-${code}-S`, [], [], { code: 'E66', nads: ['DDK'] })
      expect(await sqlReview(mixed, code)).toBe(settlementRecipientReview(mixed, code))
    }
    expect(compared).toBe((7 + 3 + 2 + 3) * 7 * 2)
  })

  it('pins the business outcomes: own DDK is E33, E31-T to DDK or an unclear role is E16, E31-T to DDQ alone passes, external SG5 DDK is not a recipient', async () => {
    expect(await sqlReview(interchange('S01', '23-DDK-S01-S', []), 'S01')).toBe('E33')
    expect(await sqlReview(interchange('E31', '23-DDK-E31-S', []), 'E31')).toBe('E33')
    expect(await sqlReview(interchange('E31', '23-DDQ-E31-T', []), 'E31')).toBe('E16')
    expect(await sqlReview(interchange('E31', '23-DDQ-E31-T', ['DDQ']), 'E31')).toBeUndefined()
    expect(await sqlReview(interchange('E31', '23-DDK-E31-T', ['DDK']), 'E31')).toBe('E16')
    expect(await sqlReview(interchange('E31', '23-DDQ-E31-T', ['DDQ', 'DDK']), 'E31')).toBe('E16')
    expect(await sqlReview(interchange('E31', '23-DDQ-E31-S', [], ['DDK']), 'E31')).toBeUndefined()
    expect(await sqlReview(interchange('E31', '23-DDQ-E31-S', ['DDK']), 'E31')).toBe('E33')
    expect(await sqlReview(interchange('E31', '23-DDK-E66-S', ['DDK']), 'E31')).toBeUndefined()
  })
})

describe('E33/E16 guard through the ordinary RPC with service_role', () => {
  beforeAll(boot, 60_000)
  afterAll(async () => { await db?.close() })
  afterEach(async () => { await db.exec('rollback') })

  it('refuses the test operator without metering.write before storing any values', async () => {
    environment = 'test'
    await db.exec('begin')
    const raw = settlementWire('DDK', 'S01', 'S')
    await seed(raw)
    await db.query(`insert into public.user_permission_overrides(company_id,user_id,permission_key,effect)
      values ($1,$2,'metering.write','deny')`, [company,responseActor])
    await db.exec('savepoint denied_operator')
    await expect(publicPersist(raw)).rejects.toMatchObject({code:'42501',message:'utilts_execution_actor_forbidden'})
    await db.exec('rollback to savepoint denied_operator')
    expect(await effects()).toEqual({ receipts: 0, acks: 0, series: 0, values: 0, contracts: 0 })
  })

  it('S01 production to own DDK writes nothing and stays held on replay', async () => {
    environment = 'production'
    await db.exec('begin')
    const raw = settlementWire('DDK', 'S01', 'S')
    await seed(raw)
    for (let attempt = 0; attempt < 2; attempt++) {
      await denied(() => publicPersist(raw), 'utilts_settlement_recipient_review')
    }
    expect(await effects()).toEqual({ receipts: 0, acks: 0, series: 0, values: 0, contracts: 0 })
  })

  it('S01 in the test centre is not reviewed and replays idempotently', async () => {
    environment = 'test'
    await db.exec('begin')
    const raw = settlementWire('DDK', 'S01', 'S')
    await seed(raw)
    expect((await publicPersist(raw))[0]).toMatchObject({ persistenceStatus: 'persisted', versionState: 'current' })
    expect((await publicPersist(raw))[0]).toMatchObject({ idempotentReplay: true })
    expect(await effects()).toEqual({ receipts: 1, acks: 1, series: 1, values: 1, contracts: 1 })
  })

  for (const env of ['test', 'production'] as const) {
    it.each([['DDK', 'S'], ['DDK', 'T']] as const)(`E31 ${env} %s/%s is held without partial writes`, async (role, period) => {
      environment = env
      await db.exec('begin')
      const raw = settlementWire(role, 'E31', period)
      await seed(raw, source, 'E31')
      await denied(() => publicPersist(raw, [codedItem('E31')], source, 'E31'), 'utilts_settlement_recipient_review')
      expect(await effects()).toEqual({ receipts: 0, acks: 0, series: 0, values: 0, contracts: 0 })
    })

    it.each(['S', 'T'] as const)(`E31 ${env} DDK/%s also refuses the old point fixture before storage`, async period => {
      environment = env
      await db.exec('begin')
      const raw = settlementWire('DDK', 'E31', period).replace('23-DDQ-E31-', '23-DDK-E31-')
        .replace('LOC+239+TES:SVK:260', 'LOC+172+735999260731000007::9')
      await seed(raw, source, 'E31')
      expect(await sqlReview(raw, 'E31')).toBe(period === 'S' ? 'E33' : 'E16')
      await denied(() => publicPersist(raw, [codedItem('E31')], source, 'E31'), 'utilts_consumption_identity_unsupported')
      expect(await effects()).toEqual({ receipts: 0, acks: 0, series: 0, values: 0, contracts: 0 })
    })

    // The owner decided (R44.5.6, SV.06): E31-T to a supplier alone is received like other E31.
    it.each(['S', 'T'] as const)(`E31 ${env} DDQ/%s keeps an external BRP in SG5 and persists once`, async period => {
      environment = env
      await db.exec('begin')
      await db.exec("set local fixture.role = 'electricity_supplier'")
      const raw = settlementWire('DDQ', 'E31', period)
      expect(settlementRecipientReview(raw, 'E31')).toBeUndefined()
      await seed(raw, source, 'E31')
      expect((await publicPersist(raw, [codedItem('E31')], source, 'E31'))[0]).toMatchObject({ persistenceStatus: 'persisted' })
      expect((await publicPersist(raw, [codedItem('E31')], source, 'E31'))[0]).toMatchObject({ idempotentReplay: true })
      expect(await effects()).toEqual({ receipts: 1, acks: 1, series: 1, values: 1, contracts: 1 })
    })
  }
})

describe('E33/E16 guard against direct service_role writes', () => {
  beforeAll(boot, 60_000)
  afterAll(async () => { await db?.close() })
  afterEach(async () => { await db.exec('rollback') })

  const held = '20000000-0000-4000-8000-0000000000dd'
  async function legitimateAndHeld() {
    environment = 'production'
    await db.exec('begin')
    await db.exec("set local fixture.role = 'electricity_supplier'")
    const ok = settlementWire('DDQ', 'E31', 'S')
    await seed(ok, source, 'E31')
    expect((await publicPersist(ok, [codedItem('E31')], source, 'E31'))[0]).toMatchObject({ persistenceStatus: 'persisted' })
    await seed(settlementWire('DDK', 'S01', 'S'), held, 'S01')
  }
  async function asService(sql: string, params: unknown[] = []) {
    // On failure the caller's savepoint rollback also reverts SET LOCAL ROLE.
    await db.exec('set local role service_role')
    const result = await db.query(sql, params)
    await db.exec('reset role')
    return result
  }
  const cloneSeries = (patch: string) => `insert into public.meter_reading_series select (jsonb_populate_record(null::public.meter_reading_series,
    to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'dedupe_key', 'direct-' || gen_random_uuid()) || ${patch})).* from public.meter_reading_series s limit 1`
  const cloneAck = (patch: string) => `insert into public.ediel_ack_transaction_results select (jsonb_populate_record(null::public.ediel_ack_transaction_results,
    to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'source_transaction_id', 'L359-B') || ${patch})).* from public.ediel_ack_transaction_results a limit 1`

  it('rejects a series bound to a held S01 original', async () => {
    await legitimateAndHeld()
    await denied(() => asService(cloneSeries(`jsonb_build_object('source_ediel_message_id', $1::uuid, 'message_code', 'S01')`), [held]), 'utilts_settlement_recipient_review')
  })

  it('rejects a positive transaction result for a held S01 original', async () => {
    await legitimateAndHeld()
    await denied(() => asService(cloneAck(`jsonb_build_object('source_message_id', $1::uuid, 'persisted_series_id', null)`), [held]), 'utilts_settlement_recipient_review')
  })

  it('accepts a non-positive internal-review result for the held original', async () => {
    await legitimateAndHeld()
    await asService(cloneAck(`jsonb_build_object('source_message_id', $1::uuid, 'persisted_series_id', null,
      'disposition', 'internal_review', 'planned_response_type', 'none', 'final_response_type', null)`), [held])
    expect((await effects()).acks).toBe(2)
  })

  it.each([
    ['laundered message code', `jsonb_build_object('source_ediel_message_id', $1::uuid, 'message_code', 'E66')`, [held]],
    ['settlement series without original', `jsonb_build_object('source_ediel_message_id', null, 'message_code', 'S01')`, []],
    ['E31 code on the held S01 original', `jsonb_build_object('source_ediel_message_id', $1::uuid, 'message_code', 'E31')`, [held]],
  ] as const)('rejects %s as a binding conflict', async (_name, patch, params) => {
    await legitimateAndHeld()
    await denied(() => asService(cloneSeries(patch), [...params]), 'utilts_source_binding_conflict')
  })

  it('rejects a positive result whose environment differs from its original', async () => {
    await legitimateAndHeld()
    await denied(() => asService(cloneAck(`jsonb_build_object('source_message_id', $1::uuid, 'environment', 'test')`), [source]), 'utilts_source_binding_conflict')
  })

  it('leaves the legitimate series updatable and does not read other families', async () => {
    await legitimateAndHeld()
    await asService('update public.meter_reading_series set is_current = is_current')
    const nonSettlement = '20000000-0000-4000-8000-0000000000e6'
    await db.query(`insert into public.ediel_messages(id,company_id,environment,test_flag,direction,message_family,message_code,raw_payload)
      values($1,$2,'production',0,'inbound','UTILTS','E66',null)`, [nonSettlement, company])
    await asService(cloneSeries(`jsonb_build_object('source_ediel_message_id', $1::uuid, 'message_code', 'E66')`), [nonSettlement])
    expect((await effects()).series).toBe(2)
  })
})
