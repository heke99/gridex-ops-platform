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
import { unexpectedReceivedProducts, listedS05Product } from '@/lib/ediel/utilts/receivedProductReview'
import { storableAreaTransactions } from '@/lib/ediel/utilts/settlementAreaIdentity'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { areaMessage, e31Area, s05Area } from './helpers/omradesserieMeddelande'
import { retainDeclaredUtiltsReceipt } from './helpers/utiltsCanonicalOwnerIo'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { s01L359AggregateWire } from '../scripts/helpers/utiltsS01AggregateFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))

const MIGRATION = '20261230300000_ediel_settlement_area_series.sql'
const A = '10000000-0000-4000-8000-000000000001', B = '10000000-0000-4000-8000-000000000002'
const USER = '70000000-0000-4000-8000-000000000001', BRP = '50000000-0000-4000-8000-000000000001'
const GUIDE = 'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2'
const UNSUPPORTED = /utilts_consumption_identity_unsupported/, MISSING = /utilts_settlement_area_agreement_missing/
let db: PGlite, ordinal = 0
type Answer = { transactionId: string; disposition: string; persistenceStatus: string; seriesId: string; idempotentReplay?: boolean; versionState?: string }
type Received = { id: string; company: string; code: string; raw: string; row: EdielMessageRow }
const POINT = { customer: '30000000-0000-4000-8000-000000000001', site: '30000000-0000-4000-8000-000000000002', point: '30000000-0000-4000-8000-000000000003', grid: '30000000-0000-4000-8000-000000000004' }

async function receive(code: 'S05' | 'E31', transactions: string[][], options: Parameters<typeof areaMessage>[3] & { company?: string; customer?: string } = {}): Promise<Received> {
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
    message_received_at: code === 'E66' ? '2026-10-01T20:00:00Z' : '2026-11-07T15:10:00Z', customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: code === 'E31' ? POINT.grid : null, sender_ediel_id: '91100', receiver_ediel_id: '21660' } as EdielMessageRow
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
      insert into auth.users(id,email) values('${USER}','r4456-2-22@example.invalid');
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

  it.each([['5031', 'S05', s05Area('ONE', '5031'), '60'], ['M346Q', 'S05', s05Area('ONE', 'M346Q'), '15'], ['L917', 'E31', e31Area('ONE'), '1'],
    ['L918', 'E31', e31Area('ONE', { product: 'L918' }), '1']] as const)(
    '%s sparas ensam för området och svaret är detsamma vid omkörning', async (_name, code, transaction, resolution) => {
      const source = await receive(code, [transaction]), items = await rows(source)
      const [first] = await save(source, items)
      expect(first).toMatchObject({ transactionId: 'ONE', disposition: 'accepted', persistenceStatus: 'persisted', versionState: 'current' })
      const [series] = await saved(source)
      expect(series).toMatchObject({ company_id: A, grid_area_id: 'TES', metering_point_id: null, external_metering_point_id: null, attributed_customer_id: null, resolution, unit: 'KWH', series_kind: 'aggregate' })
      expect((await save(source, items))[0]).toMatchObject({ seriesId: first.seriesId, idempotentReplay: true })
      expect(await saved(source)).toHaveLength(1)
      expect((await db.query(`select 1 from public.metering_values where company_id=$1`, [A])).rows).toEqual([])
      expect((await db.query(`select 1 from public.billing_underlays where company_id=$1`, [A])).rows).toEqual([])
    })

  it('håller den okända serien, sparar den kända och godkänner den okända när avtalet har lagts in', async () => {
    const source = await receive('S05', [s05Area('KNOWN', 'M346Q', '5', '202611010145'), s05Area('UNKNOWN', 'L562Q')])
    await db.query(`delete from public.tenant_bilateral_agreements`)
    await expect(save(source, await rows(source))).rejects.toThrow(MISSING)
    expect(await answers(source)).toEqual([])
    await save(source, await rows(source, ['UNKNOWN']))
    expect(await answers(source)).toEqual([{ t: 'KNOWN', d: 'accepted' }, { t: 'UNKNOWN', d: 'internal_review' }])
    expect((await saved(source)).map(row => row.source_transaction_reference)).toEqual(['KNOWN'])
    await agree(A, ['L562Q'])
    await save(source, await rows(source))
    expect(await answers(source)).toEqual([{ t: 'KNOWN', d: 'accepted' }, { t: 'UNKNOWN', d: 'accepted' }])
    // A saved answer stays when the agreement ends.
    await db.query(`delete from public.tenant_bilateral_agreements`)
    expect(await save(source, await rows(source))).toEqual([expect.objectContaining({ idempotentReplay: true }), expect.objectContaining({ idempotentReplay: true })])
  })

  it('läser avtalet i det egna bolaget, i rätt miljö och bara när det gäller', async () => {
    const source = await receive('S05', [s05Area('ONE', 'L359')]), items = await rows(source)
    for (const wrong of [() => agree(B, ['L359']), () => agree(A, ['L562Q']), () => agree(A, ['L359'], { enabled: false }),
      () => agree(A, ['L359'], { until: '2026-11-07T15:10:00Z' }), () => agree(A, ['L359'], { environment: 'production' }),
      () => agree(A, ['L359'], { counterparty: USER })]) {
      await wrong()
      await expect(save(source, items)).rejects.toThrow(MISSING)
      await db.query(`delete from public.tenant_bilateral_agreements`)
    }
    await agree(A, ['L359'])
    expect((await save(source, items))[0]).toMatchObject({ persistenceStatus: 'persisted' })
    const outside = await receive('S05', [s05Area('ONE', 'OKAND')])
    await agree(A, ['Z04+X99+Z02+Z58+Z05'])
    expect((await save(outside, await rows(outside)))[0]).toMatchObject({ persistenceStatus: 'persisted' })
    const own = await receive('S05', [s05Area('ONE', 'L562Q')], { app: '23-DDQ-S05-A08' })
    await agree(A, ['L562Q'])
    expect((await save(own, await rows(own)))[0]).toMatchObject({ persistenceStatus: 'persisted' })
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
    const source = await receive('E31', [e31Area('BRP1', { latest: '202611020000' }), e31Area('BRP2', { balance: '88888', latest: '202611020000' })])
    await save(source, await rows(source))
    expect((await saved(source)).map(row => [row.source_transaction_reference, row.is_current])).toEqual([['BRP1', true], ['BRP2', true]])
    const newer = await receive('E31', [e31Area('BRP1N', { latest: '202611030000', quantity: '-14' })])
    await save(newer, await rows(newer))
    expect((await saved(source)).map(row => [row.source_transaction_reference, row.is_current])).toEqual([['BRP1', false], ['BRP2', true]])
    expect((await saved(newer))[0]).toMatchObject({ is_current: true, supersedes_series_id: (await saved(source))[0].id })
  })

  it('har samma regel i appen som i databasen', async () => {
    const s05 = areaMessage('S05', 'P1', [s05Area('ONE', 'M346Q')]), price = areaMessage('S05', 'P2', [s05Area('ONE', '5031')]), e31 = areaMessage('E31', 'P3', [e31Area('ONE')])
    const cases: [string, 'S05' | 'E31', string, boolean][] = [
      ['M346Q', 'S05', s05, true], ['5031', 'S05', price, true], ['L917', 'E31', e31, true],
      ['egen process', 'S05', areaMessage('S05', 'P4', [s05Area('ONE', 'M346Q')], { app: '23-DDQ-S05-A05' }), true],
      ['fel process', 'S05', areaMessage('S05', 'P5', [s05Area('ONE', 'M346Q')], { app: '23-DDQ-S05-A06' }), false],
      ['L918', 'E31', areaMessage('E31', 'P6', [e31Area('ONE', { product: 'L918' })]), true],
      ['L918 med balansansvarig', 'E31', edit(areaMessage('E31', 'P9', [e31Area('ONE', { product: 'L918' })]), 'NAD+DDQ+21660:SVK:260', "NAD+DDQ+21660:SVK:260'NAD+DDK+77777:SVK:260"), false],
      ['U917 till eSett', 'E31', areaMessage('E31', 'P10', [e31Area('ONE', { product: 'U917' })]), false],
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
      ['två PIA', 'S05', edit(s05, 'DTM+324', "PIA+1+Z04:PC:SVK:260'DTM+324"), false],
    ]
    for (const [name, code, raw, expected] of cases) {
      const { found } = (await db.query<{ found: boolean }>(`select gridex_utilts_binding.settlement_area_identity_v1(gridex_utilts_binding.wire_tokens_v1($1),'ONE') is not null found`, [raw])).rows[0]
      expect([name, 'databas', found]).toEqual([name, 'databas', expected])
      expect([name, 'app', storableAreaTransactions(raw, code).has('ONE')]).toEqual([name, 'app', expected])
    }
    // Every agreed series the app can approve is one the database can compare with the agreement.
    expect(unexpectedReceivedProducts(areaMessage('S05', 'P8', [s05Area('ONE', 'L359')]), 'S05')).toHaveLength(1)
  })

  it('har samma produktlista i appen som i databasen', async () => {
    for (const row of UTILTS_TIME_SERIES_PRODUCTS) {
      const series = row.tuple.join('+'), app = listedS05Product(series)
      const [own] = (await db.query<{ product_code: string; process_type: string | null; product_line: string | null }>(`select * from gridex_utilts_binding.s05_area_product_v1($1)`, [series])).rows
      // Only the settlement series are S05. The rest have no row here and no S05 product in the app.
      if (row.messageCode === 'S01') expect({ product: own?.product_code, process: own?.process_type, line: own?.product_line }, series).toEqual(app)
      else expect({ own: own?.product_code, app: app?.product }, series).toEqual({ own: app?.product, app: own?.product_code })
    }
  })

  it('kan inte köras direkt av inloggade eller av tjänsten', async () => {
    const { rows: open } = await db.query(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace, pg_roles r
      where n.nspname='gridex_utilts_binding' and p.proname in ('s05_area_product_v1','settlement_area_identity_v1','settlement_area_item_matches_v1','s05_product_agreed_v1')
       and r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'execute')`)
    expect(open).toEqual([])
  })
})
