// finding: GDPR-RESTRICT-07 (ägarbeslut 2026-12-03, docs/gdpr/erasure-flow.md)
// Begränsning (art. 18) och obligatoriska Ediel-meddelanden: hållningen består.
// Ett meddelande får gå ut bara med ett dokumenterat art. 18.2-undantag för just
// det meddelandet. Utan undantag köas ärendet direkt med sista dag för anmälan.
// Undantaget kräver meddelandetyp, mottagare, marknadsregel och skäl; byte kräver
// verifierat avtal och flytt kräver att skyldigheten gäller mottagaren och
// meddelandetypen. Godkännandet är bundet till bolaget och revisionsloggat.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT,
  RESTRICTION_PERMISSION, asServiceRole, createGdprDatabase, migration,
} from './helpers/gdprErasureDatabase'

const OUTBOUND_HOLDS = '20261203020080_customer_restriction_outbound_holds.sql'
const EDIEL_EXCEPTIONS = '20261203020090_customer_restriction_ediel_message_exceptions.sql'
// 020095 adds the sender-role gate (supplier for these messages) on top; the effects here must hold with it.
const SENDER_CONSENT_CONTACTS = '20261203020095_customer_restriction_ediel_sender_consent_contacts.sql'
const id = (n: number) => `38000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const handler = id(3), foreignHandler = id(4)
const eva = id(10), foreignCustomer = id(13)
const contract = id(30), site = id(31), meteringPoint = id(32)
const GRID = '7359991000001', SUPPLIER = '7359992000001'
const Z03_PAYLOAD = `UNH+1+PRODAT:D:97A:UN:E5SE1B'BGM+Z03'NAD+UD+++Eva Ek'NAD+DP++++Gatan 1+Ort++12345+SE'UNT+5+1'`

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

async function restrict(customerId: string, companyId = company) {
  const applied = await call<{ restrictionId: string }>('gridex_apply_customer_processing_restriction_v1', companyId, customerId,
    companyId === company ? handler : foreignHandler, {
      gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested',
      reason: 'Kunden bestrider att adressen och förbrukningen är korrekta.', categories: ['identity_master'],
      operations: ['ediel_outbound'], reassessmentResponsible: companyId === company ? handler : foreignHandler, reassessmentDue: inDays(30),
    })
  return applied.restrictionId
}

const restricted = (itemId: string, companyId = company) =>
  call<boolean>('gridex_outbound_item_processing_restricted_v1', companyId, 'ediel_outbox', itemId)

// The application send path (claimOutboxItems.ts): re-check right before transport, hold or send.
async function sendAttempt(itemId: string, companyId = company): Promise<'held' | 'sent'> {
  if (await restricted(itemId, companyId)) {
    await step(`update public.ediel_outbox set status = 'blocked_tenant_state', blocked_reason = 'customer_processing_restricted',
      blocked_at = now() where id = $1 and company_id = $2`, [itemId, companyId])
    return 'held'
  }
  await step(`update public.ediel_outbox set status = 'sent', sent_at = now() where id = $1 and company_id = $2`, [itemId, companyId])
  return 'sent'
}

async function switchRequest(input: { processType: string; start: string; contractId?: string | null; variant?: string }, companyId = company, customerId = eva) {
  const requestId = id(seq++)
  // Ett bytesärende har alltid anläggning, mätpunkt och ny leverantör (NOT NULL i produktionen).
  await db.query(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, customer_site_id, metering_point_id,
      incoming_supplier_name, requested_start_date, process_type, z03_variant, prodat_variant, customer_contract_id, contract_id)
    values($1, $2, $3, $4, $4, $9, 'Syntetisk Elhandel AB', $5, $6, $7, $7, $8, $8)`,
  [requestId, companyId, customerId, site, input.start, input.processType, input.variant ?? null, input.contractId ?? null, meteringPoint])
  return requestId
}

async function edielRow(input: { code: string; subtype: string | null; switchRequestId?: string | null; businessProcess?: string | null },
  companyId = company, customerId = eva) {
  const messageId = id(seq++), outboxId = id(seq++)
  await db.query(`insert into public.ediel_messages(id, company_id, customer_id, direction, message_family, message_code, message_subtype,
      switch_request_id, business_process, receiver_ediel_id, environment, raw_payload, sender_ediel_id)
    values($1, $2, $3, 'outbound', 'PRODAT', $4, $5, $6, $7, $8, 'test', $9, $10)`,
  [messageId, companyId, customerId, input.code, input.subtype, input.switchRequestId ?? null, input.businessProcess ?? null, GRID, Z03_PAYLOAD, SUPPLIER])
  await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key, environment, receiver_ediel_id, immutable_payload_hash)
    values($1, $2, $3, 'queued', $4, 'test', $5, 'sha256:v1')`, [outboxId, companyId, messageId, `lk-${outboxId}`, GRID])
  return outboxId
}

const caseOf = async (outboxId: string) => (await db.query<{
  id: string; company_id: string; status: string; notification_deadline: string | null; deadline_source: string
  process_kind: string; message_type: string; assessment_basis: string; disclosed_segments: string[]
}>(`select id, company_id, status, notification_deadline::text, deadline_source, process_kind, message_type, assessment_basis, disclosed_segments
    from public.customer_restriction_ediel_cases where ediel_outbox_id = $1`, [outboxId])).rows[0]
const statusOf = async (outboxId: string) =>
  (await db.query<{ status: string }>('select status from public.ediel_outbox where id = $1', [outboxId])).rows[0].status

const validException = (overrides: Record<string, unknown> = {}) => ({
  ground: 'legal_claims', messageType: 'PRODAT:Z03:L', recipientActor: GRID,
  marketRule: 'Elmarknadshandboken 26A 10.2.1 Z03L, EIFS 2025:1',
  reason: 'Kundens begärda leverantörsbyte måste anmälas till nätägaren för att avtalet ska kunna fullgöras.',
  evidenceReference: 'Ärende F-91', ...overrides,
})

const approve = (caseId: string, exception: Record<string, unknown>, companyId = company, actor = handler) =>
  call<{ caseId: string; exceptionIds: string[]; released: boolean }>('gridex_approve_ediel_restriction_exception_v1', companyId, caseId, actor, exception)

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, RESTRICTION_COMMANDS_PERMISSION],
    beforeTables: `create schema if not exists extensions;
      create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode(md5(random()::text), 'hex') $$;`,
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs',
      'webhook_subscriptions', 'webhook_deliveries', 'domain_events', 'billing_export_runs', 'billing_export_run_items',
      'supplier_switch_requests', 'ediel_message_semantics', 'metering_permissions'],
    // The canonical views are projections over many tables; the fixture holds their exact output columns.
    afterTables: `create table public.billing_export_readiness_v(company_id uuid, billing_underlay_id uuid, is_exportable boolean);
      create table public.customer_contract_lifecycle_readiness_v(company_id uuid, customer_id uuid, customer_site_id uuid,
        customer_contract_id uuid, switch_ready boolean);
      create table public.actor_readiness_status(ediel_id text, has_grid_owner_role boolean, has_supplier_role boolean,
        can_use_for_prodat boolean, can_use_for_utilts boolean, roles text[]);`,
  })
  await db.exec(migration(OUTBOUND_HOLDS))
  await db.exec(migration(EDIEL_EXCEPTIONS))
  await db.exec(migration(SENDER_CONSENT_CONTACTS))
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.permissions(key, is_active) values ('customers.restriction.execute', true) on conflict (key) do nothing`)
  await db.query(`insert into public.test_actor_grants values ($1, $2, 'customers.restriction.execute'), ($3, $4, 'customers.restriction.execute')`,
    [handler, company, foreignHandler, otherCompany])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[eva, company, 'F-1'], [foreignCustomer, otherCompany, 'F-3']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
      values($1, $2, $3, 'Kund', 'Kund', 'private', 'active')`, [customerId, companyId, number])
  }
  await db.query(`insert into public.actor_readiness_status values ($1, true, false, true, true, array['grid_owner']), ($2, false, true, true, true, array['electricity_supplier'])`, [GRID, SUPPLIER])
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-07: utan undantag hålls meddelandet och köas med sista dag för anmälan', () => {
  it('Z03L: hålls, köas direkt och visar leveransstart minus 14 dagar', async () => {
    const start = inDays(40)
    const outboxId = await edielRow({ code: 'Z03', subtype: 'L', switchRequestId: await switchRequest({ processType: 'supplier_switch_existing_site', start, contractId: contract }) })
    await restrict(eva)
    expect(await sendAttempt(outboxId)).toBe('held')
    const queued = await caseOf(outboxId)
    expect(queued).toMatchObject({ status: 'pending', process_kind: 'supplier_switch', message_type: 'PRODAT:Z03:L',
      notification_deadline: inDays(26), assessment_basis: 'customer_request' })
    expect(queued.deadline_source).toContain('26A 10.2.1')
    expect(await audit('ediel_outbound.restriction_case_queued')).toHaveLength(1)
  })

  it('ett meddelande som köas efter begränsningen lagras hållet (vägras inte) och ärendet köas direkt', async () => {
    await restrict(eva)
    const outboxId = await edielRow({ code: 'Z03', subtype: 'L' })
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
    expect(await caseOf(outboxId)).toMatchObject({ status: 'pending', assessment_basis: 'mandatory_message_hold' })
    expect(await restricted(outboxId)).toBe(true)
  })

  it('ett operationsövergripande undantag för Ediel avvisas och släpper inget', async () => {
    const outboxId = await edielRow({ code: 'Z03', subtype: 'L' })
    const restrictionId = await restrict(eva)
    await sendAttempt(outboxId)
    await expect(call('gridex_record_customer_restriction_exception_v1', company, restrictionId, handler,
      { operation: 'ediel_outbound', ground: 'legal_claims', documentation: 'Gäller alla meddelanden om kunden.', evidenceReference: 'X' }))
      .rejects.toThrow('customer_restriction_ediel_exception_per_message')
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
  })

  it('flytt utan datum köas först med okänd sista dag', async () => {
    const outboxId = await edielRow({ code: 'Z08', subtype: 'H', businessProcess: 'customer_move_out' })
    await restrict(eva)
    await sendAttempt(outboxId)
    expect(await caseOf(outboxId)).toMatchObject({ process_kind: 'move_out', notification_deadline: null })
  })
})

describe('GDPR-RESTRICT-07: godkännandets krav', () => {
  async function heldSwitch(contractReady: boolean) {
    const requestId = await switchRequest({ processType: 'supplier_switch_existing_site', start: inDays(40), contractId: contract })
    await db.query(`insert into public.customer_contract_lifecycle_readiness_v values ($1, $2, $3, $4, $5)`, [company, eva, site, contract, contractReady])
    const outboxId = await edielRow({ code: 'Z03', subtype: 'L', switchRequestId: requestId })
    await restrict(eva)
    await sendAttempt(outboxId)
    return { outboxId, caseId: (await caseOf(outboxId)).id }
  }

  it.each([
    ['messageType'], ['recipientActor'], ['marketRule'], ['reason'], ['ground'],
  ])('ofullständigt undantag utan %s avvisas', async (field) => {
    const { outboxId, caseId } = await heldSwitch(true)
    await expect(approve(caseId, validException({ [field]: '' }))).rejects.toThrow('restriction_ediel_exception_fields_required')
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
  })

  it('meddelandetyp eller mottagare som inte stämmer med meddelandet avvisas', async () => {
    const { caseId } = await heldSwitch(true)
    await expect(approve(caseId, validException({ messageType: 'PRODAT:Z03:LK' }))).rejects.toThrow('restriction_ediel_exception_message_mismatch')
    await expect(approve(caseId, validException({ recipientActor: '7359991000099' }))).rejects.toThrow('restriction_ediel_exception_message_mismatch')
  })

  it('leverantörsbyte utan verifierat avtal avvisas', async () => {
    const { outboxId, caseId } = await heldSwitch(false)
    await expect(approve(caseId, validException())).rejects.toThrow('restriction_ediel_exception_contract_unverified')
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
    expect((await caseOf(outboxId)).status).toBe('pending')
  })

  it('flytt där skyldigheten inte gäller mottagaren eller meddelandetypen avvisas', async () => {
    const requestId = await switchRequest({ processType: 'move_out', start: inDays(10) })
    const outboxId = await edielRow({ code: 'Z08', subtype: 'H', switchRequestId: requestId })
    await restrict(eva)
    await sendAttempt(outboxId)
    const { id: caseId, notification_deadline } = await caseOf(outboxId)
    expect(notification_deadline).toBe(inDays(10))
    const exception = validException({ messageType: 'PRODAT:Z08:H', marketRule: 'Elmarknadshandboken 26A Z08H' })
    // No supplier->grid owner semantics for the type.
    await expect(approve(caseId, exception)).rejects.toThrow('restriction_ediel_exception_obligation_not_applicable')
    // Semantics exist but the recipient is not a grid owner.
    await db.query(`insert into public.ediel_message_semantics(message_family, message_code, subtype, direction, sender_role, receiver_role, business_process)
      values ('PRODAT', 'Z08', 'H', 'outbound', 'supplier', 'grid_owner', 'supplier_termination')`)
    await db.query(`update public.actor_readiness_status set has_grid_owner_role = false, has_supplier_role = true where ediel_id = $1`, [GRID])
    await expect(approve(caseId, exception)).rejects.toThrow('restriction_ediel_exception_obligation_not_applicable')
    // Correct actor role: approved and released.
    await db.query(`update public.actor_readiness_status set has_grid_owner_role = true where ediel_id = $1`, [GRID])
    expect(await approve(caseId, exception)).toMatchObject({ released: true })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it('giltigt undantag släpper och skickar just det meddelandet; bara det bedömda innehållet går ut', async () => {
    const { outboxId, caseId } = await heldSwitch(true)
    const other = await edielRow({ code: 'Z03', subtype: 'L' })
    await sendAttempt(other)
    const result = await approve(caseId, validException())
    expect(result.released).toBe(true)
    expect(result.exceptionIds).toHaveLength(1)
    expect(await statusOf(outboxId)).toBe('queued')
    expect(await sendAttempt(outboxId)).toBe('sent')
    expect(await statusOf(other)).toBe('blocked_tenant_state')
    const { rows: [recorded] } = await db.query<Record<string, unknown>>(
      `select message_type, recipient_actor, market_rule, exception_reason, approved_payload_hash, disclosed_segments, process_check
       from public.customer_processing_restriction_exceptions where id = $1`, [result.exceptionIds[0]])
    expect(recorded).toEqual({ message_type: 'PRODAT:Z03:L', recipient_actor: GRID, market_rule: validException().marketRule,
      exception_reason: validException().reason, approved_payload_hash: 'sha256:v1', disclosed_segments: ['NAD+DP', 'NAD+UD'],
      process_check: 'contract_verified' })
    expect((await caseOf(outboxId)).status).toBe('approved')
    expect(await audit('customer_restriction.ediel_exception_approved')).toHaveLength(1)
  })

  it('omkontroll vid sändning: ändrat innehåll eller avtal som inte längre är klart hålls igen', async () => {
    const { outboxId, caseId } = await heldSwitch(true)
    await approve(caseId, validException())
    await db.query(`update public.ediel_outbox set immutable_payload_hash = 'sha256:v2' where id = $1`, [outboxId])
    expect(await sendAttempt(outboxId)).toBe('held')
    expect((await caseOf(outboxId)).status).toBe('pending')
    await db.query(`update public.ediel_outbox set immutable_payload_hash = 'sha256:v1' where id = $1`, [outboxId])
    await db.query(`update public.customer_contract_lifecycle_readiness_v set switch_ready = false`)
    expect(await restricted(outboxId)).toBe(true)
  })
})

describe('GDPR-RESTRICT-07: tenant-isolering', () => {
  it('en annan tenant kan varken godkänna eller se ärendet', async () => {
    await db.query(`insert into public.customer_contract_lifecycle_readiness_v values ($1, $2, $3, $4, true)`, [company, eva, site, contract])
    const outboxId = await edielRow({ code: 'Z03', subtype: 'L', switchRequestId: await switchRequest({ processType: 'supplier_switch_existing_site', start: inDays(40), contractId: contract }) })
    await restrict(eva)
    await sendAttempt(outboxId)
    const { id: caseId } = await caseOf(outboxId)
    await expect(approve(caseId, validException(), otherCompany, foreignHandler)).rejects.toThrow('restriction_ediel_case_not_found')
    await expect(approve(caseId, validException(), company, foreignHandler)).rejects.toThrow('customer_restriction_permission_required')
    expect((await db.query('select 1 from public.customer_restriction_ediel_cases where company_id = $1', [otherCompany])).rows).toHaveLength(0)
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
  })
})

const audit = async (action: string) => (await db.query<{ entity_id: string }>(
  'select entity_id from public.audit_logs where action = $1', [action])).rows
