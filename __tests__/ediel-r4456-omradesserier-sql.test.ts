// r4456: SV.05, SV.06, R5.16
// The whole schema and the migration run in PGlite through the public function the app calls.
// Real: actor permission, source rules, decimals, contracts, storage, agreement and the returned state.
// Three owners of the reception itself are replaced: the native test runs those.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { explainAreaSeries, listedProduct, listedS05Product } from '@/lib/ediel/utilts/receivedProductReview'
import { storableAreaTransactions } from './helpers/areaSeriesModel'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { runMeteringDeadlineReviews } from '@/lib/metering/meteringDeadlineReviews'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { callRpc, tableReader } from './helpers/ruleReviewDb'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { areaMessage, e31Area, listedArea, s05Area } from './helpers/omradesserieMeddelande'
import { retainDeclaredUtiltsReceipt } from './helpers/utiltsCanonicalOwnerIo'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'

const SETS = ['gridex_metering_class_candidates_v1', 'gridex_metering_day_candidates_v1', 'gridex_metering_month_candidates_v1', 'gridex_metering_start_candidates_v1', 'gridex_metering_series_candidates_v1']
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => tableReader(() => db, ['ediel_rule_reviews'])(table), rpc: async (name: string, args: Record<string, unknown>) => {
  await db.exec('BEGIN')
  const result = await callRpc(db, name, args, SETS).finally(() => db.exec('COMMIT'))
  return SETS.includes(name) && Array.isArray(result.data) ? { ...result, data: result.data.map(row => (row as Record<string, unknown>)[name]) } : result
} } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: '21660' }) }))

const MIGRATION = '20270120222000_ediel_settlement_area_series.sql'
const A = '10000000-0000-4000-8000-000000000001', B = '10000000-0000-4000-8000-000000000002'
const USER = '70000000-0000-4000-8000-000000000001', OTHER = '70000000-0000-4000-8000-000000000002', GROUND = '60000000-0000-4000-8000-000000000009', OKAND = 'Z04+X99+Z02+Z58+Z05', GRID = '60000000-0000-4000-8000-000000000001', BRP = '50000000-0000-4000-8000-000000000001'
const GUIDE = 'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2'
const UNSUPPORTED = /utilts_consumption_identity_unsupported/, MISSING = /utilts_settlement_area_agreement_missing/, SENDER = /utilts_settlement_area_sender_unknown/
// Every product that the list has for a message to a supplier, once.
const LISTED = (['S05', 'E31', 'S03'] as const).flatMap(code => [...new Set(UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === (code === 'S05' ? 'S01' : code)).map(row => row.productCode))]
  .map(product => ({ code, product, phase: product === 'L920Q' ? 'E03' : undefined })))
let db: PGlite, ordinal = 0
type Answer = { transactionId: string; disposition: string; persistenceStatus: string; seriesId: string; idempotentReplay?: boolean; versionState?: string }
type Received = { id: string; company: string; code: string; raw: string; row: EdielMessageRow }
const POINT = { customer: '30000000-0000-4000-8000-000000000001', site: '30000000-0000-4000-8000-000000000002', point: '30000000-0000-4000-8000-000000000003', grid: '30000000-0000-4000-8000-000000000004' }

async function receive(code: 'S05' | 'E31' | 'S03', transactions: string[][], options: Parameters<typeof areaMessage>[3] & { company?: string; customer?: string } = {}): Promise<Received> {
  const raw = areaMessage(code, `R${ordinal + 1}`, transactions, options)
  return store(code, raw, options.app ?? `23-DDQ-${code}-S`, options.company, options.customer)
}
async function store(code: string, raw: string, app: string, company = A, customer: string | null = null): Promise<Received> {
  const id = `20000000-0000-4000-8000-${String(++ordinal).padStart(12, '0')}`
  // The reception triggers need the whole seeded rule register. The native test runs them.
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.ediel_messages(id,company_id,customer_id,environment,direction,message_family,message_code,raw_payload,sender_ediel_id,message_received_at)
    values($1,$2,$3,'test','inbound','UTILTS',$4,$5,'91100',$6)`, [id, company, customer, code, raw, code === 'E66' ? '2026-10-01T20:00:00Z' : '2026-11-07T15:10:00Z'])
  const version = '25-A-5:r5'
  await db.query(`insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence)
    values($1,$2,'test','inbound',encode(sha256(convert_to($3,'UTF8')),'hex'),$4::jsonb) on conflict do nothing`, [id, company, raw, JSON.stringify({ version, snapshot: { version,
    rulePack: { market: 'electricity', family: 'UTILTS', guide_version: '25-A-5', guide_revision: '5' },
    guideSources: [{ source_type: 'technical_guide', revision: '25-A-5', source_hash: GUIDE, source_locator: 'https://www.ediel.se/Portal/Document/3364' }] } })])
  await db.exec('set session_replication_role = origin')
  const row = { ...observationHandoffMessage(code === 'E66' ? '2026-10-01' : '2026-11-07', company), id, message_code: code, raw_payload: raw, application_reference: app,
    message_received_at: code === 'E66' ? '2026-10-01T20:00:00Z' : '2026-11-07T15:10:00Z', customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: code === 'E31' || code === 'S03' ? POINT.grid : null, sender_ediel_id: '91100', receiver_ediel_id: '21660' } as EdielMessageRow
  return { id, company, code, raw, row: retainDeclaredUtiltsReceipt(row) }
}
/** The rows the app sends. `held` are the series that a person decides on. */
async function rows(source: Received, held: string[] = [], own = false) {
  const policy = resolveCanonicalMessagePolicy(source.row)!, runtime = { ...runUtiltsRuntimeForMessage(source.row, { canonicalPolicy: policy }) }
  expect(runtime.validation.ok, JSON.stringify(runtime.validation.issues)).toBe(true)
  runtime.transactionDispositions = runtime.transactionDispositions.map(item => held.includes(item.transactionId ?? '')
    ? { ...item, disposition: 'internal_review', responseType: 'none', issueCodes: ['S05_PRODUCT'] } : item)
  const matches = !own ? [] : runtime.facts.transactions.map(item => ({ transactionReference: item.transactionId, meteringPointId: POINT.point, customerId: POINT.customer, siteId: POINT.site,
    gridOwnerId: POINT.grid, externalMeteringPointId: item.meterPointId, externalGridAreaId: item.gridAreaId, matchStatus: 'matched' as const }))
  const contracts = await prepareUtiltsConsumptionContracts({ message: source.row, runtime, policy, matches, dataRequest: null,
    fallback: { customerId: own ? POINT.customer : null, siteId: own ? POINT.site : null, meteringPointId: own ? POINT.point : null, gridOwnerId: own ? POINT.grid : null }, allowConsumption: own })
  return prepareUtiltsPersistenceRpcArguments({ actorUserId: USER, companyId: source.company, environment: 'test', sourceMessageId: source.id, messageCode: source.code,
    rawPayload: source.raw, contracts, transactions: buildUtiltsTransactionPersistencePayload({ messageCode: source.code, transactions: runtime.facts.transactions,
      rawPayload: source.raw, dispositions: runtime.transactionDispositions, matches }) }).p_transactions as unknown as Record<string, unknown>[]
}
async function save(source: Received, items: unknown[], company = source.company): Promise<Answer[]> {
  return db.transaction(async tx => {
    await tx.exec('set local role service_role')
    return (await tx.query<{ answer: Answer[] }>(`select public.gridex_persist_utilts_consumption_v1($1,'test',$2,$3,$4,$5::jsonb,$6) answer`,
      [company, source.id, source.code, source.raw, JSON.stringify(items), USER])).rows[0].answer
  })
}
const state = async (source: Received, company = source.company) => (await db.query<{ states: Record<string, string> }>(
  `select public.gridex_read_utilts_area_series_v1($1,'test',$2) states`, [company, source.id])).rows[0].states
const approve = async (source: Received, transaction: string, over: { company?: string; actor?: string; reason?: string } = {}) => db.transaction(async tx => {
  await tx.exec('set local role service_role')
  return (await tx.query<{ answer: { approvalId: string; replayed: boolean } }>(`select public.gridex_approve_utilts_area_series_v1($1,'test',$2,$3,$4,$5) answer`,
    [over.company ?? source.company, over.actor ?? USER, source.id, transaction, over.reason ?? 'Överenskommet med avsändaren'])).rows[0].answer
})
/** The balance responsible party of one company. The column list of the table is long, so only the used ones are set. */
async function balance(company: string, ediel: string, over: { from?: string | null; until?: string | null; active?: boolean; environment?: string } = {}) {
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.ediel_brp_settings(company_id,environment,brp_name,brp_ediel_id,is_default,is_active,valid_from,valid_to) values($1,$2,'Syntetisk',$3,false,$4,$5,$6)`,
    [company, over.environment ?? 'test', ediel, over.active ?? true, over.from ?? null, over.until ?? null])
  await db.exec('set session_replication_role = origin')
}
const noBalance = () => db.exec(`set session_replication_role = replica; delete from public.ediel_brp_settings; set session_replication_role = origin`)
async function saved(source: Received) {
  return (await db.query<Record<string, unknown>>(`select s.* from public.meter_reading_series s where s.source_ediel_message_id=$1 order by source_transaction_reference`, [source.id])).rows
}
async function answers(source: Received) {
  return (await db.query<{ t: string; d: string }>(`select source_transaction_id t, disposition d from public.ediel_ack_transaction_results where source_message_id=$1 order by 1`, [source.id])).rows
}
async function agree(company: string, productCodes: string[], over: { enabled?: boolean; until?: string; environment?: string; counterparty?: string } = {}) {
  await db.query(`delete from public.tenant_bilateral_agreements where company_id=$1`, [company])
  await db.query(`insert into public.tenant_bilateral_agreements(company_id,environment,counterparty_actor_id,capability_code,is_enabled,terms,valid_from,valid_to,source_reference)
    values($1,$2,$3,'utilts_s05',$4,$5::jsonb,'2026-10-01T00:00:00Z',$6,'signed')`, [company, over.environment ?? 'test', over.counterparty ?? BRP, over.enabled ?? true, JSON.stringify({ productCodes }), over.until ?? null])
}
const s01 = (transactionId: string, latestUpdateDate: string, quantity: string) => s01L359AggregateWire(energyHandoffMessage('2026-10-01', A).raw_payload!, [{ transactionId, latestUpdateDate, quantity }])
const e66 = (id: string, quantity: string) => energyHandoffMessage('2026-10-01', A).raw_payload!.replace('?+0200:406', '?+0100:406').replace(/IDE\+24\+[^']+/, `IDE+24+${id}`).replace(/QTY\+136:\d+/, `QTY+136:${quantity}`)
const edit = (raw: string, from: string, to: string) => { expect(raw).toContain(from); return raw.replace(from, to) }

describe('SV.05, SV.06 och R5.16: områdesserier i databasen', () => {
  const before: Record<string, string> = {}
  const older: { name: string; source: Received; items: Record<string, unknown>[]; own: boolean; first: Answer; series: Record<string, unknown> }[] = []
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await db.exec(`alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role;
      set session_replication_role = replica;
      insert into auth.users(id,email,email_confirmed_at) values('${USER}','r4456-2-22@example.invalid',now());
      insert into public.user_profiles(id,email,full_name,user_status) values('${USER}','r4456-2-22@example.invalid','Syntetisk','active') on conflict(id) do update set user_status='active';
      insert into public.permissions(key,name) values('metering.write','metering.write') on conflict do nothing;
      insert into public.platform_market_actors(id,name) values('${BRP}','Syntetisk balansansvarig');
      insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified,valid_from) values('${BRP}','EdielId','91100',true,'2020-01-01');`)
    for (const company of [A, B]) await db.exec(`insert into public.companies(id,name,status) values('${company}','Syntetiskt ${company.at(-1)}','active');
      insert into public.company_memberships(company_id,user_id,membership_role,status,accepted_at,role,is_active,joined_at,role_key) values('${company}','${USER}','operations','active',now(),'member',true,now(),'operations');
      insert into public.user_permissions(user_id,company_id,permission_id,permission_key) select '${USER}','${company}',id,key from public.permissions where key='metering.write';`)
    await db.exec(`insert into gridex_correction_process.epochs(table_name) values('customer_sites'),('metering_points');
      insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','redact_process_fact_body');
      insert into public.customers(id,company_id,customer_number,name,customer_type) values('${POINT.customer}','${A}','K1','Syntetisk','private');
      insert into public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values('${POINT.grid}','${A}','Syntetisk nätägare','91100','test',true,'active','91100');
      insert into public.customer_sites(id,company_id,customer_id,site_name,site_type,status,country,facility_id,grid_owner_id) values('${POINT.site}','${A}','${POINT.customer}','Syntetisk','consumption','active','SE','735999260731000007','${POINT.grid}');
      insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,grid_owner_id) values('${POINT.point}','${A}','${POINT.customer}','${POINT.site}','${POINT.site}','735999260731000007','735999260731000007','${POINT.grid}');`)
    await db.exec('set session_replication_role = origin')
    await db.exec(`do $x$ declare f regprocedure; begin
      foreach f in array array['gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb)','gridex_received_sources.require_utilts_transaction_v1(uuid,uuid,text,text,text,jsonb)',
        'gridex_ediel_inbound_context.require_v1(uuid,uuid)']::regprocedure[] loop
       execute format('create or replace function %s(%s) returns %s language plpgsql as $y$begin return%s;end$y$', split_part(f::text,'(',1), pg_get_function_arguments(f), pg_get_function_result(f),
        case when pg_get_function_result(f)='jsonb' then ' ''{"actorRole":"electricity_supplier"}''::jsonb' else '' end);
      end loop; end $x$;`)
    if (!isCaptured(MIGRATION)) for (const [name, code, transaction] of [['5031', 'S05', s05Area('ONE', '5031')], ['M346Q', 'S05', s05Area('ONE', 'M346Q')], ['L917', 'E31', e31Area('ONE')]] as const) {
      const source = await receive(code, [transaction])
      before[name] = await save(source, await rows(source)).then(() => 'sparad', (error: Error) => error.message)
      expect(await answers(source)).toEqual([])
    }
    // Series that were stored before the migration: S01 with L359 and an ordinary E66.
    for (const [name, code, raw, app, own] of [['S01 L359', 'S01', s01('L359-A', '202607010020', '500'), '23-DDK-S01-S', false],
      ['E66', 'E66', e66('E66-A', '500'), '23-DDQ-E66-T', true]] as const) {
      const source = await store(code, raw, app), items = await rows(source, [], own), [first] = await save(source, items)
      older.push({ name, source, items, own, first, series: (await saved(source))[0] })
    }
    await applyForwardMigration(db, MIGRATION)
    await applyForwardMigration(db, '20270120422001_received_share_sources.sql')
    await applyForwardMigration(db, '20270120540300_ediel_rule_review_by_edition.sql')
    await db.exec(`set session_replication_role = replica;
      insert into public.platform_grid_owners(id,name,ediel_id,is_active) values('${GRID}','Syntetisk nätägare','91100',true);
      insert into public.platform_grid_areas(grid_area_code,grid_area_name,grid_owner_id,is_active) values('TES','Syntetiskt område','${GRID}',true);
      set session_replication_role = origin`)
    await balance(A, '91100')
  }, 240_000)

  it('låter redan lagrade S01 och E66 behålla sin nyckel, sin rad och sin plats', async () => {
    expect(older.map(item => item.name)).toEqual(['S01 L359', 'E66'])
    for (const { name, source, items, first, series } of older) {
      expect(series.product_id, name).toBe('8716867000030')
      expect((await save(source, items))[0], name).toMatchObject({ seriesId: first.seriesId, idempotentReplay: true, versionState: 'current' })
      expect(await saved(source), name).toEqual([series])
    }
    // A newer version still replaces exactly the older row, with the same kind of key.
    const [area, point] = older
    for (const [old, code, raw, app] of [[area, 'S01', s01('L359-B', '202607020020', '510'), '23-DDK-S01-S'], [point, 'E66', e66('E66-B', '510'), '23-DDQ-E66-T']] as const) {
      const newer = await store(code, raw, app)
      await save(newer, await rows(newer, [], old.own))
      expect((await saved(newer))[0], old.name).toMatchObject({ product_id: '8716867000030', is_current: true, supersedes_series_id: old.first.seriesId, version_no: 2 })
      expect(await saved(old.source), old.name).toEqual([expect.objectContaining({ id: old.first.seriesId, is_current: false, dedupe_key: old.series.dedupe_key })])
    }
  })

  it('stoppade tidigare även de serier vi ska ta emot', () => {
    if (isCaptured(MIGRATION)) return
    for (const name of ['5031', 'M346Q', 'L917']) expect(before[name]).toMatch(UNSUPPORTED)
  })

  it('tar emot och sparar alla 71 områdesprodukter i S05, E31 och S03, och hela E31 även i -T', async () => {
    expect(['S05', 'E31', 'S03'].map(code => LISTED.filter(item => item.code === code).length)).toEqual([42, 24, 5])
    await db.query(`delete from public.tenant_bilateral_agreements`)
    for (const { code, product, phase, app } of LISTED.flatMap(item => [{ ...item, app: `23-DDQ-${item.code}-S` }, ...(item.code === 'E31' ? [{ ...item, app: '23-DDQ-E31-T' }] : [])])) {
      const name = `${product} ${app}`, source = await receive(code, [listedArea(code, 'ONE', product, { latest: '202612010000' })], { app, phase })
      expect(await state(source), name).toEqual({ ONE: 'ready' })
      const items = await rows(source), [first] = await save(source, items)
      expect(first, name).toMatchObject({ transactionId: 'ONE', disposition: 'accepted', persistenceStatus: 'persisted', versionState: 'current' })
      const kept = await saved(source), high = listedProduct(code, source.raw.match(/PIA\+1\+([^']+)/)![1].split('+').map(part => part.split(':')[0]).join('+'))!.tuple[3]
      expect(kept, name).toEqual([expect.objectContaining({ company_id: A, grid_area_id: 'TES', metering_point_id: null, external_metering_point_id: null, attributed_customer_id: null,
        resolution: { Z58: '1', Z54: '15', Z55: '60' }[high], series_kind: 'aggregate', is_current: true, supersedes_series_id: null })])
      expect((await save(source, items))[0], name).toMatchObject({ seriesId: first.seriesId, idempotentReplay: true })
      expect(await state(source), name).toEqual({ ONE: 'saved' })
      expect(await saved(source), name).toEqual(kept)
    }
    expect((await db.query(`select 1 from public.metering_values union all select 1 from public.billing_underlays`)).rows).toEqual([])
  }, 240_000)

  it('sparar E66 med var och en av listans koder på mätpunkten som förut, aldrig som områdesserie', async () => {
    const products = [...new Map(UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === 'E66').map(row => [row.productCode, row.tuple] as const))]
    expect(products).toHaveLength(11)
    for (const [i, [product, tuple]] of products.entries()) {
      const pia = `PIA+1+${tuple.map((code, at) => `${code}:${['PC', 'PT', 'OT', 'LOD', 'BAP'][at]}:SVK:260`).join('+')}'`
      const raw = edit(e66(`E66-${product}`, '500'), "LIN+++8716867000030:::9'", `LIN+++8716867000030:::9'\n${pia}`)
        .replace('202607010000202607010015:719', `2026070${i ? 2 : 3}${String(i).padStart(2, '0')}002026070${i ? 2 : 3}${String(i).padStart(2, '0')}15:719`)
        .replace('DTM+597:202607010000:203', `DTM+597:2026070${i ? 2 : 3}${String(i).padStart(2, '0')}00:203`).replace('DTM+597:202607010020:203', 'DTM+597:202607040020:203')
        .replace(/UNT\+(\d+)/, (_, n) => `UNT+${Number(n) + 1}`)
      const source = await store('E66', raw, '23-DDQ-E66-T'), [first] = await save(source, await rows(source, [], true))
      expect(first, product).toMatchObject({ disposition: 'accepted', persistenceStatus: 'persisted' })
      expect(await saved(source), product).toEqual([expect.objectContaining({ company_id: A, metering_point_id: POINT.point, product_id: '8716867000030' })])
    }
  })

  it('låter aldrig timme, kvart eller E31-T ersätta månadens andelstal', async () => {
    const month = await receive('E31', [e31Area('M917', { latest: '202612020000' }), e31Area('M918', { product: 'L918', latest: '202612020000' })])
    await save(month, await rows(month))
    const before = await saved(month)
    expect(before.map(row => row.is_current)).toEqual([true, true])
    const products = LISTED.filter(item => item.code === 'E31')
    for (const { product, phase } of products) {
      const daily = await receive('E31', [e31Area('LATER', { product, latest: '202612090000', quantity: '99' })], { app: '23-DDQ-E31-T', phase })
      await save(daily, await rows(daily))
      expect((await saved(daily))[0].supersedes_series_id, product).not.toBe(before[0].id)
    }
    for (const { product, phase } of products.filter(item => !['L917', 'L918'].includes(item.product))) {
      const other = await receive('E31', [e31Area('LATER', { product, latest: '202612090000', quantity: '99' })], { phase })
      await save(other, await rows(other))
    }
    expect(await saved(month)).toEqual(before)
    expect((await db.query(`select 1 from public.metering_values union all select 1 from public.billing_underlays`)).rows).toEqual([])
  }, 240_000)

  it('håller serien utanför listan, sparar den kända och tar den okända när avtalet har lagts in', async () => {
    const source = await receive('S05', [s05Area('KNOWN', 'L359', '5', '202612020145'), s05Area('UNKNOWN', 'OKAND')])
    await db.query(`delete from public.tenant_bilateral_agreements`)
    expect(await state(source)).toEqual({ KNOWN: 'ready', UNKNOWN: 'not_listed' })
    await expect(save(source, await rows(source))).rejects.toThrow(MISSING)
    expect(await answers(source)).toEqual([])
    await save(source, await rows(source, ['UNKNOWN']))
    expect(await answers(source)).toEqual([{ t: 'KNOWN', d: 'accepted' }, { t: 'UNKNOWN', d: 'internal_review' }])
    expect((await saved(source)).map(row => row.source_transaction_reference)).toEqual(['KNOWN'])
    await agree(A, [OKAND])
    await save(source, await rows(source))
    expect(await answers(source)).toEqual([{ t: 'KNOWN', d: 'accepted' }, { t: 'UNKNOWN', d: 'accepted' }])
    // A saved answer stays when the agreement and the balance responsible party end.
    await db.query(`delete from public.tenant_bilateral_agreements`)
    await noBalance()
    expect(await state(source)).toEqual({ KNOWN: 'saved', UNKNOWN: 'saved' })
    expect(await save(source, await rows(source))).toEqual([expect.objectContaining({ idempotentReplay: true }), expect.objectContaining({ idempotentReplay: true })])
    await balance(A, '91100')
  })

  it('läser avtalet i det egna bolaget, i rätt miljö och bara när det gäller', async () => {
    const source = await receive('S05', [s05Area('ONE', 'OKAND')]), items = await rows(source)
    for (const wrong of [() => agree(B, [OKAND]), () => agree(A, ['L562Q']), () => agree(A, [OKAND], { enabled: false }),
      () => agree(A, [OKAND], { until: '2026-11-07T15:10:00Z' }), () => agree(A, [OKAND], { environment: 'production' }),
      () => agree(A, [OKAND], { counterparty: USER })]) {
      await wrong()
      expect(await state(source)).toEqual({ ONE: 'not_listed' })
      await expect(save(source, items)).rejects.toThrow(MISSING)
      await db.query(`delete from public.tenant_bilateral_agreements`)
    }
    await agree(A, [OKAND])
    expect((await save(source, items))[0]).toMatchObject({ persistenceStatus: 'persisted' })
    await db.query(`delete from public.tenant_bilateral_agreements`)
  })

  it('låter en behörig handläggare godkänna just den serien, en gång', async () => {
    const source = await receive('S05', [s05Area('G1', 'OKAND', '7', '202701050130'), s05Area('G2', 'OKAND', '8', '202701060130')]), other = await receive('S05', [s05Area('G1', 'OKAND', '7', '202701050130')])
    await expect(approve(source, 'G1', { actor: OTHER })).rejects.toThrow(/operator_required/)
    expect((await db.query(`select public.gridex_actor_has_company_permission('${USER}',c,'metering.write') ok from unnest(array['${A}','${B}']::uuid[]) c`)).rows).toEqual([{ ok: true }, { ok: true }])
    await expect(approve(source, 'G1', { company: B })).rejects.toThrow(/not_found/)
    await expect(approve(source, 'G1', { reason: ' ' })).rejects.toThrow(/reason_invalid/)
    await expect(approve(source, 'SAKNAS')).rejects.toThrow(/not_approvable:unstorable/)
    const first = await approve(source, 'G1')
    expect(first.replayed).toBe(false)
    expect(await approve(source, 'G1')).toEqual({ approvalId: first.approvalId, replayed: true })
    expect([await state(source), await state(other)]).toEqual([{ G1: 'ready', G2: 'not_listed' }, { G1: 'not_listed' }])
    await save(source, await rows(source, ['G2']))
    expect(await answers(source)).toEqual([{ t: 'G1', d: 'accepted' }, { t: 'G2', d: 'internal_review' }])
    const trail = (await db.query<{ company_id: string; actor_user_id: string }>(`select company_id,actor_user_id from public.audit_logs where action='utilts_area_series_approved' and entity_id=$1`, [first.approvalId])).rows
    expect(trail).toEqual([{ company_id: A, actor_user_id: USER }])
    await expect(db.query(`update gridex_utilts_binding.area_series_approvals set reason='Annan'`)).rejects.toThrow()
    await expect(db.query(`delete from gridex_utilts_binding.area_series_approvals`)).rejects.toThrow()
    // A listed product or an unknown sender is never a question for this approval.
    const listed = await receive('S05', [s05Area('ONE', 'M346Q')])
    await expect(approve(listed, 'ONE')).rejects.toThrow(/not_approvable:ready/)
    await noBalance()
    const stranger = await receive('S05', [s05Area('ONE', 'OKAND')])
    await expect(approve(stranger, 'ONE')).rejects.toThrow(/not_approvable:sender_unknown/)
    await balance(A, '91100')
  })

  it('kräver att S05 kommer från bolagets registrerade balansansvariga för området och hela perioden', async () => {
    const source = await receive('S05', [s05Area('ONE', 'M346Q', '6')]), items = await rows(source)
    // The period is the first half hour of October 2026.
    for (const [name, register, expected] of [
      ['ingen', async () => undefined, false], ['en annan', () => balance(A, '55555'), false], ['ett annat bolag', () => balance(B, '91100'), false],
      ['en annan miljö', () => balance(A, '91100', { environment: 'production' }), false], ['utgången', () => balance(A, '91100', { until: '2026-09-30' }), false],
      ['börjar senare', () => balance(A, '91100', { from: '2026-10-02' }), false], ['avstängd', () => balance(A, '91100', { active: false }), false],
      ['avslutad efter perioden', () => balance(A, '91100', { active: false, until: '2026-10-01' }), true], ['gäller', () => balance(A, '91100', { from: '2026-10-01' }), true],
    ] as const) {
      await noBalance()
      await register()
      expect([name, await state(source)]).toEqual([name, { ONE: expected ? 'ready' : 'sender_unknown' }])
      if (!expected) await expect(save(source, items), name).rejects.toThrow(SENDER)
    }
    // The register for the area goes before the general setting.
    const ground = async (ediel: string, from = '2026-01-01T00:00:00Z', company = A) => { await db.exec('set session_replication_role = replica'); await db.query(`insert into gridex_brp_changes.registry_grounds(id,company_id,environment,dso_actor_id,brp_actor_id,dso_ediel_id,brp_ediel_id,grid_area_code,registry_version,source_reference,source_sha256,registry_snapshot,approved_by,approved_at,valid_from)
      values($5,$1,'test',$2,$2,'91100',$3,'TES','1','ref',repeat('a',64),'{}',$4,now(),$6)`, [company, BRP, ediel, USER, GROUND, from]); await db.exec('set session_replication_role = origin') }
    const clear = () => db.exec(`set session_replication_role = replica; delete from gridex_brp_changes.registry_grounds; delete from gridex_brp_changes.revocations; set session_replication_role = origin`)
    await ground('55555')
    expect(await state(source)).toEqual({ ONE: 'sender_unknown' })
    await db.exec(`set session_replication_role = replica; insert into gridex_brp_changes.revocations(target_kind,target_id,source_reference,source_sha256,actor_user_id) values('registry','${GROUND}','ref',repeat('a',64),'${USER}'); set session_replication_role = origin`)
    expect(await state(source)).toEqual({ ONE: 'ready' })
    await clear()
    await noBalance()
    await ground('91100')
    expect(await state(source)).toEqual({ ONE: 'ready' })
    await clear()
    await ground('91100', '2026-09-30T23:10:00Z')
    expect(await state(source), 'gäller inte hela perioden').toEqual({ ONE: 'sender_unknown' })
    // The register row of another company says nothing about this company, for or against.
    await clear()
    await ground('91100', '2026-01-01T00:00:00Z', B)
    expect(await state(source), 'bara ett annat bolags rad').toEqual({ ONE: 'sender_unknown' })
    await clear()
    await balance(A, '91100')
    await ground('55555', '2026-01-01T00:00:00Z', B)
    expect(await state(source), 'ett annat bolags avvikande rad').toEqual({ ONE: 'ready' })
    await clear()
  })

  it('kräver att E31 och S03 kommer från områdets kända nätägare', async () => {
    const register = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin`)
    for (const [code, transaction] of [['E31', e31Area('ONE', { quantity: '31' })], ['S03', listedArea('S03', 'ONE', 'L915', { quantity: '31' })]] as const) {
      const source = await receive(code, [transaction]), items = await rows(source)
      const stops = async (expected: string) => { expect([code, await state(source)]).toEqual([code, { ONE: expected }]); await expect(save(source, items)).rejects.toThrow(SENDER) }
      await register(`update public.platform_grid_owners set ediel_id='55555'`)
      await stops('sender_unknown')
      await register(`update public.platform_grid_areas set valid_to='2026-09-30'`)
      await stops('area_unknown')
      // Another company's own register row is not evidence for this company.
      await register(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) values('${GROUND}','${B}','Syntetisk','91100','test',true,'active','TES')`)
      await stops('area_unknown')
      await register(`update public.grid_owners set company_id='${A}' where id='${GROUND}'`)
      expect(await state(source)).toEqual({ ONE: 'ready' })
      // The company's own row has no dates. It never goes before what the platform says about the period.
      const platform = async (owner: string, from: string | null, until: string | null) => register(`update public.platform_grid_owners set ediel_id='${owner}', ops_grid_owner_id='${GROUND}';
        update public.platform_grid_areas set valid_from=${from ? `'${from}'` : 'null'}, valid_to=${until ? `'${until}'` : 'null'}`)
      await platform('55555', null, null)
      await stops('sender_unknown')
      await platform('55555', '2026-10-01', '2026-10-15')
      await stops('area_unknown')
      await platform('91100', null, null)
      expect(await state(source)).toEqual({ ONE: 'ready' })
      await register(`update public.platform_grid_owners set ops_grid_owner_id=null`)
      await register(`delete from public.grid_owners where id='${GROUND}'; update public.platform_grid_owners set ediel_id='91100'; update public.platform_grid_areas set valid_to=null`)
      expect(await state(source)).toEqual({ ONE: 'ready' })
    }
  })

  it('släpper E31-T bara när leverantören är enda mottagarroll', async () => {
    const guard = async (raw: string, code = 'E31') => (await db.query<{ hold: string | null }>(`select gridex_utilts_binding.settlement_recipient_review_v1($1,$2) hold`, [raw, code])).rows[0].hold
    const daily = areaMessage('E31', 'T1', [e31Area('ONE')], { app: '23-DDQ-E31-T' })
    expect(await guard(daily)).toBeNull()
    for (const [name, raw] of [['DDK', daily.replace('23-DDQ-E31-T', '23-DDK-E31-T').replace("NAD+DDQ'", "NAD+DDK'")], ['DDQ och DDK', daily.replace("NAD+DDQ'", "NAD+DDQ'NAD+DDK'")],
      ['DDK i UNB', daily.replace('23-DDQ-E31-T', '23-DDK-E31-T')], ['DDK i NAD', daily.replace("NAD+DDQ'", "NAD+DDK'")],
      ['utan roll', daily.replace("NAD+DDQ'", '')], ['dubbel roll', daily.replace("NAD+DDQ'", "NAD+DDQ'NAD+DDQ'")]] as const) {
      expect(raw, name).not.toBe(daily)
      expect([name, await guard(raw)]).toEqual([name, 'E16'])
    }
  })

  it('nekar ett annat bolag och skriver ingenting', async () => {
    const source = await receive('S05', [s05Area('ONE', '5031')]), items = await rows(source)
    await expect(save(source, items, B)).rejects.toThrow(/utilts_source_binding_conflict/)
    expect([await answers(source), await saved(source)]).toEqual([[], []])
  })

  it('nekar kundens mätpunkt i en områdesserie, både i meddelandet, i raden och i kopplingen', async () => {
    const point = 'LOC+172+735999260731000007::9'
    for (const [code, transaction] of [['S05', s05Area('ONE', 'M346Q')], ['E31', e31Area('ONE')]] as const) {
      const clean = await receive(code, [transaction]), items = await rows(clean)
      const own = await receive(code, [[transaction[0], point, ...transaction.slice(1)]])
      const forged = (items as { consumptionContract: object }[]).map(item => ({ ...item, consumptionContract: item.consumptionContract }))
      await expect(save(own, forged)).rejects.toThrow(/utilts_/)
      expect(await saved(own)).toEqual([])
      const contract = items[0].consumptionContract as Record<string, Record<string, unknown>>
      for (const changed of [{ externalMeteringPointId: '735999260731000007' }, { productId: '8716867000016' }, { gridAreaId: 'ABC' }, { resolution: '15:1' }, { periodEnd: '2026-12-01T00:00:00Z' },
        { consumptionContract: { ...contract, metering: { ...contract.metering, meteringPointId: A } } }, { consumptionContract: { ...contract, billing: { ...contract.billing, customerId: A } } }])
        expect(await save(clean, [{ ...items[0], ...changed }]).then(() => 'sparad', (error: Error) => error.message), JSON.stringify(changed)).toMatch(/utilts_/)
      expect(await saved(clean)).toEqual([])
    }
    const linked = await receive('S05', [s05Area('ONE', 'M346Q')], { customer: POINT.customer })
    await expect(save(linked, await rows(linked))).rejects.toThrow(/utilts_settlement_area_identity_conflict/)
  })

  it('skiljer på balansansvarig och produkt, och ersätter bara samma serie', async () => {
    const source = await receive('E31', [e31Area('BRP1', { latest: '202701020000' }), e31Area('BRP2', { balance: '88888', latest: '202701020000' })])
    await save(source, await rows(source))
    expect((await saved(source)).map(row => [row.source_transaction_reference, row.is_current])).toEqual([['BRP1', true], ['BRP2', true]])
    const newer = await receive('E31', [e31Area('BRP1N', { latest: '202701030000', quantity: '-14' })])
    await save(newer, await rows(newer))
    expect((await saved(source)).map(row => [row.source_transaction_reference, row.is_current])).toEqual([['BRP1', false], ['BRP2', true]])
    expect((await saved(newer))[0]).toMatchObject({ is_current: true, supersedes_series_id: (await saved(source))[0].id })
  })

  it('har samma regel i provens modell som i databasen', async () => {
    const s05 = areaMessage('S05', 'P1', [s05Area('ONE', 'M346Q')]), price = areaMessage('S05', 'P2', [s05Area('ONE', '5031')]), e31 = areaMessage('E31', 'P3', [e31Area('ONE')])
    const cases: [string, 'S05' | 'E31' | 'S03', string, boolean][] = [
      ['M346Q', 'S05', s05, true], ['5031', 'S05', price, true], ['L917', 'E31', e31, true],
      ['egen process', 'S05', areaMessage('S05', 'P4', [s05Area('ONE', 'M346Q')], { app: '23-DDQ-S05-A05' }), true],
      ['fel process', 'S05', areaMessage('S05', 'P5', [s05Area('ONE', 'M346Q')], { app: '23-DDQ-S05-A06' }), false],
      ['L918', 'E31', areaMessage('E31', 'P6', [e31Area('ONE', { product: 'L918' })]), true],
      ['L918 med balansansvarig', 'E31', edit(areaMessage('E31', 'P9', [e31Area('ONE', { product: 'L918' })]), 'NAD+DDQ+21660:SVK:260', "NAD+DDQ+21660:SVK:260'NAD+DDK+77777:SVK:260"), false],
      ['U917 till balansansvarig och leverantör', 'E31', edit(areaMessage('E31', 'P10', [e31Area('ONE', { product: 'U917' })]), 'NAD+DDK+77777:SVK:260', "NAD+DDK+77777:SVK:260'NAD+DDQ+21660:SVK:260"), false],
      ['okänd månadsserie utan balansansvarig', 'E31', edit(areaMessage('E31', 'P11', [e31Area('ONE', { product: 'L918' })]), 'Z86:PT', 'X99:PT'), false],
      ['leverantör som mottagare i UNB', 'E31', edit(e31, 'NAD+MR+21660', 'NAD+MR+33388'), true],
      ['eget antal mätpunkter', 'E31', edit(e31, "QTY+136:-12'", "QTY+136:-12'CCI+++Z01:SVK:260'CAV+:::11'"), true],
      ['annan uppgift efter värdet', 'E31', edit(e31, "QTY+136:-12'", "QTY+136:-12'CCI+++E12::260'CAV+E17::260'"), false],
      ['antal efter värdet i S05', 'S05', edit(s05, "QTY+136:3'", "QTY+136:3'CCI+++Z01:SVK:260'CAV+:::11'"), false],
      ['annan elhandlare', 'E31', areaMessage('E31', 'P7', [e31Area('ONE', { supplier: '99999' })]), false],
      ['utan balansansvarig', 'E31', edit(e31, "NAD+DDK+77777:SVK:260'", ''), false],
      ['dubbel part', 'E31', edit(e31, "NAD+DDK+77777:SVK:260'", "NAD+DDK+77777:SVK:260'NAD+DDK+77778:SVK:260'"), false],
      ['status för andelstal', 'E31', edit(e31, "QTY+136:-12'", "QTY+136:-12'STS+8+E88::260'"), false],
      ['annan LIN', 'S05', edit(s05, 'LIN+++8716867000030', 'LIN+++8716867000016'), false],
      ['mätpunkt', 'S05', edit(s05, 'LOC+239', "LOC+172+735999260731000007::9'LOC+239"), false],
      ['reglerobjekt', 'S05', edit(s05, 'LOC+239', "LOC+175+OBJEKT::9'LOC+239"), false],
      ['utan område', 'S05', edit(s05, "LOC+239+TES:SVK:260'", ''), false], ['två områden', 'S05', edit(s05, 'LOC+239', "LOC+239+ABC:SVK:260'LOC+239"), false],
      ['område efter SEQ', 'S05', edit(edit(s05, "LOC+239+TES:SVK:260'", ''), "SEQ++1'", "SEQ++1'LOC+239+TES:SVK:260'"), false],
      ['annan enhet', 'S05', edit(s05, 'MEA+AAZ++KWH', 'MEA+AAZ++KWT'), false], ['utan enhet', 'S05', edit(s05, "MEA+AAZ++KWH'", ''), false],
      ['annan upplösning', 'S05', edit(s05, 'DTM+354:15:806', 'DTM+354:60:806'), false], ['fel månadsperiod', 'E31', edit(e31, '202610010000202611010000', '202610010000202612010000'), false],
      ['ett värde saknas', 'S05', edit(s05, "QTY+136:3'", ''), false], ['en kvart saknas', 'S05', edit(s05, '202610010030', '202610010045'), false],
      ['ojämn period', 'S05', edit(s05, '202610010000202610010030', '202610010005202610010035'), false],
      ['mängd i stället för pris', 'S05', edit(price, 'PRI+CAL:3', 'QTY+136:3'), false], ['annat mätvärdesslag', 'S05', edit(s05, 'QTY+136:3', 'QTY+220:3'), false],
      ['annan orsak', 'S05', edit(s05, 'STS+7++E44', 'STS+7++E43'), false], ['annan metod', 'S05', edit(s05, 'CAV+E02', 'CAV+E01'), false],
      ['utan metod', 'S05', edit(s05, "CCI+++E02::260'", ''), false], ['annan tidszon', 'S05', edit(s05, '?+0100:406', '?+0200:406'), false],
      ['annan roll i MKS', 'S05', edit(s05, 'MKS+23+E03', 'MKS+23+E02'), false], ['utan uppdateringstid', 'S05', edit(s05, "DTM+368:202611010130:203'", ''), false],
      ['avlästidpunkt', 'S05', edit(s05, "DTM+354:15:806'", "DTM+354:15:806'DTM+597:202610010000:203'"), false],
      ['E31-T', 'E31', areaMessage('E31', 'P12', [e31Area('ONE')], { app: '23-DDQ-E31-T' }), true],
      ['S03 med -T', 'S03', areaMessage('S03', 'P13', [listedArea('S03', 'ONE', 'L915')], { app: '23-DDQ-S03-T' }), false],
      ['utbyte med ett område', 'E31', edit(areaMessage('E31', 'P14', [e31Area('ONE', { product: 'K120Q' })]), "LOC+233+ABC:SVK:260'", ''), false],
      ['utbyte med samma område', 'E31', edit(areaMessage('E31', 'P15', [e31Area('ONE', { product: 'K120Q' })]), 'LOC+233+ABC', 'LOC+233+TES'), false],
      ['L920Q med fas för balansansvar', 'E31', areaMessage('E31', 'P16', [e31Area('ONE', { product: 'L920Q' })]), false],
      ['reservmarknad i MWh', 'S05', areaMessage('S05', 'P17', [listedArea('S05', 'ONE', 'S398', { unit: 'MWH' })]), true],
      ['reservmarknad med effekt i LIN', 'S05', areaMessage('S05', 'P18', [listedArea('S05', 'ONE', 'S398', { unit: 'KWT' })]), false],
      ['effekt som energi', 'S05', areaMessage('S05', 'P19', [listedArea('S05', 'ONE', 'S444', { unit: 'KWH' })]), false],
      ['reservmarknad utan BY', 'S05', edit(areaMessage('S05', 'P20', [listedArea('S05', 'ONE', 'S444')]), "NAD+BY+33333:SVK:260'", ''), false],
      ['tre priser', 'S05', edit(areaMessage('S05', 'P21', [listedArea('S05', 'ONE', '5032')]), "CUX+2:EUR'", "CUX+2:EUR'PRI+CAL:9'CUX+2:NOK'"), false],
      ['dygn i S05', 'S05', edit(s05, 'DTM+354:15:806', 'DTM+354:1:804'), false],
      ['två PIA', 'S05', edit(s05, 'DTM+324', "PIA+1+Z04:PC:SVK:260'DTM+324"), false],
    ]
    for (const [name, code, raw, expected] of cases) {
      const { found } = (await db.query<{ found: boolean }>(`select gridex_utilts_binding.settlement_area_identity_v1(gridex_utilts_binding.wire_tokens_v1($1),'ONE') is not null found`, [raw])).rows[0]
      expect([name, 'databas', found]).toEqual([name, 'databas', expected])
      expect([name, 'app', storableAreaTransactions(raw, code).has('ONE')]).toEqual([name, 'app', expected])
    }
    for (const { code, product, phase } of LISTED) {
      const raw = areaMessage(code, 'P30', [listedArea(code, 'ONE', product)], { phase })
      const { found } = (await db.query<{ found: boolean }>(`select gridex_utilts_binding.settlement_area_identity_v1(gridex_utilts_binding.wire_tokens_v1($1),'ONE') is not null found`, [raw])).rows[0]
      expect([product, found, storableAreaTransactions(raw, code).has('ONE')]).toEqual([product, true, true])
    }
    // The app names what is wrong when the database cannot store a series.
    const why = (raw: string, code: 'S05' | 'E31' = 'S05') => explainAreaSeries(raw, code, new Map([['ONE', 'unstorable']]))[0].reason
    const reserve = areaMessage('S05', 'P31', [listedArea('S05', 'ONE', 'S444')])
    expect([why(edit(reserve, 'LIN+++8716867000016', 'LIN+++8716867000030')), why(edit(reserve, "LIN+++8716867000016:::9'", '')), why(edit(s05, 'S05-S', 'S05-A06')),
      why(edit(s05, 'DTM+354:15:806', 'DTM+354:60:806')), why(edit(reserve, "NAD+BY+33333:SVK:260'", '')), why(edit(e31, 'Z06:OT', 'X99:OT'), 'E31'), why(edit(s05, 'MEA+AAZ++KWH', 'MEA+AAZ++KWT'))])
      .toEqual(['SERIES_LINE', 'SERIES_LINE', 'SERIES_PROCESS', 'SERIES_RESOLUTION', 'SERIES_PARTY', 'SERIES_UNKNOWN', 'SERIES_UNCLEAR'])
  })

  it('har samma produktlista i appen som i databasen', async () => {
    for (const row of UTILTS_TIME_SERIES_PRODUCTS) for (const code of ['S05', 'E31', 'S03']) {
      const series = row.tuple.join('+'), app = listedProduct(code, series), s05 = code === 'S05' ? listedS05Product(series) : null
      const [own] = (await db.query<{ product_code: string; process_type: string | null; product_line: string; parties: string | null }>(`select * from gridex_utilts_binding.area_product_v1($1,$2)`, [series, code])).rows
      expect({ code, product: own?.product_code }, series).toEqual({ code, product: app?.productCode })
      if (!app) continue
      if (s05) expect({ product: own.product_code, process: own.process_type, line: own.product_line }, series).toEqual(s05)
      expect(own.parties ? own.parties.split(',') : [], series).toEqual(app.identityFields.flatMap(field => ({ '262': ['DDK'], '510': ['DDQ'], '524': ['BY'], '525': ['SE'] } as Record<string, string[]>)[field] ?? []))
    }
  })

  it('kan inte köras direkt av inloggade eller av tjänsten', async () => {
    const { rows: open } = await db.query(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace, pg_roles r
      where n.nspname='gridex_utilts_binding' and p.proname in ('area_product_v1','s05_sender_registered_v1','area_owner_ids_v1','area_series_state_v1','settlement_area_identity_v1','settlement_area_item_matches_v1','s05_product_agreed_v1')
       and r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'execute')`)
    expect(open).toEqual([])
    const { rows: callers } = await db.query(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace, pg_roles r
      where n.nspname='public' and p.proname in ('gridex_read_utilts_area_series_v1','gridex_approve_utilts_area_series_v1')
       and r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'execute') order by 1`)
    expect(callers).toEqual(['gridex_approve_utilts_area_series_v1', 'gridex_read_utilts_area_series_v1'].map(proname => ({ proname, rolname: 'service_role' })))
    const { rows: tables } = await db.query(`select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role') and has_table_privilege(r.oid,'gridex_utilts_binding.area_series_approvals','select,insert,update,delete')`)
    expect(tables).toEqual([])
  })

  // The daily review reads every stored S03 and E31. The keys are the ones the database saves.
  it('ger bara månadens andelstal en frist i bevakningen, och ingen mottagen serie ett falskt ärende', async () => {
    const september = (transaction: string[]) => transaction.map(line => line.includes('202610010000202611010000') ? line.replace('202610010000202611010000', '202609010000202610010000') : line.replace(/2026100100(00|30|15)|202610010200/g, value => value.replace('20261001', '20260901')))
    const RULES: Record<string, [string, string]> = { L915: ['M11', 'consumption'], U915: ['M11', 'consumption'], L916: ['M11', 'loss'], U916: ['M11', 'loss'],
      L917: ['M12', 'consumption'], U917: ['M12', 'consumption'], L918: ['M12', 'loss'], U918: ['M12', 'loss'] }
    const stored: { name: string; id: string; company: string; expected: [string, string] | undefined }[] = []
    const cases = [...LISTED.filter(item => item.code !== 'S05').flatMap(item => [{ ...item, app: `23-DDQ-${item.code}-S`, company: A }, ...(item.code === 'E31' ? [{ ...item, app: '23-DDQ-E31-T', company: A }] : [])]),
      { code: 'E31' as const, product: 'L917', phase: undefined, app: '23-DDQ-E31-S', company: B }]
    expect(cases).toHaveLength(24 * 2 + 5 + 1)
    for (const { code, product, phase, app, company } of cases) {
      const source = await receive(code, [september(listedArea(code, 'ONE', product))], { app, phase, company }), [answer] = await save(source, await rows(source))
      expect(answer, `${product} ${app}`).toMatchObject({ disposition: 'accepted', versionState: 'current' })
      stored.push({ name: `${product} ${app} ${company.at(-1)}`, id: answer.seriesId, company, expected: app.endsWith('-T') ? undefined : RULES[product] })
    }
    expect(stored.filter(item => item.expected)).toHaveLength(9)
    expect(await runMeteringDeadlineReviews({ actorUserId: null, limit: 500, now: new Date('2026-11-08T04:00:00Z') })).toMatchObject({ failed: 0 })
    const found = (await db.query<{ subject_key: string; company_id: string; rule_id: string; status: string; outcome: Record<string, unknown> }>(
      `select subject_key, company_id, rule_id, status, outcome from public.ediel_rule_reviews where subject_type='meter_reading_series'`)).rows
    for (const { name, id, company, expected } of stored) {
      expect([name, found.filter(row => row.subject_key === id).map(row => [row.company_id, row.rule_id, row.status, row.outcome.category, row.outcome.result])])
        // S03 for September was due on 24 August and came in November. That is still recorded as late.
        .toEqual([name, expected ? [[company, expected[0], 'observed', expected[1], expected[0] === 'M11' ? 'late' : 'on_time']] : []])
    }
    // The others never wait in the queue, where they would hold back the rest.
    const queue = (await db.query<{ id: string }>(`select c->>'seriesId' id from public.gridex_metering_series_candidates_v1('2026-11-08T04:00:00Z',500) c`)).rows.map(row => row.id)
    expect(stored.filter(item => queue.includes(item.id)).map(item => item.name)).toEqual([])
    // A corrected monthly share needs the time of the preliminary calculation, as before. A corrected daily series does not.
    for (const [app, expected] of [['23-DDQ-E31-S', [['M13', 'preliminary_calculation_time_missing']]], ['23-DDQ-E31-T', []]] as const) {
      const source = await receive('E31', [september(listedArea('E31', 'CORR', 'L917', { quantity: '9', latest: '202611050000' }))], { app }), [answer] = await save(source, await rows(source))
      expect((await saved(source))[0], app).toMatchObject({ version_no: 2, supersedes_series_id: stored.find(item => item.name === `L917 ${app} 1`)!.id })
      await runMeteringDeadlineReviews({ actorUserId: null, limit: 500, now: new Date('2026-11-08T05:00:00Z') })
      expect((await db.query<{ rule_id: string; r: string }>(`select rule_id, outcome->>'result' r from public.ediel_rule_reviews where subject_key=$1`, [answer.seriesId])).rows.map(row => [row.rule_id, row.r]), app).toEqual(expected)
    }
  }, 120_000)
})
