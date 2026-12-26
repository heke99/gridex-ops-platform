// r443: R18, PROV.A29
// R44.3 rad 251 (R18, r443/nya_prov.jsonl:18). Två normaltidskvartar tas emot genom den
// ordinarie E66-persistensen. Rapporttiden tillförs separat genom serveråtgärden, sparas i
// metering_value_report_times med bolagets källmeddelande och transaktionsreferens och läses
// åter per kvart med measurementQuarter. Registrering och mottagning hålls skilda. Omspelning,
// annat bolag och årsskiftet provas. Migreringarna 20261222200300 och 200600 körs i PGlite.
import { installResponseActor, responseActor } from './helpers/r443ResponseActor'
import { utiltsReadingSql } from './helpers/utiltsReadingSql'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
vi.mock('@/lib/ediel/matching', () => ({matchMeteringPointIdByIdentifier:async()=>null,matchSiteAndCustomerForMeteringPoint:async()=>null}))
type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
// Liten PostgREST-ersättare över samma PGlite-anslutning och transaktion.
function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let mode: 'select' | 'insert' = 'select', patch: Row = {}, columns = '*', single = false, limit: number | null = null
  const run = async () => {
    const pg = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'is') return `${col} IS NULL`
      params.push(op === 'in' ? (value as unknown[]).map(String) : String(value)); return op === 'in' ? `${col}::text = ANY($${params.length}::text[])` : `${col}::text = $${params.length}::text`
    }).join(' AND ')
    try {
      if (mode === 'insert') {
        const keys = Object.keys(patch)
        await pg.query(`INSERT INTO public.${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, keys.map(k => patch[k]))
        return { data: null, error: null }
      }
      const rows = (await pg.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
      const json = JSON.parse(JSON.stringify(rows)) as Row[]
      return { data: single ? json[0] ?? null : json, error: null }
    } catch (error) { return { data: null, error: { message: error instanceof Error ? error.message : String(error) } } }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    insert: (value: Row) => { mode = 'insert'; patch = value; return q },
    eq: (col: string, value: unknown) => { filters.push([col, 'eq', value]); return q },
    in: (col: string, value: unknown) => { filters.push([col, 'in', value]); return q },
    is: (col: string) => { filters.push([col, 'is', null]); return q },
    order: () => q,
    limit: (n: number) => { limit = n; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))
const guard = vi.hoisted(() => ({ value: { userId: '', companyId: '' }, permissions: ['metering.write'] }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (required: string[]) => {
  if (!required.every(p => guard.permissions.includes(p))) throw new Error('Forbidden')
  return guard.value
}, isPlatformAdminContext: () => false }))
// Sidans egna behörighets- och bolagsval: metering.read och det valda bolaget i vakten.
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async (permission: string) => {
  if (!guard.permissions.includes(permission)) throw new Error('Forbidden')
  return { userId: guard.value.userId, email: 'x@example.invalid', roles: [], permissions: guard.permissions, companyId: guard.value.companyId }
} }))
// Övriga paneler på sidan har egna sviter; här tomma.
vi.mock('server-only', () => ({}))
vi.mock('@/lib/cis/db', () => ({ listAllGridOwnerDataRequests: async () => [], listAllMeteringValues: async () => [] }))
vi.mock('@/lib/admin/meteringBusinessData', () => ({ loadMeteringBusinessData: async () => ({}), filterMeteringBusinessRows: (rows: unknown[]) => rows,
  readMeteringCustomerCardIds: async () => new Set(), METERING_REQUEST_ROW_LIMIT: 50 }))
vi.mock('@/components/admin/customers/MeteringBusinessView', () => ({ default: () => null }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, g: { companyId: string }) => {
  if (companyId !== g.companyId) throw new Error('Du saknar behörighet för valt bolag.')
  return companyId
} }))
import { recordMeteringReportTimeAction } from '@/app/admin/metering/report-time-actions'
import { readReceivedQuarterReports } from '@/lib/admin/meteringReportTimes'
import AdminMeteringPage from '@/app/admin/metering/page'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { vi, beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest'

// Executes the actual persistence, decimal, contract and stored-return owners.
// Finite external authority ports below do not prove native RLS, provider,
// concurrent sessions, reception provenance or legal eSett certification.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const environment = 'test'
const company = '10000000-0000-4000-8000-000000000001'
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
async function seed(raw: string, sid: string, receivedAt: string, code = 'E66') {
  await db.query(`insert into public.ediel_messages(id,company_id,environment,test_flag,message_received_at,direction,message_family,message_code,raw_payload,parsed_unb_sender_ediel_id) values($1,$2,$5,$6,$7,'inbound','UTILTS',$4,$3,'91100')`, [sid,company,raw,code,environment,1,receivedAt])
  const basis = {version:'25-A-5:r5',snapshot:{version:'25-A-5:r5',rulePack:{market:'electricity',family:'UTILTS',guide_version:'25-A-5',guide_revision:'5'},guideSources:[{source_type:'technical_guide',revision:'25-A-5',source_hash:guideHash,source_locator:'https://www.ediel.se/Portal/Document/3364'}]}}
  await db.query(`insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence) values($1,$2,$5,'inbound',encode(sha256(convert_to($3,'UTF8')),'hex'),$4)`,[sid,company,raw,JSON.stringify(basis),environment])
}
async function effects() {
  return (await db.query<{state: Record<string, number>}>(`select jsonb_build_object('receipts',(select count(*) from gridex_utilts_binding.receipts),'acks',(select count(*) from public.ediel_ack_transaction_results),'series',(select count(*) from public.meter_reading_series),'values',(select count(*) from public.meter_reading_values),'contracts',(select count(*) from gridex_utilts_binding.contracts)) state`)).rows[0].state
}
async function publicPersist(raw: string, transactions: unknown[], sid: string, code = 'E66') {
  await db.exec('set local role service_role')
  const answer = (await db.query<{result: Record<string, unknown>[]}>(`select public.gridex_persist_utilts_consumption_v1($1,$6,$2,$3,$4,$5::jsonb,$7) result`,[company,sid,code,raw,JSON.stringify(transactions),environment,responseActor])).rows[0].result
  await db.exec('reset role')
  return answer
}
async function boot() {
  db = new PGlite()
  port.db = db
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

const other = '10000000-0000-4000-8000-000000000002', actor = '30000000-0000-4000-8000-000000000003', actorB = '30000000-0000-4000-8000-000000000004'
/** Tar emot ett E66 med två kvartar genom den ordinarie körningen och persistensen. */
async function receive(sid: string, date: string, swaps: [string, string][], receivedAt: string) {
  const original = energyHandoffMessage(date, company)
  let head = original.raw_payload!.split("SEQ++1'")[0]
  for (const [from, to] of swaps) { expect(head).toContain(from); head = head.replace(from, to) }
  const prefix = head + "SEQ++1'QTY+136:2'SEQ++2'QTY+136:3'"
  const raw = prefix + 'UNT+' + (prefix.split('UNH+')[1].split("'").length) + "+1'UNZ+1+260831181101'"
  await seed(raw, sid, receivedAt)
  const snapshot = (await db.query<{ execution_context_snapshot: typeof original.execution_context_snapshot }>(
    'select execution_context_snapshot from public.ediel_messages where id=$1 and company_id=$2', [sid, company])).rows[0]
  const message = { ...original, ...snapshot, id: sid, raw_payload: raw, message_received_at: receivedAt, created_at: receivedAt,
    customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: null }
  const policy = resolveCanonicalMessagePolicy(message)!
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  expect(runtime.validation.ok, JSON.stringify(runtime.validation.issues)).toBe(true)
  const transactions = buildUtiltsTransactionPersistencePayload({ messageCode: 'E66', transactions: runtime.facts.transactions,
    dispositions: runtime.transactionDispositions, matches: [], rawSegments: runtime.facts.rawSegments })
  const contracts = await prepareUtiltsConsumptionContracts({ message, runtime, policy, matches: [], dataRequest: null,
    fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null }, allowConsumption: true })
  const args = prepareUtiltsPersistenceRpcArguments({ companyId: company, environment, sourceMessageId: sid, messageCode: 'E66', rawPayload: raw,
    transactions, contracts, actorUserId: responseActor })
  expect((await publicPersist(raw, args.p_transactions, sid))[0]).toMatchObject({ persistenceStatus: 'persisted' })
  return { raw, transactions: args.p_transactions }
}
const transactionOf = async (sid: string) => (await db.query<{ reference: string; id: string }>(
  'select source_transaction_reference reference, id from public.meter_reading_series where company_id=$1 and source_ediel_message_id=$2', [company, sid])).rows
function report(companyId: string, fields: Record<string, string>) {
  const form = new FormData()
  form.set('company_id', companyId)
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return recordMeteringReportTimeAction(form)
}
const as = (companyId: string, userId: string) => { guard.value = { companyId, userId } }

describe('R18 rapporttid för mottagna kvartar med bolags- och transaktionskoppling', () => {
  beforeAll(async () => {
    await boot()
    await db.exec(`create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null, null_company_meaning text, classified_by text);
      create table public.metering_values (id uuid primary key, company_id uuid);
      create view public.meter_reading_values_readable_v1 as select * from public.meter_reading_values where current_setting('test.locked',true) is distinct from 'yes';
      create table public.audit_logs (id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text not null,
        entity_id text not null, action text not null, old_values jsonb, new_values jsonb, metadata jsonb);
      create function public.gridex_can_read_company(uuid) returns boolean language sql stable as $$ select $1::text = current_setting('test.company', true) $$;
      create function public.ediel_is_qualified_retention_transition_v1(public.ediel_messages,public.ediel_messages) returns boolean language sql as $$select false$$;`)
    await db.exec(definition('gridex_received_sources.seal_utilts_insert_v1'))
    await db.exec('CREATE TRIGGER gridex_seal_received_utilts_source BEFORE INSERT OR UPDATE ON public.ediel_messages FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.seal_utilts_insert_v1()')
    for (const file of ['20261222200300_metering_value_report_times', '20261222200600_metering_report_time_transaction_link'])
      await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
    await db.query("insert into public.companies(id,name) values ($1, 'Other test company')", [other])
  }, 60_000)
  afterAll(async () => { await db?.close() })
  afterEach(async () => { await db.exec('rollback') })

  it('vårkvartarna får rapporttiden separat; registrering och mottagning ändras inte; omspelning ger samma läsning', async () => {
    await db.exec('begin')
    const sid = '20000000-0000-4000-8000-000000000011'
    const { raw, transactions } = await receive(sid, '2027-03-28', [['260831:1811', '270328:0343'], ['202703281811', '202703280240'],
      ['?+0200:406', '?+0100:406'], ['202607010000202607010015', '202703280145202703280215'], ['202607010020', '202703280230']],
      '2027-03-28T03:47:00+02:00')
    const [transaction] = await transactionOf(sid)
    // Innan rapporttiden finns härleds ingen kvart ur registrering eller mottagning.
    expect((await readReceivedQuarterReports(company, sid)).map(row => row.quarter)).toEqual([null, null])
    as(company, actor)
    await report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:45:00+02:00',
      source: 'nätägarens rapportlogg', source_reference: 'RAPP-2027-03-28-1' })
    const read = await readReceivedQuarterReports(company, sid)
    expect(read.map(row => [row.quantity, row.quarter])).toEqual([
      ['2', { start: '2027-03-28T00:45:00.000Z', end: '2027-03-28T01:00:00.000Z', reportedAt: '2027-03-28T03:45:00+02:00' }],
      ['3', { start: '2027-03-28T01:00:00.000Z', end: '2027-03-28T01:15:00.000Z', reportedAt: '2027-03-28T03:45:00+02:00' }],
    ])
    expect(read[0].report).toEqual({ reported_at: '2027-03-28T03:45:00+02:00', source: 'nätägarens rapportlogg', source_reference: 'RAPP-2027-03-28-1' })
    const kept = (await db.query<{ registered: Date; received: Date }>(`select s.registration_date registered, m.message_received_at received
      from public.meter_reading_series s join public.ediel_messages m on m.id = s.source_ediel_message_id where s.id = $1`, [transaction.id])).rows[0]
    expect([kept.registered.toISOString(), kept.received.toISOString()]).toEqual(['2027-03-28T01:30:00.000Z', '2027-03-28T01:47:00.000Z'])
    const link = (await db.query(`select company_id, meter_reading_series_id, source_ediel_message_id, source_transaction_reference, recorded_by
      from public.metering_value_report_times`)).rows
    expect(link).toEqual([{ company_id: company, meter_reading_series_id: transaction.id, source_ediel_message_id: sid,
      source_transaction_reference: transaction.reference, recorded_by: actor }])
    expect((await db.query(`select entity_type, actor_user_id from public.audit_logs where company_id = $1`, [company])).rows)
      .toEqual([{ entity_type: 'metering_value_report_time', actor_user_id: actor }])
    // Omspelning av samma meddelande: två värden, en rapporttid, samma läsning.
    expect((await publicPersist(raw, transactions, sid))[0]).toMatchObject({ idempotentReplay: true })
    expect(await effects()).toMatchObject({ series: 1, values: 2 })
    expect(await readReceivedQuarterReports(company, sid)).toEqual(read)
    await db.exec("set local test.locked = 'yes'")
    expect(await readReceivedQuarterReports(company, sid)).toEqual([])
    await expect(report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:46:00+02:00',
      source: 'nätägarens rapportlogg', source_reference: 'RAPP-2' })).rejects.toThrow(/series_once/)
    // Mottagningstid och DTM+597 godtas inte som källa.
    await expect(report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:47:00+02:00',
      source: 'DTM+597 i E66', source_reference: 'X' })).rejects.toThrow('metering_report_time_substitute_source')
  }, 60_000)

  it('annat bolag kan varken registrera eller läsa transaktionens rapporttid; behörighet krävs', async () => {
    await db.exec('begin')
    const sid = '20000000-0000-4000-8000-000000000012'
    await receive(sid, '2027-03-28', [['260831:1811', '270328:0343'], ['202703281811', '202703280240'],
      ['?+0200:406', '?+0100:406'], ['202607010000202607010015', '202703280145202703280215'], ['202607010020', '202703280230']],
      '2027-03-28T03:47:00+02:00')
    const [transaction] = await transactionOf(sid)
    as(other, actorB)
    await expect(report(other, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:45:00+02:00',
      source: 'annat bolags logg', source_reference: 'B' })).rejects.toThrow('metering_report_time_transaction_not_found')
    await expect(report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:45:00+02:00',
      source: 'annat bolags logg', source_reference: 'B' })).rejects.toThrow('Du saknar behörighet för valt bolag.')
    expect(await readReceivedQuarterReports(other, sid)).toEqual([])
    // Databasen avvisar en koppling till annat bolag eller fel transaktion även förbi applikationen.
    await db.exec('savepoint s0')
    await expect(db.query(`insert into public.metering_value_report_times (company_id, meter_reading_series_id, source_ediel_message_id,
      source_transaction_reference, reported_at, source, source_reference) values ($1,$2,$3,$4,'2027-03-28T03:45:00+02:00','logg','X')`,
      [other, transaction.id, sid, transaction.reference])).rejects.toThrow('metering_report_time_transaction_not_in_company')
    await db.exec('rollback to savepoint s0; savepoint s1')
    await expect(db.query(`insert into public.metering_value_report_times (company_id, meter_reading_series_id, source_ediel_message_id,
      source_transaction_reference, reported_at, source, source_reference) values ($1,$2,$3,'ANNAN','2027-03-28T03:45:00+02:00','logg','X')`,
      [company, transaction.id, sid])).rejects.toThrow('metering_report_time_transaction_not_in_company')
    await db.exec('rollback to savepoint s1')
    as(company, actor)
    guard.permissions = ['metering.read']
    await expect(report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:45:00+02:00',
      source: 'logg', source_reference: 'X' })).rejects.toThrow('Forbidden')
    guard.permissions = ['metering.write']
  }, 60_000)

  it('kvartarna över årsskiftet läses i svensk normaltid med oförändrad rapporttid', async () => {
    await db.exec('begin')
    const sid = '20000000-0000-4000-8000-000000000013'
    await receive(sid, '2027-01-01', [['260831:1811', '270101:0043'], ['202701011811', '202701010040'],
      ['?+0200:406', '?+0100:406'], ['202607010000202607010015', '202612312345202701010015'], ['202607010020', '202701010030']],
      '2027-01-01T00:47:00+01:00')
    const [transaction] = await transactionOf(sid)
    as(company, actor)
    await report(company, { transaction_reference: transaction.reference, reported_at: '2027-01-01T00:45:00+01:00',
      source: 'nätägarens rapportlogg', source_reference: 'RAPP-2027-01-01-1' })
    expect((await readReceivedQuarterReports(company, sid)).map(row => row.quarter)).toEqual([
      { start: '2026-12-31T22:45:00.000Z', end: '2026-12-31T23:00:00.000Z', reportedAt: '2027-01-01T00:45:00+01:00' },
      { start: '2026-12-31T23:00:00.000Z', end: '2026-12-31T23:15:00.000Z', reportedAt: '2027-01-01T00:45:00+01:00' },
    ])
  }, 60_000)

  it('mätvärdessidan visar kvartarna med rapporttid för behörig användare i samma bolag', async () => {
    await db.exec('begin')
    const sid = '20000000-0000-4000-8000-000000000014'
    await receive(sid, '2027-03-28', [['260831:1811', '270328:0343'], ['202703281811', '202703280240'],
      ['?+0200:406', '?+0100:406'], ['202607010000202607010015', '202703280145202703280215'], ['202607010020', '202703280230']],
      '2027-03-28T03:47:00+02:00')
    const [transaction] = await transactionOf(sid)
    const page = async (message: string) => renderToStaticMarkup(await AdminMeteringPage({ searchParams: Promise.resolve({ rapporttider: message }) }))
    as(company, actor)
    guard.permissions = ['metering.read']
    let html = await page(sid)
    expect(html).toContain('Rapporttider för mottagna kvartar')
    expect(html).toContain(transaction.reference)
    expect(html).toContain('Ej registrerad')
    guard.permissions = ['metering.write']
    await report(company, { transaction_reference: transaction.reference, reported_at: '2027-03-28T03:45:00+02:00',
      source: 'nätägarens rapportlogg', source_reference: 'RAPP-SIDA-1' })
    guard.permissions = ['metering.read']
    html = await page(sid)
    expect(html).toContain('2027-03-28T03:45:00+02:00')
    expect(html).toContain('nätägarens rapportlogg')
    expect(html).toContain('RAPP-SIDA-1')
    expect(html).not.toContain('Ej registrerad')
    // Annat bolag ser inga kvartar för meddelandet; ogiltigt id läses inte.
    as(other, actorB)
    html = await page(sid)
    expect(html).toContain('Inga mottagna kvartar finns för meddelandet i valt bolag.')
    expect(html).not.toContain('RAPP-SIDA-1')
    expect(await page('inte-ett-id')).toContain('Ange meddelandets id.')
    // Utan metering.read visas inte sidan.
    guard.permissions = []
    await expect(page(sid)).rejects.toThrow('Forbidden')
    guard.permissions = ['metering.write']
  }, 60_000)
})
