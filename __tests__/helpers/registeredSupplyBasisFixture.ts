// Ett helt underlag för en ny leverans i två syntetiska bolag, på den riktiga databasen i PGlite:
// marknadsaktörer, handläggare, kundens signerade och arkiverade avtal och en punkt. Varje steg
// därefter (registrera, godkänna, läsa) går genom de riktiga databasfunktionerna med samma roll
// och inloggning som appen har. Alla namn, nummer och adresser är påhittade.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './forwardMigration'
import { pgliteServiceClient } from './pgliteServiceClient'
import { seedTwoTenants } from './twoTenantNativeSql'

export const MIGRATION = '20261226700000_registered_supply_basis.sql'
/** SV.07, NY.13: Z08H kräver att uppsägningen är en hävning och har svar på frågan om frånkoppling. */
/** Larmkön med bytets 24 timmar. Uppsägningarnas larm läggs ovanpå den. */
export const SWITCH_ALARM_MIGRATION = '20261226800000_switch_t24_from_messages.sql'
export const SAME_DAY_MIGRATION = '20261227100000_supplier_termination_same_day.sql'
const CLIENT_ORIGIN_MIGRATION = '20261231850000_termination_notice_task_client_origin.sql'
/** Klasserna för gallring är grunddata från tidigare migreringar och saknas i schemafångsten. Skyddet på avtal och på rättelsejournalen kräver dem. */
export async function loadRetentionCatalogs(db: PGlite): Promise<void> {
  for (const file of ['20261001012305_ediel_customer_record_class_retention.sql', '20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8').match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
}
const id = (n: number) => `26700000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const GRID = { ediel: '54321', actor: id(0x10), area: 'TES' }
export const OTHER_GRID = { ediel: '54322', actor: id(0x11), area: 'OVR' }
export const BRP = { ediel: '11111', actor: id(0x20) }
export const OTHER_BRP = { ediel: '22222', actor: id(0x21) }

export type Tenant = {
  company: string; registrar: string; reviewer: string; supplier: string; legalActor: string
  customer: string; site: string; point: string; contract: string; pointId: string; agreement: Buffer
}
const tenant = (n: number, supplier: string, pointId: string): Tenant => ({
  company: id(n), registrar: id(n + 1), reviewer: id(n + 2), supplier, legalActor: id(n + 3),
  customer: id(n + 4), site: id(n + 5), point: id(n + 6), contract: id(n + 7), pointId,
  agreement: Buffer.from(`%PDF-1.4 syntetiskt signerat avtal ${n}`),
})
export const A = tenant(0x1000, '40001', '735999888000000017')
export const B = tenant(0x2000, '40002', '735999888000000024')

const PERMISSIONS = [
  'communication.read', 'communication.write', 'communication.send', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write',
  'metering.read', 'metering.write', 'ediel.source.review', 'ediel.supply_rescission.review',
]
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export const base64 = (value: string | Buffer) => Buffer.from(value).toString('base64')

async function seedTenant(db: PGlite, t: Tenant) {
  await db.query(`insert into public.tenant_actor_identifiers(company_id, environment, actor_id, identifier_type, identifier_value, valid_from)
    values ($1, 'test', $2, 'EdielId', $3, now() - interval '1 year')`, [t.company, t.legalActor, t.supplier])
  await db.query(`insert into public.tenant_actor_roles(company_id, environment, actor_id, role_code, valid_from)
    values ($1, 'test', $2, 'electricity_supplier', now() - interval '1 year')`, [t.company, t.legalActor])
  await db.query(`insert into public.tenant_ediel_profiles(company_id, environment, market, is_enabled, valid_from)
    values ($1, 'test', 'electricity', true, now() - interval '1 year')`, [t.company])
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, personal_number) values ($1, $2, 'private', 'Syntetisk Kund', '199001011234')`, [t.customer, t.company])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id) values ($1, $2, $3)`, [t.site, t.company, t.customer])
  await db.query(`insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id, ediel_metering_point_id, meter_point_id, grid_owner_ediel_id, grid_area_code)
    values ($1, $2, $3, $4, $5, $5, $5, $6, $7)`, [t.point, t.company, t.customer, t.site, t.pointId, GRID.ediel, GRID.area])
  await seedContract(db, t)
}

/** Kundens signerade avtal med arkiverad PDF. */
export async function seedContract(db: PGlite, t: Tenant) {
  const document = sha256(t.agreement)
  const snapshot = JSON.stringify({ company_id: t.company, customer_id: t.customer, contract_id: t.contract })
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, site_id, metering_point_id, status, signed_at, contract_version, signed_version, document_sha256, signature_snapshot, signature_snapshot_sha256)
    values ($1, $2, $3, $4, $5, 'signed', now() - interval '1 day', 'v1', 'v1', $6, $7::jsonb, encode(sha256(convert_to(($7::jsonb)::text, 'UTF8')), 'hex'))`,
  [t.contract, t.company, t.customer, t.site, t.point, document, snapshot])
  const path = `${t.company}/${t.contract}.pdf`
  await db.query(`insert into public.customer_contract_documents(company_id, customer_contract_id, document_type, document_sha256, mime_type, storage_bucket, storage_path, verified_at)
    values ($1, $2, 'signed_contract_pdf', $3, 'application/pdf', 'customer-contract-documents', $4, now() - interval '1 day')`, [t.company, t.contract, document, path])
  await db.query(`insert into storage.objects(bucket_id, name) values ('customer-contract-documents', $1)`, [path])
}

/** Rätta, förnya och återkalla kunduppgifter, och intyga utdrag ur PDF. */
export const CORRECTION_MIGRATION = '20261230000000_correct_customer_sources.sql'
/** Kunduppgifter vars första dag inte är inne än. */
export const FUTURE_START_MIGRATION = '20261230500000_future_customer_declaration_start.sql'

/** Fyra användare: en som registrerar och en som granskar i vardera bolaget. */
export async function createRegisteredSupplyDatabase(withMigration = true, captureRef?: string): Promise<PGlite> {
  const db = await createFullCanonicalDatabase(captureRef)
  if (withMigration) {
    await applyForwardMigration(db, MIGRATION)
    await applyForwardMigration(db, SWITCH_ALARM_MIGRATION)
    await applyForwardMigration(db, SAME_DAY_MIGRATION)
    await applyForwardMigration(db, CLIENT_ORIGIN_MIGRATION)
    await applyForwardMigration(db, '20270120280000_customer_disconnection_response_day.sql')
    await applyForwardMigration(db, '20270120280001_customer_disconnection_silence.sql')
  }
  await seedTwoTenants(db, { companyA: A.company, companyB: B.company, adminA: A.registrar, adminB: B.registrar }, PERMISSIONS)
  await db.exec('set session_replication_role = replica')
  for (const t of [A, B]) {
    await db.query(`insert into auth.users(id, email_confirmed_at) values ($1, now())`, [t.reviewer])
    await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active')`, [t.reviewer])
    await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ($1, $2, 'admin', 'active', true, now())`, [t.company, t.reviewer])
    await db.query(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active)
      select $1, $2, p.id, p.key, 'allow', 'active', true from public.permissions p where p.key = any($3::text[])`, [t.reviewer, t.company, PERMISSIONS])
  }
  await db.query(`update public.companies set is_active = true where id = any($1::uuid[])`, [[A.company, B.company]])
  for (const [actor, role] of [[GRID, 'grid_owner'], [OTHER_GRID, 'grid_owner'], [BRP, 'balance_responsible'], [OTHER_BRP, 'balance_responsible']] as const) {
    await db.query(`insert into public.platform_market_actors(id, name, status, match_status) values ($1, $2, 'active', 'verified')`, [actor.actor, `Syntetisk aktör ${actor.ediel}`])
    await db.query(`insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) values ($1, 'EdielId', $2, true)`, [actor.actor, actor.ediel])
    await db.query(`insert into public.platform_actor_roles(actor_id, actor_role, is_active) values ($1, $2, true)`, [actor.actor, role])
  }
  // Raderna i kinds är grunddata från en tidigare migrering och finns inte i schemafångsten.
  await db.exec(`insert into gridex_contract_source_intake.kinds values
    ('masterdata_declaration', 'gridex_customer_masterdata', 'signed_declarations', 'signed_contract_customer_masterdata'),
    ('contract_requested_method', 'gridex_metering_method_changes', 'contract_request_declarations', 'signed_contract_requested_metering_method')`)
  // Rättelseprocessen vägrar rader i tabeller den inte har registrerat; registreringen är också grunddata.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  await loadRetentionCatalogs(db)
  for (const t of [A, B]) await seedTenant(db, t)
  await db.exec('set session_replication_role = origin')
  if (withMigration) for (const file of [CORRECTION_MIGRATION, FUTURE_START_MIGRATION]) await applyForwardMigration(db, file)
  await db.exec('alter role service_role with bypassrls')
  return db
}

export type Caller = 'service_role' | 'anon' | { user: string }
export type Outcome<T> = { data: T; error: null } | { data: null; error: { code: string; message: string } }

/** Kör en databasfunktion som appen gör. Ett fel backar bara det egna anropet, så ett prov kan gå vidare. */
export async function call<T = Record<string, unknown>>(db: PGlite, caller: Caller, name: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  const role = typeof caller === 'string' ? caller : 'authenticated'
  const claims = typeof caller === 'string' ? { role } : { role, sub: caller.user, aud: 'authenticated' }
  const keys = Object.keys(args)
  await db.exec('savepoint registered_call')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await db.exec(`set local role ${role}`)
    const values = keys.map(key => { const value = args[key]; return value !== null && typeof value === 'object' ? JSON.stringify(value) : value ?? null })
    const rows = (await db.query<{ result: T }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) as result`, values)).rows
    await db.exec('reset role')
    await db.exec('release savepoint registered_call')
    return { data: rows[0].result, error: null }
  } catch (error) {
    await db.exec('rollback to savepoint registered_call')
    await db.exec('reset role')
    const failure = error as { code?: string; message?: string }
    return { data: null, error: { code: failure.code ?? 'XX000', message: failure.message ?? String(error) } }
  }
}

export async function must<T>(outcome: Promise<Outcome<T>>): Promise<T> {
  const result = await outcome
  if (result.error) throw Error(`${result.error.code} ${result.error.message}`)
  return result.data
}

export const stockholmDay = (offset: number) => {
  const day = new Date(`${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Etc/GMT-1' }).format(new Date())}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + offset)
  return day.toISOString().slice(0, 10)
}
/** Dygnets början i Ediels marknadstid, UTC+1. */
export const marketMidnight = (day: string) => new Date(`${day}T00:00:00+01:00`).toISOString()

export type Registration = {
  environment: string; gridAreaCode: string; direction: string; dsoEdielId: string; brpEdielId: string; validFrom: string; validThrough: string | null
  sourceReference: string; sourceVersion: string; sourceMimeType: string; sourceBase64: string
}
export const registration = (changes: Partial<Registration> = {}): Registration => ({
  environment: 'test', gridAreaCode: GRID.area, direction: 'consumption', dsoEdielId: GRID.ediel, brpEdielId: BRP.ediel,
  validFrom: stockholmDay(-30), validThrough: null, sourceReference: 'Avtal om balansansvar 2026', sourceVersion: '1',
  sourceMimeType: 'text/plain', sourceBase64: base64('Syntetiskt avtal om balansansvar'), ...changes,
})

export type Registered = { status: string; registrationId: string; sourceSha256: string }
export const registerBrp = (db: PGlite, t: Tenant, changes: Partial<Registration> = {}, actor = t.registrar) =>
  call<Registered>(db, 'service_role', 'ediel_register_company_brp_v1', { p_company_id: t.company, p_actor_user_id: actor, p_registration: registration(changes) })
export const reviewBrp = (db: PGlite, t: Tenant, row: Registered, decision = 'approve', actor = t.reviewer) =>
  call<{ status: string; registryGroundId: string | null }>(db, 'service_role', 'ediel_review_company_brp_v1', {
    p_company_id: t.company, p_actor_user_id: actor, p_registration_id: row.registrationId, p_source_sha256: row.sourceSha256, p_decision: decision, p_reason: 'Syntetisk granskning' })
export async function approvedBrp(db: PGlite, t: Tenant, changes: Partial<Registration> = {}) {
  const row = await must(registerBrp(db, t, changes))
  return { ...row, ...await must(reviewBrp(db, t, row)) }
}

export type Archived = { artifactId: string; sourceHash: string; agreementHash: string; claimsHash: string; missing: string[] }
/** Registrerar en uppgift ur kundens avtal utan utfärdarkvitto. */
export const archiveContractSource = (db: PGlite, t: Tenant, kind: 'contract_requested_method' | 'masterdata_declaration', claims: Record<string, unknown>, changes: Record<string, unknown> = {}) =>
  call<Archived>(db, { user: t.registrar }, 'ediel_archive_contract_original_source_v1', {
    p_company_id: t.company, p_actor_user_id: t.registrar, p_contract_id: t.contract, p_environment: 'test', p_kind: kind,
    p_submission: { agreementBase64: base64(t.agreement), issuerKeyId: null, representationId: null, signatureHex: null,
      sourceBase64: base64(JSON.stringify({ format: 'ediel_contract_registered_source_v1', kind, environment: 'test', contractId: t.contract, agreementHash: sha256(t.agreement), claims, ...changes })) } })
export const reviewContractSource = (db: PGlite, t: Tenant, archived: Archived, actor = t.reviewer) =>
  call<{ status: string; missing?: string[]; sourceId?: string }>(db, { user: actor }, 'ediel_review_contract_original_source_v1', {
    p_company_id: t.company, p_actor_user_id: actor, p_artifact_id: archived.artifactId,
    p_review: { agreementHash: archived.agreementHash, claimsHash: archived.claimsHash, sourceHash: archived.sourceHash, decision: 'approve', reason: 'Syntetisk granskning' } })
export const methodClaims = { previousDeclarationId: null, requestedMethod: 'Z04', sourceReference: 'Avtal v1', sourceVersion: '1' }
export const masterdataClaims = {
  customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' },
  endUserMasterdata: { nameParts: ['Syntetisk Kund'], streetParts: ['Provgatan 1'], postalCode: '12345', city: 'Provstad', country: 'SE' },
  sourceReference: 'Avtal v1', sourceVersion: '1', validFrom: '2026-01-01T00:00:00+01:00', validTo: null,
}
export type FieldSource = { status: string; missing?: string[]; brpEdielId?: string; sourceKind?: string; registryGroundId?: string; direction?: string }
export const brpFieldSource = (db: PGlite, t: Tenant, day: string, changes: Record<string, unknown> = {}) =>
  call<FieldSource>(db, 'service_role', 'ediel_brp_field_source_v1', {
    p_company_id: t.company, p_contract_id: t.contract, p_actor_user_id: t.registrar, p_environment: 'test', p_customer_id: t.customer, p_site_id: t.site, p_point_id: t.point,
    p_at: marketMidnight(day), p_period_id: null, ...changes })

/** Bolagets återkallelse av en registrerad uppgift. En person räcker; den får bara stoppa. */
export const revokeBrp = (db: PGlite, t: Tenant, registrationId: string) =>
  must(call(db, 'service_role', 'ediel_revoke_company_brp_v1', { p_company_id: t.company, p_actor_user_id: t.registrar, p_registration_id: registrationId, p_reason: 'Avtalet är uppsagt' }))

/** Tabelläsningar i provets egen transaktion, en i taget. Sparpunkten tas tillbaka, så inget skrivs om inte provet begär det. */
function readBridge(db: () => PGlite, keep: () => boolean) {
  let last: Promise<unknown> = Promise.resolve()
  const transaction = (work: (tx: PGlite) => Promise<unknown>) => {
    const run = last.then(async () => {
      await db().exec('savepoint registered_read')
      let written = false
      try { const result = await work(db()); written = keep(); return result } finally { await db().exec(`${written ? 'reset role;' : 'rollback to savepoint registered_read;'} release savepoint registered_read`) }
    })
    last = run.catch(() => undefined)
    return run
  }
  return pgliteServiceClient(() => ({ transaction }) as unknown as PGlite)
}
/** supabaseService mot samma databas och samma transaktion som provet. Tabelläsningar bara när provet begär dem. */
export const serviceBridge = (db: () => PGlite, reads = false, writes = () => false) => ({
  rpc: async (name: string, args: Record<string, unknown>) => call<unknown>(db(), 'service_role', name, args),
  from: reads ? readBridge(db, writes).from : (table: string) => { throw Error(`oväntad tabelläsning ${table}`) },
})

/** En pågående leverans som en gång anmäldes med Z03. Kedjan bakåt till nätägarens svar är ersatt:
 * den prövas i proven för leveransens källa. Avtal, punkt, aktörer, regelpaket och period är riktiga rader. */
export async function seedRunningSupply(db: PGlite, t: Tenant, brp = BRP.ediel) {
  const period = id(0x5001), confirmation = id(0x5002), original = id(0x5003), rulePack = id(0x5004)
  const reply = `UNA:+.? 'UNB+UNOC:3+${GRID.ediel}:14+${t.supplier}:14+261001:1200+I2'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+REF+9'NAD+FR+${GRID.ediel}:160:SVK'NAD+DO+${t.supplier}:160:SVK'LIN+1++${t.pointId}:::9'UNT+6+M'UNZ+1+I2'`
  await db.exec('set local session_replication_role = replica')
  await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload) values
    ($1, $3, 'inbound', 'PRODAT', 'Z04', 'test', $4), ($2, $3, 'outbound', 'PRODAT', 'Z03', 'test', 'syntetiskt Z03')`, [confirmation, original, t.company, reply])
  await db.query(`insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, start_date, market_start_at, status, source_message_id)
    values ($1, $2, $3, $4, $5, '2026-06-01', '2026-06-01T00:00:00+01:00', 'active', $6)`, [period, t.company, t.customer, t.point, t.contract, confirmation])
  await db.query(`insert into gridex_received_sources.switch_brp_source_bindings(message_id, company_id, brp_ediel_id, source_basis, payload_hash) values ($1, $2, $3, '{}', $4)`, [original, t.company, brp, 'a'.repeat(64)])
  await db.query(`insert into public.ediel_rule_packs(id, market, family, guide_version, guide_revision, unh_association_code, valid_from, status, source_document, source_hash)
    values ($1, 'electricity', 'PRODAT', '26.A', '3', 'E2SE6A', '2026-01-01', 'active', 'syntetisk', $2)`, [rulePack, 'b'.repeat(64)])
  await db.query(`insert into public.ediel_rule_pack_sources(rule_pack_id, source_type, priority, title, source_hash) values ($1, 'technical_guide', 1, 'syntetisk', $2)`, [rulePack, 'b'.repeat(64)])
  for (const [code, subtype, direction] of [['Z08', 'H', 'outbound'], ['Z05', 'L', 'inbound']]) {
    await db.query(`insert into public.ediel_message_profiles(rule_pack_id, message_code, transaction_subtype, direction, business_process, profile_key, profile) values ($1, $2, $3, $4, 'supplier_switch', $5, '{}')`,
      [rulePack, code, subtype, direction, `PRODAT:${code}:${subtype}:26.A:r3`])
  }
  await db.exec('set local session_replication_role = origin')
  await db.exec(`create or replace function gridex_received_sources.supply_period_source_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz) returns jsonb language sql as
    $f$ select jsonb_build_object('qualified', true, 'originalMessageId', '${original}', 'originalPayloadHash', repeat('a', 64), 'legalActorId', '${t.legalActor}') where p_company_id = '${t.company}' $f$`)
  return { period, rulePack }
}

/** Hävningen så som bolagets egen registrering skriver den i avtalets händelser. */
export async function registerTermination(db: PGlite, t: Tenant, supplyEndOn: string, changes: Record<string, unknown> = {}, actor = t.registrar) {
  await db.exec('set local session_replication_role = replica')
  await db.query(`insert into public.customer_contract_events(company_id, customer_contract_id, customer_id, event_type, happened_at, actor_user_id, metadata)
    values ($1, $2, $3, 'supplier_termination_withdrawal', greatest(now() - interval '1 hour', date_trunc('day', now(), 'Europe/Stockholm')), $4, $5::jsonb)`,
  [t.company, t.contract, t.customer, actor, JSON.stringify({ termination_kind: 'rescission', disconnectionRequested: false, supplyEndOn, ground: 'Väsentligt kontraktsbrott', energyDirection: 'consumption', meteringPointId: t.point, ...changes })])
  await db.exec('set local session_replication_role = origin')
}

/** Samma registrering som handläggaren gör på avtalet: prövningen av omständigheten och därefter den riktiga databasfunktionen. */
export async function recordTermination(db: PGlite, t: Tenant, supplyEndOn: string | null, kind = 'rescission') {
  const ground = 'Väsentligt kontraktsbrott'
  await db.exec('set local session_replication_role = replica')
  await db.query(`insert into public.customer_disconnection_reviews(company_id, customer_id, contract_id, metering_point_id, matter, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution, decision, created_by)
    select $1, $2, $3, $4, $5, d.day + $7::int, d.day, 'syntetisk prövning', true, 'none', 'none', 'proceed', $6 from (select (now() at time zone 'Europe/Stockholm')::date as day) d`, [t.company, t.customer, t.contract, t.point, ground, t.registrar, kind === 'rescission' && supplyEndOn ? 1 + Math.round((Date.parse(supplyEndOn) - Date.parse(stockholmDay(0))) / 86_400_000) : 0])
  await db.exec('set local session_replication_role = origin')
  const { at, day } = (await db.query<{ at: string; day: string }>(`select now()::text as at, ((now() at time zone 'Europe/Stockholm')::date)::text as day`)).rows[0]
  return must(call<{ event: { id: string } }>(db, 'service_role', 'gridex_record_supplier_termination_withdrawal_v3', {
    p_company_id: t.company, p_customer_contract_id: t.contract, p_customer_id: t.customer, p_terminated_at: at, p_registered_at: at, p_due_at: at, p_rule_id: 'UPPSAGNING-ANMALAN-FRIST',
    p_edition_hash: 'a'.repeat(64), p_period_from: day, p_period_mode: 'logg', p_supply_end_on: supplyEndOn, p_note: null, p_ground: ground, p_actor_user_id: t.registrar,
    p_kind: kind, p_disconnection_requested: kind === 'rescission' ? false : null, p_disconnected_on: null, p_disconnection_source: null }))
}

/** En PDF med texten i en komprimerad ström, så som vanliga program skriver den, eller i klartext. */
export function pdf(text: string, compressed: boolean): Buffer {
  const content = Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`)
  const stream = compressed ? deflateSync(content) : content
  return Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length}${compressed ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), stream, Buffer.from('\nendstream\nendobj\n%%EOF\n')])
}

/** En enkel PDF med sidträd, så att antalet sidor går att läsa. Texten står i klartext på första sidan. */
export function pagedPdf(text: string, pages: number, extra = ''): Buffer {
  const kids = Array.from({ length: pages }, (_, n) => `${n + 3} 0 R`).join(' ')
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages} >>\nendobj\n${
    Array.from({ length: pages }, (_, n) => `${n + 3} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`).join('')}% ${text}\n${extra}%%EOF\n`)
}

export const ORIGINAL = 'Beslut om hävning. Avtalet hävs på grund av väsentligt kontraktsbrott.'
export type RescissionArtifact = { status: string; artifactId: string; sourceHash: string; scopeHash: string; missing: string[] }
export const archiveRescission = (db: PGlite, t: Tenant, supply: { period: string; rulePack: string }, supplyEndOn: string, issuerReceipt?: Record<string, unknown>, source: { bytesBase64?: string; mimeType?: string } = {}) => {
  const end = new Date(`${supplyEndOn}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 1)
  return call<RescissionArtifact>(db, { user: t.registrar }, 'ediel_archive_supply_rescission_v1', { p_company_id: t.company, p_actor_user_id: t.registrar, p_submission: {
    environment: 'test', supplyPeriodId: supply.period, rulePackId: supply.rulePack, effectiveAt: marketMidnight(end.toISOString().slice(0, 10)),
    source: { bytesBase64: base64(ORIGINAL), mimeType: 'text/plain', reference: 'Hävningsbeslut 1', version: '1', ...source }, ...(issuerReceipt ? { issuerReceipt } : {}) } })
}
export const reviewRescission = (db: PGlite, t: Tenant, artifact: RescissionArtifact, actor = t.reviewer, changes: Record<string, unknown> = {}) =>
  call<{ status: string; mandateId?: string; missing: string[] }>(db, { user: actor }, 'ediel_review_supply_rescission_v1', { p_company_id: t.company, p_actor_user_id: actor, p_artifact_id: artifact.artifactId,
    p_review: { sourceHash: artifact.sourceHash, scopeHash: artifact.scopeHash, decision: 'approve', reason: 'Syntetisk granskning', sourceClauseLocator: 'Första stycket', sourceClauseQuote: 'Avtalet hävs på grund av väsentligt kontraktsbrott.', ...changes } })
