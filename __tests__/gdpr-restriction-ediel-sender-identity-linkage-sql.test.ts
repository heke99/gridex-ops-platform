// finding: GDPR-RESTRICT-08 granskning B1/N1 (PR #1285), framåtmigration 20261203120000
// B1: avsändaren i art. 18.2-grinden måste vara meddelandebolagets egen aktiva Ediel-identitet
//     (ediel_actor_settings, samma miljö) och en verifierad Ediel-identifierare för just den aktören.
// N1: ett Ediel-meddelande utan customer_id kontrolleras mot kunden det är länkat till (anläggning,
//     anläggningsplats, bytesärende); tvetydig länk stoppar sändningen (fail closed).
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT,
  RESTRICTION_PERMISSION, asServiceRole, createGdprDatabase, migration, schemaFunction,
} from './helpers/gdprErasureDatabase'
import { followupSection } from './helpers/restrictionDueDateFollowupSections'

const id = (n: number) => `3a000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), handler = id(3)
const eva = id(10), olle = id(11)
const meteringPoint = id(40), poaDocument = id(41), site = id(42), evaSite = id(43)
const escoActor = id(50), gridActor = id(51), supplierActor = id(52)
const GRID = '7359991000001', SUPPLIER = '7359992000001', ESCO = '7359993000001'
const PAYLOAD = `UNH+1+PRODAT:D:97A:UN:E5SE1B'BGM+Z13'NAD+FR+${ESCO}'NAD+DO+${GRID}'LIN+1'UNT+5+1'`

let db: PGlite
let seq = 100

async function step<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

async function call<T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  const { rows } = await step<{ result: T }>(`select public.${fn}(${params}) as result`, args)
  return rows[0].result
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

async function restrict(customerId: string) {
  return (await call<{ restrictionId: string }>('gridex_apply_customer_processing_restriction_v1', company, customerId, handler, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested',
    reason: 'Kunden bestrider att adressen och förbrukningen är korrekta.', categories: ['identity_master'],
    operations: ['ediel_outbound'], reassessmentResponsible: handler, reassessmentDue: inDays(30),
  })).restrictionId
}

const restricted = (itemId: string) => call<boolean>('gridex_outbound_item_processing_restricted_v1', company, 'ediel_outbox', itemId)

async function sendAttempt(itemId: string): Promise<'held' | 'sent'> {
  if (await restricted(itemId)) {
    await step(`update public.ediel_outbox set status = 'blocked_tenant_state', blocked_reason = 'customer_processing_restricted',
      blocked_at = now() where id = $1`, [itemId])
    return 'held'
  }
  await step(`update public.ediel_outbox set status = 'sent', sent_at = now() where id = $1`, [itemId])
  return 'sent'
}

async function permission() {
  const permissionId = id(seq++)
  await db.query(`insert into public.metering_permissions(id, company_id, customer_id, metering_point_id, grid_owner_ediel_id,
      authorization_document_id, status) values ($1, $2, $3, $4, $5, $6, 'z13_ready')`,
  [permissionId, company, eva, meteringPoint, GRID, poaDocument])
  return permissionId
}

type Row = { sender?: string; unbSender?: string | null; customerId?: string | null; operationId?: string | null;
  meteringPointId?: string | null; siteId?: string | null }
async function edielRow(input: Row = {}) {
  const messageId = id(seq++), outboxId = id(seq++)
  await db.query(`insert into public.ediel_messages(id, company_id, customer_id, direction, message_family, message_code,
      sender_ediel_id, unb_sender_id, receiver_ediel_id, environment, raw_payload, operation_id, metering_point_id, site_id)
    values($1, $2, $3, 'outbound', 'PRODAT', 'Z13', $4, $5, $6, 'test', $7, $8, $9, $10)`,
  [messageId, company, input.customerId === undefined ? eva : input.customerId, input.sender ?? ESCO, input.unbSender ?? null, GRID,
    PAYLOAD, input.operationId ?? null, input.meteringPointId === undefined ? meteringPoint : input.meteringPointId, input.siteId ?? null])
  await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key, environment, receiver_ediel_id, immutable_payload_hash)
    values($1, $2, $3, 'queued', $4, 'test', $5, 'sha256:v1')`, [outboxId, company, messageId, `lk-${outboxId}`, GRID])
  return outboxId
}

const caseOf = async (outboxId: string) => (await db.query<{ id: string; customer_id: string }>(
  'select id, customer_id from public.customer_restriction_ediel_cases where ediel_outbox_id = $1', [outboxId])).rows[0]
const exception = {
  ground: 'legal_claims', messageType: 'PRODAT:Z13', recipientActor: GRID,
  marketRule: 'Elmarknadshandboken 26A: Z13 begäran om tillgång till mätvärden',
  reason: 'Energitjänsteföretaget behöver mätvärden enligt kundens fullmakt för att fullgöra tjänsteavtalet.',
  evidenceReference: 'Fullmakt F-12',
}
const approve = (caseId: string) => call<{ released: boolean }>('gridex_approve_ediel_restriction_exception_v1', company, caseId, handler, exception)

async function heldZ13(input: Row = {}) {
  const outboxId = await edielRow({ operationId: await permission(), ...input })
  await restrict(eva)
  expect(await sendAttempt(outboxId)).toBe('held')
  return { outboxId, caseId: (await caseOf(outboxId)).id }
}

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, RESTRICTION_COMMANDS_PERMISSION],
    beforeTables: `create schema if not exists extensions;
      create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode(md5(random()::text), 'hex') $$;
      ${schemaFunction('gridex_normalize_metering_point_id')}`,
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs',
      'webhook_subscriptions', 'webhook_deliveries', 'domain_events', 'billing_export_runs', 'billing_export_run_items',
      'supplier_switch_requests', 'ediel_message_semantics', 'metering_permissions', 'metering_points',
      'platform_actor_identifiers', 'ediel_actor_settings'],
    afterTables: `create table public.billing_export_readiness_v(company_id uuid, billing_underlay_id uuid, is_exportable boolean);
      create table public.customer_contract_lifecycle_readiness_v(company_id uuid, customer_id uuid, customer_site_id uuid,
        customer_contract_id uuid, switch_ready boolean);
      create table public.actor_readiness_status(platform_market_actor_id uuid, ediel_id text, has_grid_owner_role boolean,
        has_supplier_role boolean, can_use_for_prodat boolean, can_use_for_utilts boolean, roles text[]);`,
  })
  for (const file of ['20261203020080_customer_restriction_outbound_holds.sql', '20261203020085_webhook_event_processing_classification.sql',
    '20261203020087_webhook_event_recipient_field_allowlist.sql', '20261203020090_customer_restriction_ediel_message_exceptions.sql',
    '20261203020095_customer_restriction_ediel_sender_consent_contacts.sql']) await db.exec(migration(file))
  if (process.env.RESTRICTION_FOLLOWUP_BASELINE !== '1') {
    await db.exec(followupSection('N1') + followupSection('B1'))
    // Rerun: every body is already at its post-image, so nothing changes.
    await db.exec(followupSection('N1') + followupSection('B1'))
  }
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.permissions(key, is_active) values ('customers.restriction.execute', true) on conflict (key) do nothing`)
  await db.query(`insert into public.test_actor_grants values ($1, $2, 'customers.restriction.execute')`, [handler, company])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, number] of [[eva, 'F-1'], [olle, 'F-2']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
      values($1, $2, $3, 'Kund', 'Kund', 'private', 'active')`, [customerId, company, number])
  }
  // Evas mätpunkt ligger på hennes egen anläggning och har sitt mätpunkts-ID; Olles anläggning är en annan.
  await db.query('insert into public.customer_sites(id, company_id, customer_id) values ($1, $2, $3), ($4, $2, $5)', [site, company, olle, evaSite, eva])
  await db.query(`insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id)
    values ($1, $2, $3, $4, '735999100000000040')`, [meteringPoint, company, eva, evaSite])
  await db.query(`insert into public.actor_readiness_status values
    ($1, $4, true, false, true, true, array['grid_owner']), ($2, $5, false, true, true, true, array['electricity_supplier']),
    ($3, $6, false, false, true, true, array['energy_service_company'])`, [gridActor, supplierActor, escoActor, GRID, SUPPLIER, ESCO])
  await db.query(`insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) values
    ($1, 'EdielId', $4, true), ($2, 'EdielId', $5, true), ($3, 'EdielId', $6, true)`, [gridActor, supplierActor, escoActor, GRID, SUPPLIER, ESCO])
  await db.query(`insert into public.ediel_actor_settings(company_id, actor_name, actor_ediel_id, actor_role, environment) values
    ($1, 'A ESCO', $2, 'esco', 'test')`, [company, ESCO])
  await db.query(`insert into public.ediel_message_semantics(message_family, message_code, subtype, direction, sender_role, receiver_role, business_process)
    values ('PRODAT', 'Z13', null, 'outbound', 'esco', 'netowner', 'metering_access')`)
})
afterEach(async () => { await db.exec('rollback') })

describe('B1: avsändaren är bolagets egen verifierade Ediel-identitet', () => {
  it('bolagets egen aktiva och verifierade ESCO-identitet godkänns', async () => {
    const { outboxId, caseId } = await heldZ13()
    expect(await approve(caseId)).toMatchObject({ released: true })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it.each([
    ['ett annat bolags identitet', `update public.ediel_actor_settings set company_id = '${otherCompany}'`],
    ['en inaktiv identitet', 'update public.ediel_actor_settings set is_active = false'],
    ['en identitet för en annan miljö', `update public.ediel_actor_settings set environment = 'production'`],
    ['en identitet som har upphört', `update public.ediel_actor_settings set valid_to = current_date - 1`],
    ['en overifierad Ediel-identifierare', 'update public.platform_actor_identifiers set is_verified = false'],
    ['en verifierad identifierare för en annan aktör', `update public.platform_actor_identifiers set actor_id = '${gridActor}' where identifier_value = '${ESCO}'`],
  ])('avsändare som är %s avvisas', async (_label, change) => {
    const { caseId } = await heldZ13()
    await db.exec(change)
    await expect(approve(caseId)).rejects.toThrow('restriction_ediel_exception_sender_unverified')
  })

  it('motstridig UNB-avsändare avvisas', async () => {
    const { caseId } = await heldZ13({ unbSender: SUPPLIER })
    await expect(approve(caseId)).rejects.toThrow('restriction_ediel_exception_sender_unverified')
  })

  it('identitet som slutar gälla efter godkännandet håller meddelandet igen vid sändning', async () => {
    const { outboxId, caseId } = await heldZ13()
    await approve(caseId)
    await db.exec('update public.platform_actor_identifiers set is_verified = false')
    expect(await sendAttempt(outboxId)).toBe('held')
  })
})

describe('N1: meddelande utan customer_id', () => {
  it('länkat via anläggningen till en begränsad kund hålls och ärendet får kunden', async () => {
    const outboxId = await edielRow({ customerId: null })
    await restrict(eva)
    expect(await sendAttempt(outboxId)).toBe('held')
    expect((await caseOf(outboxId)).customer_id).toBe(eva)
  })

  it('länkat via anläggningsplatsen till en begränsad kund hålls redan vid köläggning', async () => {
    await restrict(olle)
    const outboxId = await edielRow({ customerId: null, meteringPointId: null, siteId: site })
    const { rows: [row] } = await db.query<{ status: string }>('select status from public.ediel_outbox where id = $1', [outboxId])
    expect(row.status).toBe('blocked_tenant_state')
    expect((await caseOf(outboxId)).customer_id).toBe(olle)
  })

  it('utan kundlänk är meddelandet inte kundbärande och skickas', async () => {
    await restrict(eva)
    const outboxId = await edielRow({ customerId: null, meteringPointId: null })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it('länkat till en annan kund än den begränsade skickas', async () => {
    await restrict(eva)
    const outboxId = await edielRow({ customerId: null, meteringPointId: null, siteId: site })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it('tvetydig länk (två olika kunder) stoppar köläggning och sändning', async () => {
    await db.exec('savepoint ambiguous')
    await expect(edielRow({ customerId: null, siteId: site })).rejects.toThrow('restriction_ediel_customer_linkage_ambiguous')
    await db.exec('rollback to savepoint ambiguous')
    // A row queued before the linkage became ambiguous is refused at send time.
    const outboxId = await edielRow({ customerId: null, meteringPointId: null, siteId: site })
    await db.query('update public.ediel_messages set metering_point_id = $1 where id = (select ediel_message_id from public.ediel_outbox where id = $2)',
      [meteringPoint, outboxId])
    await expect(restricted(outboxId)).rejects.toThrow('restriction_ediel_customer_linkage_ambiguous')
  })

  it('en annan tenants anläggning används aldrig som länk', async () => {
    await db.query('update public.metering_points set company_id = $1', [otherCompany])
    await restrict(eva)
    const outboxId = await edielRow({ customerId: null })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })
})
