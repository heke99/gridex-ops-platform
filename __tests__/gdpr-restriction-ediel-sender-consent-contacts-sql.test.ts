// finding: GDPR-RESTRICT-08 (ägarbeslut 3–5, 2026-12-03, docs/gdpr/erasure-flow.md)
// Hållna Ediel-meddelanden för begränsade kunder (20261203020095):
// 3. ESCO får vara avsändare av PRODAT Z13 till nätägaren med giltig fullmaktsgrundad
//    mätvärdesbehörighet för anläggningen; övriga meddelanden kräver elleverantör.
// 4. Samtycke kräver registrerat, fritt, specifikt, informerat och otvetydigt samtycke
//    som täcker meddelandetyp, mottagare och uppgifter; kundens begäran räcker inte.
//    Vid sändning kontrolleras att samtycket gäller (inte återkallat) och täcker.
// 5. CTA/COM i det färdiga renderade meddelandet: personliga valfria uppgifter ska
//    utelämnas, obligatoriska stoppar och routas, funktionsbrevlåda får passera.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT,
  RESTRICTION_PERMISSION, asServiceRole, createGdprDatabase, migration,
} from './helpers/gdprErasureDatabase'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import type { ProdatEngineProductionContext } from '@/lib/ediel/prodat/types'
import { minimiseRestrictedContactSegments } from '@/lib/gdpr/restrictionEdielContacts'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('no db access in render') } } }))

const OUTBOUND_HOLDS = '20261203020080_customer_restriction_outbound_holds.sql'
const EDIEL_EXCEPTIONS = '20261203020090_customer_restriction_ediel_message_exceptions.sql'
const SENDER_CONSENT_CONTACTS = '20261203020095_customer_restriction_ediel_sender_consent_contacts.sql'
const id = (n: number) => `39000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const handler = id(3), foreignHandler = id(4)
const eva = id(10), foreignCustomer = id(13)
const meteringPoint = id(40), poaDocument = id(41)
const GRID = '7359991000001', OTHER_GRID = '7359991000002', SUPPLIER = '7359992000001', ESCO = '7359993000001'
const PAYLOAD = (body = '') => `UNH+1+PRODAT:D:97A:UN:E5SE1B'BGM+Z13'NAD+FR+${ESCO}'NAD+DO+${GRID}'LIN+1'NAD+UD+++Eva Ek'${body}UNT+6+1'`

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
async function sendAttempt(itemId: string): Promise<'held' | 'sent'> {
  if (await restricted(itemId)) {
    await step(`update public.ediel_outbox set status = 'blocked_tenant_state', blocked_reason = 'customer_processing_restricted',
      blocked_at = now() where id = $1`, [itemId])
    return 'held'
  }
  await step(`update public.ediel_outbox set status = 'sent', sent_at = now() where id = $1`, [itemId])
  return 'sent'
}

async function permission(overrides: Record<string, unknown> = {}) {
  const permissionId = id(seq++)
  const row = { status: 'z13_ready', grid_owner_ediel_id: GRID, authorization_document_id: poaDocument, metering_point_id: meteringPoint, ...overrides }
  await db.query(`insert into public.metering_permissions(id, company_id, customer_id, metering_point_id, grid_owner_ediel_id,
      authorization_document_id, status) values ($1, $2, $3, $4, $5, $6, $7)`,
  [permissionId, company, eva, row.metering_point_id, row.grid_owner_ediel_id, row.authorization_document_id, row.status])
  return permissionId
}

async function edielRow(input: { code: string; subtype?: string | null; sender: string; operationId?: string | null; payload?: string; receiver?: string }) {
  const messageId = id(seq++), outboxId = id(seq++)
  await db.query(`insert into public.ediel_messages(id, company_id, customer_id, direction, message_family, message_code, message_subtype,
      sender_ediel_id, receiver_ediel_id, environment, raw_payload, operation_id, metering_point_id)
    values($1, $2, $3, 'outbound', 'PRODAT', $4, $5, $6, $7, 'test', $8, $9, $10)`,
  [messageId, company, eva, input.code, input.subtype ?? null, input.sender, input.receiver ?? GRID, input.payload ?? PAYLOAD(),
    input.operationId ?? null, meteringPoint])
  await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key, environment, receiver_ediel_id, immutable_payload_hash)
    values($1, $2, $3, 'queued', $4, 'test', $5, 'sha256:v1')`, [outboxId, company, messageId, `lk-${outboxId}`, input.receiver ?? GRID])
  return outboxId
}

const caseOf = async (outboxId: string) => (await db.query<{ id: string; status: string; routed_reason: string | null; message_type: string }>(
  'select id, status, routed_reason, message_type from public.customer_restriction_ediel_cases where ediel_outbox_id = $1', [outboxId])).rows[0]
const statusOf = async (outboxId: string) =>
  (await db.query<{ status: string }>('select status from public.ediel_outbox where id = $1', [outboxId])).rows[0].status
const audit = async (action: string) => (await db.query<{ entity_id: string; metadata: Record<string, unknown> }>(
  'select entity_id, metadata from public.audit_logs where action = $1', [action])).rows

const exception = (overrides: Record<string, unknown> = {}) => ({
  ground: 'legal_claims', messageType: 'PRODAT:Z13', recipientActor: GRID,
  marketRule: 'Elmarknadshandboken 26A: Z13 begäran om tillgång till mätvärden',
  reason: 'Energitjänsteföretaget behöver mätvärden enligt kundens fullmakt för att fullgöra tjänsteavtalet.',
  evidenceReference: 'Fullmakt F-12', ...overrides,
})
const approve = (caseId: string, input: Record<string, unknown>, companyId = company, actor = handler) =>
  call<{ released: boolean; routed: boolean; blockedReason?: string; exceptionIds: string[] }>(
    'gridex_approve_ediel_restriction_exception_v1', companyId, caseId, actor, input)

async function held(input: Parameters<typeof edielRow>[0]) {
  const outboxId = await edielRow(input)
  const restrictionId = await restrict(eva)
  expect(await sendAttempt(outboxId)).toBe('held')
  return { outboxId, restrictionId, caseId: (await caseOf(outboxId)).id }
}

const consentInput = (overrides: Record<string, unknown> = {}) => ({
  approvedProcessing: 'Att Z13 med namn och anläggning skickas till nätägaren trots begränsningen.',
  informationProvided: 'Kunden informerades om mottagare, uppgifter, ändamål och rätten att återkalla samtycket.',
  consentedAt: new Date(Date.now() - 60_000).toISOString(),
  evidenceKind: 'recorded_call', evidenceReference: 'Samtal S-77',
  freelyGiven: true, specific: true, informed: true, unambiguous: true,
  messageTypes: ['PRODAT:Z13'], recipients: [GRID], segments: ['NAD+UD'], ...overrides,
})

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION, RESTRICTION_COMMANDS_PERMISSION],
    beforeTables: `create schema if not exists extensions;
      create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode(md5(random()::text), 'hex') $$;`,
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs',
      'webhook_subscriptions', 'webhook_deliveries', 'domain_events', 'billing_export_runs', 'billing_export_run_items',
      'supplier_switch_requests', 'ediel_message_semantics', 'metering_permissions'],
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
  await db.query(`insert into public.actor_readiness_status values
    ($1, true, false, true, true, array['grid_owner']), ($2, true, false, true, true, array['grid_owner']),
    ($3, false, true, true, true, array['electricity_supplier']), ($4, false, false, true, true, array['energy_service_company'])`,
  [GRID, OTHER_GRID, SUPPLIER, ESCO])
  await db.query(`insert into public.ediel_message_semantics(message_family, message_code, subtype, direction, sender_role, receiver_role, business_process)
    values ('PRODAT', 'Z13', null, 'outbound', 'esco', 'netowner', 'metering_access')`)
})
afterEach(async () => { await db.exec('rollback') })

describe('Beslut 3: ESCO som avsändare av PRODAT Z13', () => {
  it('ESCO Z13 med giltig fullmaktsgrundad behörighet för anläggningen godkänns och skickas', async () => {
    const { outboxId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const result = await approve(caseId, exception())
    expect(result).toMatchObject({ released: true, routed: false })
    expect(await sendAttempt(outboxId)).toBe('sent')
    const { rows: [row] } = await db.query<{ process_check: string }>(
      'select process_check from public.customer_processing_restriction_exceptions where id = $1', [result.exceptionIds[0]])
    expect(row.process_check).toBe('grant_verified')
  })

  it.each([
    ['utan behörighet', null],
    ['med behörighet utan fullmakt', { authorization_document_id: null }],
    ['med avslutad behörighet', { status: 'ended' }],
    ['med behörighet för en annan anläggning', { metering_point_id: id(99) }],
    ['med behörighet mot en annan nätägare', { grid_owner_ediel_id: OTHER_GRID }],
  ])('ESCO Z13 %s avvisas', async (_label, overrides) => {
    const operationId = overrides === null ? null : await permission(overrides)
    const { outboxId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId })
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_exception_grant_missing')
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
  })

  it('ESCO som avsändare av Z03 avvisas: elleverantörskravet består', async () => {
    await db.query(`insert into public.ediel_message_semantics(message_family, message_code, subtype, direction, sender_role, receiver_role, business_process)
      values ('PRODAT', 'Z08', 'H', 'outbound', 'supplier', 'grid_owner', 'supplier_termination')`)
    const z03 = await held({ code: 'Z03', subtype: 'L', sender: ESCO })
    await expect(approve(z03.caseId, exception({ messageType: 'PRODAT:Z03:L' }))).rejects.toThrow('restriction_ediel_exception_sender_role_invalid')
    // Same obligation message from an actual supplier passes the sender gate.
    const z08 = await edielRow({ code: 'Z08', subtype: 'H', sender: SUPPLIER })
    await sendAttempt(z08)
    expect(await approve((await caseOf(z08)).id, exception({ messageType: 'PRODAT:Z08:H' }))).toMatchObject({ released: true })
  })

  it('leverantör som avsändare av Z13 avvisas', async () => {
    const { caseId } = await held({ code: 'Z13', sender: SUPPLIER, operationId: await permission() })
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_exception_sender_role_invalid')
  })

  it('fel mottagare (inte nätägare för Z13) avvisas', async () => {
    const { caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission({ grid_owner_ediel_id: SUPPLIER }), receiver: SUPPLIER })
    await expect(approve(caseId, exception({ recipientActor: SUPPLIER }))).rejects.toThrow('restriction_ediel_exception_recipient_invalid')
  })

  it('okänd avsändare avvisas', async () => {
    const { caseId } = await held({ code: 'Z13', sender: '7359990000000', operationId: await permission() })
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_exception_sender_unverified')
  })

  it('behörighet som avslutas efter godkännandet håller meddelandet igen vid sändning', async () => {
    const operationId = await permission()
    const { outboxId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId })
    await approve(caseId, exception())
    await db.query(`update public.metering_permissions set status = 'cancelled' where id = $1`, [operationId])
    expect(await sendAttempt(outboxId)).toBe('held')
  })
})

describe('Beslut 4: samtycke', () => {
  it('kundens begäran om åtgärden är inget samtycke', async () => {
    const { restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    await expect(call('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler,
      consentInput({ evidenceKind: 'customer_request' }))).rejects.toThrow('restriction_consent_request_is_not_consent')
    await expect(call('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler,
      consentInput({ basis: 'customer_request' }))).rejects.toThrow('restriction_consent_request_is_not_consent')
    // Ground consent without a recorded consent.
    await expect(approve(caseId, exception({ ground: 'consent' }))).rejects.toThrow('restriction_ediel_consent_evidence_required')
  })

  it.each([
    ['approvedProcessing', { approvedProcessing: '' }, 'restriction_consent_fields_required'],
    ['informationProvided', { informationProvided: '' }, 'restriction_consent_fields_required'],
    ['consentedAt', { consentedAt: null }, 'restriction_consent_fields_required'],
    ['framtida consentedAt', { consentedAt: new Date(Date.now() + 86_400_000).toISOString() }, 'restriction_consent_fields_required'],
    ['freelyGiven', { freelyGiven: false }, 'restriction_consent_not_valid'],
    ['informed', { informed: undefined }, 'restriction_consent_not_valid'],
  ])('samtycke utan %s avvisas', async (_label, overrides, code) => {
    const restrictionId = await restrict(eva)
    await expect(call('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler, consentInput(overrides)))
      .rejects.toThrow(code)
  })

  it('fullständigt samtycke godkänns, lagras och revisionsloggas', async () => {
    const { outboxId, restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler, consentInput())
    const { rows: [stored] } = await db.query<Record<string, unknown>>(
      `select approved_processing, information_provided, consented_at is not null as has_time, evidence_kind
       from public.customer_restriction_consents where id = $1`, [consentId])
    expect(stored).toEqual({ approved_processing: consentInput().approvedProcessing, information_provided: consentInput().informationProvided,
      has_time: true, evidence_kind: 'recorded_call' })
    expect(await approve(caseId, exception({ ground: 'consent', consentId }))).toMatchObject({ released: true })
    expect(await sendAttempt(outboxId)).toBe('sent')
    expect(await audit('customer_restriction.consent_recorded')).toHaveLength(1)
  })

  it('samtycke som inte täcker mottagaren avvisas vid godkännande', async () => {
    const { restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler,
      consentInput({ recipients: [OTHER_GRID] }))
    await expect(approve(caseId, exception({ ground: 'consent', consentId }))).rejects.toThrow('restriction_ediel_consent_not_covering')
  })

  it('samtycke som inte täcker uppgifterna avvisas', async () => {
    const { restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler,
      consentInput({ segments: [] }))
    await expect(approve(caseId, exception({ ground: 'consent', consentId }))).rejects.toThrow('restriction_ediel_consent_not_covering')
  })

  it('återkallat samtycke håller meddelandet igen vid sändning', async () => {
    const { outboxId, restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler, consentInput())
    await approve(caseId, exception({ ground: 'consent', consentId }))
    expect(await statusOf(outboxId)).toBe('queued')
    await call('gridex_withdraw_customer_restriction_consent_v1', company, consentId, handler, 'Kunden återkallade i samtal S-78')
    expect(await sendAttempt(outboxId)).toBe('held')
    expect((await caseOf(outboxId)).status).toBe('pending')
    expect(await audit('customer_restriction.consent_withdrawn')).toHaveLength(1)
  })

  it('mottagare som inte längre täcks av samtycket håller meddelandet igen vid sändning', async () => {
    const { outboxId, restrictionId, caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler, consentInput())
    await approve(caseId, exception({ ground: 'consent', consentId }))
    // A later exception for the message is recorded against a new recipient (re-routed message).
    await db.query('update public.ediel_outbox set receiver_ediel_id = $2 where id = $1', [outboxId, OTHER_GRID])
    await db.query('update public.customer_processing_restriction_exceptions set recipient_actor = $2 where ediel_outbox_id = $1', [outboxId, OTHER_GRID])
    // The grant follows the new grid owner, so only the consent coverage fails.
    await db.query('update public.metering_permissions set grid_owner_ediel_id = $1', [OTHER_GRID])
    expect(await call<string | null>('gridex_ediel_restriction_process_gate_v1', company, outboxId)).toBeNull()
    expect(await sendAttempt(outboxId)).toBe('held')
  })

  it('en annan tenant kan varken registrera eller återkalla samtycket', async () => {
    const restrictionId = await restrict(eva)
    await expect(call('gridex_record_customer_restriction_consent_v1', otherCompany, restrictionId, foreignHandler, consentInput()))
      .rejects.toThrow()
    const { consentId } = await call<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', company, restrictionId, handler, consentInput())
    await expect(call('gridex_withdraw_customer_restriction_consent_v1', otherCompany, consentId, foreignHandler, 'X'))
      .rejects.toThrow('restriction_consent_not_found')
  })
})

describe('Beslut 5: CTA/COM i det färdiga meddelandet', () => {
  const profileRow = (requirement: 'R' | 'O', segment = 'CTA') => db.query(`insert into public.ediel_contact_segment_profile(message_family, message_code,
      party_qualifier, segment, requirement, source) values ('PRODAT', 'Z13', 'UD', $1, $2, 'Testprofil')`, [segment, requirement])
  const personalContact = `CTA+IC+:Eva Ek'COM+eva.ek@example.se:EM'`

  it('valfri personlig CTA utelämnas av minimeringen och meddelandet passerar', async () => {
    await profileRow('O'); await profileRow('O', 'COM')
    const minimised = minimiseRestrictedContactSegments(PAYLOAD(personalContact), { requirementOf: () => 'O', functionalContacts: [] })
    expect(minimised.omitted).toEqual([{ segment: 'CTA', party: 'UD' }, { segment: 'COM', party: 'UD' }])
    expect(minimised.payload).not.toMatch(/CTA|COM\+/)
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(), payload: minimised.payload })
    expect(await approve(caseId, exception())).toMatchObject({ released: true })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it('valfri personlig CTA som finns kvar i det renderade meddelandet stoppas', async () => {
    await profileRow('O')
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(), payload: PAYLOAD(`CTA+IC+:Eva Ek'`) })
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_contact_not_minimised')
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
  })

  it('obligatorisk personlig CTA stoppar godkännandet och routar ärendet', async () => {
    await profileRow('R')
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(), payload: PAYLOAD(`CTA+IC+:Eva Ek'`) })
    expect(await approve(caseId, exception())).toMatchObject({ released: false, routed: true, blockedReason: 'restriction_ediel_mandatory_contact_restricted' })
    expect(await caseOf(outboxId)).toMatchObject({ status: 'pending', routed_reason: 'mandatory_contact_restricted' })
    expect(await statusOf(outboxId)).toBe('blocked_tenant_state')
    const [routed] = await audit('ediel_outbound.restriction_case_routed')
    expect(routed.entity_id).toBe(caseId)
    expect(JSON.stringify(routed.metadata)).not.toContain('Eva')
  })

  it('funktionsbrevlåda och växelnummer passerar när profilen tillåter dem', async () => {
    await profileRow('O'); await profileRow('O', 'COM')
    await call('gridex_register_ediel_functional_contact_v1', company, handler, 'Kundservice@Bolaget.se', 'functional_mailbox')
    await call('gridex_register_ediel_functional_contact_v1', company, handler, '08-123 45 00', 'switchboard')
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(),
      payload: PAYLOAD(`COM+kundservice@bolaget.se:EM'COM+08-123 45 00:TE'`) })
    expect(await approve(caseId, exception())).toMatchObject({ released: true })
    expect(await sendAttempt(outboxId)).toBe('sent')
  })

  it('funktionsbrevlåda stoppas när profilen inte stöder segmentet', async () => {
    await call('gridex_register_ediel_functional_contact_v1', company, handler, 'kundservice@bolaget.se', 'functional_mailbox')
    const { caseId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(), payload: PAYLOAD(`COM+kundservice@bolaget.se:EM'`) })
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_contact_not_minimised')
  })

  it('kontrolluppgift som läggs in efter godkännandet håller meddelandet igen vid sändning', async () => {
    await profileRow('O')
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    await approve(caseId, exception())
    await db.query(`update public.ediel_messages set raw_payload = $2 where id = (select ediel_message_id from public.ediel_outbox where id = $1)`,
      [outboxId, PAYLOAD(`CTA+IC+:Eva Ek'`)])
    expect(await sendAttempt(outboxId)).toBe('held')
  })

  it('det färdiga meddelandet från PRODAT-renderaren valideras och passerar', async () => {
    const context: ProdatEngineProductionContext = { code: 'Z13', bgmReference: 'DOC', transactionReference: 'CASE', senderEdielId: ESCO, legalSenderId: ESCO, receiverEdielId: GRID,
        customerName: 'Eva Ek', customerId: '001', customerIdAgency: '89', meterPointId: '735999999999999999', reasonForTransaction: 'S17' }
    const rendered = buildProfiledProdatSegments({ context,
      generatedAt: new Date('2026-12-03T12:00:00Z'),
    })
    const raw = rendered.segments.join("'") + "'"
    expect(raw).not.toMatch(/(^|')(CTA|COM)\+/)
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission(), payload: raw })
    const { rows: [assessment] } = await db.query<{ a: { code: string | null } }>(
      'select public.gridex_ediel_restriction_contact_assessment_v1($1, $2) as a', [company, outboxId])
    expect(assessment.a.code).toBeNull()
    expect(await approve(caseId, exception())).toMatchObject({ released: true })
  })

  it('meddelande utan renderad payload godkänns inte', async () => {
    const { caseId, outboxId } = await held({ code: 'Z13', sender: ESCO, operationId: await permission() })
    await db.query(`update public.ediel_messages set raw_payload = null where id = (select ediel_message_id from public.ediel_outbox where id = $1)`, [outboxId])
    await expect(approve(caseId, exception())).rejects.toThrow('restriction_ediel_rendered_message_missing')
  })
})
