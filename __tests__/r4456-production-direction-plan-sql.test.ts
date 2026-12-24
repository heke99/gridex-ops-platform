// r4456: NY.61, PM.14
// The whole path in the complete schema.sql: plan check, comparison with the original, the real onboarding writer and
// the saved rows. The protected source reader is a declared fixture port with its own tests.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

type Json = Record<string, unknown>
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), SOURCE = id(3), ACTOR = id(4), ASSESSMENT = id(5), CUSTOMER_B = id(7), CASE = id(8), FOREIGN_POINT = id(9)
const PRODUCTION = '735999100000000016', CONSUMPTION = '735999100000000023'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
let db: PGlite
const rows = async <T = Json>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
async function seed(sql: string, values: unknown[] = []) {
  await db.exec('SET session_replication_role=replica')
  await db.query(sql, values)
  await db.exec('SET session_replication_role=origin')
}

async function received() {
  const objects = [{ point: PRODUCTION, code: 'L635Q', reason: 'Z70', reference: CONSUMPTION, direction: 'production' }, { point: CONSUMPTION, code: 'L639Q', reason: 'Z22', reference: null, direction: 'consumption' }]
  const body = ['BGM+Z04+DOC+9', 'NAD+FR+12345:160:SVK', 'NAD+DO+54321:160:SVK', ...objects.flatMap(({ point, code, reason, reference }, index) => [`LIN+${index + 1}++${point}:::9`, 'CCI++Z13', `CAV+${reason}`,
    'CCI++Z14', `CAV+:::${code}`, 'RFF+Z05:TES', ...(reference ? [`RFF+Z07:${reference}`] : []), 'NAD+UD+5566778899:SE1:260++Synthetic Customer'])]
  const raw = ['UNB+UNOC:3+54321:14+12345:14+261018:1200+I++23-DDQ-PRODAT', 'UNH+M+PRODAT:D:97A:UN:E2SE6A', ...body, `UNT+${body.length + 2}+M`, 'UNZ+1+I'].join("'") + "'"
  const [{ tokens, parts }] = await rows<{ tokens: { tag: string; index: number }[]; parts: string[] }>('SELECT gridex_received_sources.closure_wire_tokens_v2($1) tokens,gridex_prodat_object_batch.raw_segments_v1($1) parts', [raw])
  const lines = tokens.filter(token => token.tag === 'LIN')
  const own = objects.map(({ point }, i) => ({ objectId: point, identityAgency: '9', messageReference: 'M', registers: [{ segmentIndex: lines[i].index, lineIndex: i, lineNumber: String(i + 1), registerPosition: 1, registerIndex: null }] }))
  await seed("INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload) VALUES($1,$2,'test','inbound','edifact','PRODAT','Z04',$3)", [SOURCE, A, raw])
  await seed("INSERT INTO gridex_received_sources.sources(source_message_id,company_id,environment,origin,raw_payload,payload_hash,message_code) VALUES($1,$2,'test','database_insert',$3,$4,'Z04')", [SOURCE, A, raw, hash(raw)])
  await seed("INSERT INTO gridex_received_sources.prodat_ignored_field_facets(canonical_assessment_id,company_id,environment,source_message_id,source_payload_hash,fields_text,fields_hash) VALUES($1,$2,'test',$3,$4,'[]',$5)", [ASSESSMENT, A, SOURCE, hash(raw), hash('[]')])
  await db.exec(`CREATE OR REPLACE FUNCTION gridex_received_sources.require_prodat_application_objects_v1(c uuid,source_id uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT $j$${JSON.stringify({ assessmentId: ASSESSMENT, sourcePayloadHash: hash(raw), objects: own })}$j$::jsonb $f$`)
  const decisions = objects.map(({ point }) => ({ meteringPointId: point, identityAgency: '9', mode: 'create_new_customer', selectedCustomerId: null, selectedSiteId: null, selectedMeteringPointId: null }))
  const commands: Json[] = []
  for (const [i, { point, reference, direction }] of objects.entries()) {
    const [{ scope }] = await rows<{ scope: string }>("SELECT gridex_prodat_object_batch.hash_v1(jsonb_build_array($1::text,'9')) scope", [point])
    const register = { meteringPointId: point, identityAgency: '9', lineSequenceNumber: String(i + 1), sourceOrder: i, registerIndex: null, annualConsumption: null,
      rawSegments: parts.slice(lines[i].index, tokens.find(token => token.index > lines[i].index && ['LIN', 'UNT'].includes(token.tag))!.index) }
    commands.push({ company_id: A, actor_user_id: ACTOR, channel: 'ediel_inbound', idempotency_key: `ediel_inbound:${CASE}:object:${scope}`, matching_policy: 'create_separate', update_existing: false,
      existing_customer_id: null, existing_site_id: null, existing_metering_point_id: null, customer: { full_name: 'Synthetic Customer', company_name: 'Synthetic Customer', customer_type: 'business' }, site: { facility_id: point, site_type: direction },
      metering_point: { meter_point_id: point, metering_point_id: point, measurement_type: direction, metering_type: direction, product_direction: direction, ediel_metering_point_id: point, grid_area_code: 'TES', grid_owner_ediel_id: '12345',
        ...(reference ? { consumption_point_reference: reference } : {}) },
      application: { source_record_type: 'ediel_inbound_case', source_record_id: `${CASE}:object:${scope}`, status: 'committed',
        payload_snapshot: { edielMessageId: SOURCE, mode: 'create_new_customer', prodatRegisters: [register], prodatObjects: [{ meteringPointId: point, identityAgency: '9', registers: [register] }] } } })
  }
  const check = async (used: Json[]) => {
    const [{ command, fingerprint }] = await rows<{ command: string; fingerprint: string }>('SELECT gridex_prodat_object_batch.hash_v1($1) command,gridex_prodat_object_batch.hash_v1(jsonb_build_array($2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb)) fingerprint',
      [JSON.stringify(used), A, CASE, SOURCE, hash(raw), JSON.stringify(decisions)])
    return db.query(`SELECT gridex_prodat_object_batch.require_plan_v1(jsonb_populate_record(NULL::public.ediel_inbound_cases,$1),$2,$3,$4)`, [{ id: CASE, company_id: A, ediel_message_id: SOURCE },
      { version: 1, revision: 1, originalActorId: ACTOR, sourceHash: hash(raw), decisions, commands: used, receipts: [], commandHash: command, fingerprint },
      { sourcePayloadHash: hash(raw), sourceMessage: { id: SOURCE, company_id: A, raw_payload: raw }, applicationValidation: { objects: own } }, ACTOR])
  }
  return { commands, check }
}
// A supply ground approved before the migration: customer, signed contract, metering point, grid owner and agreement.
const G = { contract: id(60), customer: id(61), site: id(62), point: id(63), owner: id(64), legal: id(65), network: id(66), agreement: id(67), document: id(68) }
const groundScope = async () => (await rows<{ s: Json | null }>('SELECT gridex_regulated_supply.scope_v1($1,$2) s', [A, { environment: 'test', kind: 'assigned_supply', contractId: G.contract, meteringPointId: G.point,
  identityAgency: '9', bilateralAgreementId: G.agreement, startAt: '2026-06-01T00:00:00Z', consumptionSupplyPeriodId: null }]))[0].s
async function seedGround() {
  const snapshot = { company_id: A, customer_id: G.customer, contract_id: G.contract }
  await seed('INSERT INTO public.customers(id,company_id,customer_number,personal_number) VALUES($1,$2,$3,$4)', [G.customer, A, 'G1', '191212121212'])
  await seed("INSERT INTO public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,is_active) VALUES($1,$2,'Synthetic grid','SYN','12345','test',true)", [G.owner, A])
  await seed('INSERT INTO public.customer_sites(id,company_id,customer_id,grid_owner_id) VALUES($1,$2,$3,$4)', [G.site, A, G.customer, G.owner])
  await seed(`INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,ediel_metering_point_id,grid_area_code,grid_owner_ediel_id,product_direction) VALUES($1,$2,$3,$4,$5,$5,$5,'TES','12345','consumption')`, [G.point, A, G.customer, G.site, '735999100000000092'])
  await seed(`INSERT INTO public.customer_contracts(id,company_id,customer_id,metering_point_id,status,signed_at,signed_version,contract_version,signature_snapshot,signature_snapshot_sha256,document_sha256)
    VALUES($1,$2,$3,$4,'signed','2026-05-01',1,1,$5::jsonb,encode(sha256(convert_to($5::jsonb::text,'UTF8')),'hex'),repeat('d',64))`, [G.contract, A, G.customer, G.point, JSON.stringify(snapshot)])
  await seed("INSERT INTO public.customer_contract_documents(id,company_id,customer_contract_id,document_type,document_sha256,verified_at) VALUES($1,$2,$3,'signed_contract_pdf',repeat('d',64),'2026-05-01')", [G.document, A, G.contract])
  await seed("INSERT INTO public.tenant_actor_identifiers(company_id,actor_id,environment,identifier_type,identifier_value,valid_from) VALUES($1,$2,'test','EdielId','54321','2026-01-01')", [A, G.legal])
  await seed("INSERT INTO public.tenant_actor_roles(company_id,actor_id,environment,role_code,valid_from) VALUES($1,$2,'test','electricity_supplier','2026-01-01')", [A, G.legal])
  await seed("INSERT INTO public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) VALUES($1,'test','electricity',true,'2026-01-01')", [A])
  await seed("INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) VALUES($1,'EdielId','12345',true)", [G.network])
  await seed("INSERT INTO public.tenant_bilateral_agreements(id,company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,source_reference) VALUES($1,$2,'test',$3,'PRODAT:Z04:A','{}',true,'2026-01-01','SYNTHETIC')", [G.agreement, A, G.network])
}
let approvedScope: Json | null
const point = (company: string, external: string) => rows(`SELECT id,company_id,customer_id,product_direction,measurement_type,metering_type,ediel_metering_point_id,grid_area_code,grid_owner_ediel_id,ediel_reference,consumption_point_reference,consumption_metering_point_id
  FROM public.metering_points WHERE company_id=$1 AND meter_point_id=$2`, [company, external])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Register rows that triggers look up are filled by migrations, not by the schema capture.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql', '20261001015945_ediel_process_journal_class_retention.sql', '20261001012305_ediel_customer_record_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await seed("INSERT INTO auth.users(id,email) VALUES($1,'staff@example.test')", [ACTOR])
  for (const [company, name] of [[A, 'Alfa'], [B, 'Beta']]) await seed("INSERT INTO public.companies(id,name,status,is_active) VALUES($1,$2,'active',true)", [company, name])
  await seedGround()
  approvedScope = await groundScope()
  await applyForwardMigration(db, '20261229000000_ediel_production_direction_and_consumption_link')
}, 180_000)
afterAll(() => db?.close())
beforeEach(async () => { await db.exec('BEGIN') })
const rollback = async (run: () => Promise<void>) => { try { await run() } finally { await db.exec('ROLLBACK') } }

describe('a received Z04D with product code L635Q, all the way to the saved row', () => {
  it('passes the plan check and saves the direction, the own id, the network facts and the link', () => rollback(async () => {
    const { commands, check } = await received()
    await check(commands)
    await db.exec(`SELECT set_config('request.jwt.claims','{"role":"service_role"}',true)`)
    for (const command of commands) expect((await rows<{ r: Json }>('SELECT public.gridex_onboard_customer_graph($1) r', [command]))[0].r).toMatchObject({ ok: true })
    const [consumption] = await point(A, CONSUMPTION), [production] = await point(A, PRODUCTION)
    expect(production).toMatchObject({ product_direction: 'production', measurement_type: 'production', metering_type: 'production', ediel_metering_point_id: PRODUCTION, grid_area_code: 'TES', grid_owner_ediel_id: '12345',
      ediel_reference: null, consumption_point_reference: CONSUMPTION, consumption_metering_point_id: consumption.id })
    expect(consumption).toMatchObject({ product_direction: 'consumption', measurement_type: 'consumption', ediel_metering_point_id: CONSUMPTION, consumption_point_reference: null, consumption_metering_point_id: null })
    expect(await rows('SELECT facility_id,site_type FROM public.customer_sites WHERE facility_id IS NOT NULL ORDER BY facility_id')).toEqual([{ facility_id: PRODUCTION, site_type: 'production' }, { facility_id: CONSUMPTION, site_type: 'consumption' }])
  }), 60_000)

  it.each<[string, Json]>([['another grid area', { grid_area_code: 'XXX' }], ['another consumption facility', { consumption_point_reference: '735999100000000047' }], ["another company's point as the link", { consumption_metering_point_id: FOREIGN_POINT }]])('refuses %s in the plan', (_name, change) => rollback(async () => {
    await seed('INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id) VALUES($1,$2,$3,$3,$4,$4)', [FOREIGN_POINT, B, CUSTOMER_B, CONSUMPTION])
    const { commands, check } = await received()
    await expect(check([{ ...commands[0], metering_point: { ...commands[0].metering_point as Json, ...change } }, commands[1]])).rejects.toThrow(/prodat_object_batch_(wire_meter_required|meter_field_not_source_bound)/)
  }))

  it("never links to company B's consumption point with the same id", () => rollback(async () => {
    await seed('INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id) VALUES($1,$2,$3,$3,$4,$4)', [FOREIGN_POINT, B, CUSTOMER_B, CONSUMPTION])
    const { commands, check } = await received(); await check(commands)
    await db.exec(`SELECT set_config('request.jwt.claims','{"role":"service_role"}',true)`)
    await rows('SELECT public.gridex_onboard_customer_graph($1) r', [commands[0]])
    expect((await point(A, PRODUCTION))[0]).toMatchObject({ consumption_point_reference: CONSUMPTION, consumption_metering_point_id: null })
    expect((await point(B, CONSUMPTION))[0]).toMatchObject({ id: FOREIGN_POINT, consumption_metering_point_id: null })
  }))
})

describe('a supply ground approved before the migration', () => {
  it('stays current: the new columns are outside its scope, any other change to the point is not', () => rollback(async () => {
    expect(approvedScope).toMatchObject({ meteringPointId: G.point, contractId: G.contract, kind: 'assigned_supply' })
    expect(await groundScope()).toEqual(approvedScope)
    await db.query('UPDATE public.metering_points SET consumption_point_reference=$1 WHERE id=$2', [CONSUMPTION, G.point])
    expect(await groundScope()).toEqual(approvedScope)
    await db.query("UPDATE public.metering_points SET price_area_code='SE4' WHERE id=$1", [G.point])
    expect((await groundScope())?.pointHash).not.toBe(approvedScope?.pointHash)
  }))
})
