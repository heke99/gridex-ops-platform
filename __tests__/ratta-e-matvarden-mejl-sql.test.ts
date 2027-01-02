// Hela kedjan för mätvärden via mejl mot hela schemat: nej, ärende, mejl, svar, förslag, godkännande och sent Ediel-svar.
import { normalizeAndStoreMeteringValue } from '@/lib/metering/normalizeMeteringValues'
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addBusinessDays } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const state = vi.hoisted(() => ({ client: null as unknown, sent: [] as Array<{ to: string; subject: string; text?: string; idempotencyKey?: string }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => (state.client as { from: (t: string) => unknown }).from(table), rpc: (name: string, args: unknown) => (state.client as { rpc: (n: string, a: unknown) => unknown }).rpc(name, args) } }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (mail: { to: string; subject: string }) => { state.sent.push(mail); return { providerMessageId: `prov-${state.sent.length}` } } }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'ok', company_status: 'active' }) }))
// Rutten körs på riktigt. De andra spårens steg i den prövas i egna prov och är tomma här; påminnelserna och mätvärdesärendena är riktiga.
const idle = vi.hoisted(() => async () => ({ ok: true }))
vi.mock('@/lib/ediel/flows/supplyMarketTransition', () => ({ advanceSupplyMarketDeadlines: idle }))
vi.mock('@/lib/ediel/permissions/permissionMarketTransition', () => ({ advancePermissionMarketDeadlines: idle }))
vi.mock('@/lib/customer-operations/automation', () => ({ processCustomerOperationJobs: idle }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({ validateAutomationUserConfig: async () => ({ ok: false, issue: 'saknas', message: null, userId: null }) }))
vi.mock('@/lib/customer-operations/facilityLookupEdifactDispatch', () => ({ processReadyFacilityLookupEdifactDispatches: idle }))
vi.mock('@/lib/ediel/intent/resumeStuckIntents', () => ({ resumeStuckEdielIntents: idle }))
vi.mock('@/lib/ediel/operations/z01ResponseSlaWatchdog', () => ({ runZ01ResponseSlaWatchdog: idle }))
vi.mock('@/lib/operations/powerOfAttorneyExpiry', () => ({ expireOverduePowersOfAttorney: idle }))
vi.mock('@/lib/operations/supplierSwitchActivationSweep', () => ({ processReadySupplierSwitchActivations: idle }))
vi.mock('@/lib/website/customerApplicationReconciliation', () => ({ reconcileCustomerApplicationContinuationJobs: idle }))
vi.mock('@/lib/customer-contracts/releaseWaitingNewBusiness', () => ({ releaseWaitingNewBusiness: idle }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ processPendingContractConfirmations: idle }))
vi.mock('@/lib/website/legacyFacilityRequestReconciliation', () => ({ reconcileLegacyFacilityRequestLinks: idle }))
vi.mock('@/lib/energy/pendingExactAddressResolution', () => ({ processPendingExactAddressResolutions: idle }))
vi.mock('@/lib/ediel/sla/checkAckDeadlines', () => ({ checkAckDeadlines: idle }))
vi.mock('@/lib/ediel/operations/businessExpectationSweep', () => ({ sweepEdielBusinessExpectations: idle }))
vi.mock('@/lib/customer-notifications/assignedSupplyDelivery', () => ({ reconcileAssignedSupplyDeliveries: idle, startAssignedSupplyInformationDurably: idle }))
vi.mock('@/lib/customer-legal/contractEndNotices', () => ({ runContractEndNotices: idle }))
vi.mock('@/lib/ediel/reviews/ruleReviewSweep', () => ({ runRuleReviewSweep: idle }))
vi.mock('@/lib/production/finalPayouts', () => ({ runProductionFinalPayouts: idle, runProductionSpecifications: idle }))
vi.mock('@/lib/ediel/retention/decisionEvidenceRetention', () => ({ advanceCompletedWitnessDisposition: idle, advanceCompletedParent: idle }))
import { NextRequest } from 'next/server'
import { GET as cronRoute } from '@/app/api/internal/customer-operations/cron/route'
import { POST as outboxRoute } from '@/app/api/internal/manual-email/outbox/process/route'
import { ingestManualInboundEmail } from '@/lib/inbound-mail/manualInboundIngestion'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { requestMeteringValuesByMail, runMeteringMailSweep } from '@/lib/metering/mailRequest/worker'
import { hasOpenMeteringCase, meteringMailRpc } from '@/lib/metering/mailRequest/store'
import { listMeteringCases, readCustomerMetering } from '@/lib/metering/mailRequest/cases'

const id = (n: number) => `e5550000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), customer = id(3), foreign = id(4), site = id(5), point = id(6), owner = id(7), request = id(8), e73 = id(9), answer = id(10), contract = id(11), supply = id(12)
const handler = id(20), companyOwner = id(21), both = id(22), superadmin = id(23), reader = id(24), foreignHandler = id(25)
const FACILITY = '735999000000000017'
const START = '2026-10-31T23:00:00+00:00', END = '2026-11-30T23:00:00+00:00'
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const theCase = async () => (await rows<Record<string, never> & { id: string; status: string; step: string; action_code: string | null; reason_text: string; action_text: string | null; updated_at: Date; information_request_id: string | null }>('select * from public.metering_request_cases'))[0]
const sweep = async (now?: Date) => { const result = await runMeteringMailSweep({ now }); expect(result.errors).toEqual([]); return result }
const send = async () => { const result = await processManualEmailOutbox(); return result }
const aperak = (error: string, field: string) => `UNA:+.? 'UNH+1+APERAK:D:96A:UN'BGM+313+X+27'ERC+${error}::260'FTX+AAO++${field}::260+TEXT'UNT+5+1'`
const refuse = (raw: string, family = 'APERAK', ack = answer) => seed(`
  update public.ediel_messages set ack_outcome = 'negative', related_message_id = '${ack}' where id = '${e73}';
  update public.grid_owner_data_requests set status = 'failed' where id = '${request}' and '${family}' <> 'UTILTS_ERR';
  insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_received_at)
    values ('${ack}', '${A}', 'inbound', '${family}', '${family}', 'production', $raw$${raw}$raw$, now())`)
const turnOn = () => meteringMailRpc('gridex_metering_mail_set_sending_v1', { p_company_id: A, p_actor_user_id: superadmin, p_enabled: true })
const TECHNICAL = aperak('42', '202')
const csv = (rowsText: string, facility = FACILITY) => Buffer.from(`Anläggnings-id;Från;Till;Förbrukning (kWh)\r\n${rowsText.replaceAll('@', facility)}`)
const MONTH = '@;2026-11-01;2026-11-30;812,4\r\n'
async function reply(n: number, file: Buffer | null, options: { filename?: string; credible?: boolean; held?: string[]; from?: string; body?: string; proof?: string } = {}) {
  const info = (await theCase()).information_request_id
  const attachments = file ? [{ mimePart: 2, filename: options.filename ?? 'svar.csv', contentType: 'text/csv', sizeBytes: file.length, sourceRole: 'attachment', sha256: createHash('sha256').update(file).digest('hex'), contentBase64: file.toString('base64') }] : []
  const from = options.from ?? 'nat@example.test', extracted = { sender_credible: options.credible ?? true, ...(options.from ? { sender_verification: { version: 1, status: options.proof ?? 'verified', method: 'dkim', from_email: from } } : {}) }
  const evidence = options.held ? { unverified_candidate: { requestId: info, companyId: A }, source_review_reasons: options.held } : {}
  await seed(`insert into public.manual_inbound_messages(id, company_id, request_id, from_email, body_text, attachments, extracted_payload, correlation_evidence, resolution_status)
    values ('${id(n)}', ${options.held ? 'null, null' : `'${A}', '${info}'`}, '${from}', '${options.body ?? 'Se bilaga'}', '${JSON.stringify(attachments)}', '${JSON.stringify(extracted)}', '${JSON.stringify(evidence)}', '${options.held ? 'unmatched' : 'matched'}')`)
}
const proposal = async () => (await rows<{ id: string; rows_hash: string; status: string; issues: Array<{ text: string }>; value_rows: unknown[] }>('select * from public.metering_mail_proposals order by created_at desc'))[0]
const approve = async (actor: string, company = A) => { const p = await proposal(); return meteringMailRpc<{ saved: number; skipped: number; complete: boolean }>('gridex_approve_metering_mail_proposal_v1', { p_company_id: company, p_proposal_id: p.id, p_actor_user_id: actor, p_rows_hash: p.rows_hash }) }
/** Nätägarens värde sparas med den vanliga funktionen, med alla tabellens regler påslagna. */
const edielValue = async (n: number, start: string, end: string, kwh: number) => {
  await seed(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment) values ('${id(n)}', '${A}', 'inbound', 'UTILTS', 'E66', 'production') on conflict do nothing`)
  expect(await normalizeAndStoreMeteringValue({ companyId: A, customerId: customer, siteId: site, meteringPointId: point, gridOwnerId: owner, periodStart: start, periodEnd: end, quantityKwh: kwh, resolution: 'P1M',
    readingType: 'consumption', direction: 'consumption', sourceType: 'ediel_utilts', sourceMessageId: id(n), sourceTransactionReference: `${n}-${start}` })).toMatchObject({ status: 'stored' })
}

/** Flyttar alla mejl bakåt så att begäran gick för exakt så många arbetsdagar sedan, även över helger. */
const age = async (businessDays: number, from: 'min' | 'max' = 'min') => {
  const today = stockholmDateForInstant(new Date()); let sent = today
  while (addBusinessDays(sent, businessDays) > today) sent = addCalendarDays(sent, -1)
  // Flytta svenska kalenderdagar tillsammans. UTC-klockslaget 23.53 tillhör redan nästa svenska dag.
  await seed(`update public.manual_email_outbox set sent_at = (
    ('${sent}'::date + ((sent_at at time zone 'Europe/Stockholm')::date -
      (select (${from}(sent_at) at time zone 'Europe/Stockholm')::date from public.manual_email_outbox)))
    + time '12:00') at time zone 'Europe/Stockholm' where sent_at is not null`)
}

beforeAll(async () => {
  process.env.GRIDEX_MANUAL_OPS_ENVIRONMENT = 'production'
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.jwt.claim.role', 'service_role', false)`)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.finance_class_catalog', 'gridex_ediel_retention.invoice_file_catalog'])
  state.client = pgliteServiceClient(() => db)
  for (const name of [
    '20270120679400_correction_task_on_finalized_underlay',
    '20270120679850_metering_mail_cases',
    '20270120680500_billing_month_same_clock_after_end',
    '20270120680501_portal_month_same_clock_after_end',
    '20270120680502_production_market_day',
    '20270120680503_negative_spot_market_day',
    '20270120680510_estimated_consumption_billing',
    '20270120680511_contract_notice_days',
    '20270120680515_mail_values_to_billing',
    '20270120680520_stopped_mail_ways_out',
    '20270120680658_shared_outbound_pause',
    '20270120680665_mail_pause_reason',
  ]) await applyForwardMigration(db, name)
  // Leveransens eget Ediel-underlag prövas i egna prov. Här gäller det att källan mejl prövas på riktigt.
  await db.exec(`create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz) returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$`)
  await seed(`
    insert into public.companies(id, name, legal_name, org_number, status, is_active) values ('${A}', 'Bolag A', 'Bolag A AB', '556000-0000', 'active', true), ('${B}', 'Bolag B', 'Bolag B AB', null, 'active', true);
    insert into public.customers(id, company_id, status, first_name, last_name, email) values ('${customer}', '${A}', 'active', 'Kund', 'Exempel', 'kund@example.test'), ('${foreign}', '${B}', 'active', 'Annan', 'Person', null);
    insert into public.grid_owners(id, name, owner_code, verified_for_customer_flow, verification_status, technical_owner_only) values ('${owner}', 'Exempelnät', 'EXN', true, 'verified', false);
    insert into public.platform_market_actors(id, name, status, match_status, verified_at) values ('${id(29)}', 'Exempelnät', 'active', 'verified', now());
    insert into public.platform_actor_roles(actor_id, actor_role) values ('${id(29)}', 'grid_owner');
    update public.grid_owners set platform_market_actor_id = '${id(29)}', is_active = true where id = '${owner}';
    insert into public.customer_sites(id, company_id, customer_id, grid_owner_id, facility_id) values ('${site}', '${A}', '${customer}', '${owner}', '${FACILITY}');
    insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, grid_owner_id, metering_point_id, meter_point_id, grid_area_code) values ('${point}', '${A}', '${customer}', '${site}', '${site}', '${owner}', '${FACILITY}', '${FACILITY}', 'NÄT');
    insert into public.customer_contracts(id, company_id, customer_id, status) values ('${contract}', '${A}', '${customer}', 'active');
    insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, customer_contract_id, start_date, status) values ('${supply}', '${A}', '${customer}', '${point}', '${contract}', '${contract}', '2026-01-01', 'active');
    insert into public.manual_communication_mailboxes(company_id, mailbox_name, mailbox_type, environment, from_email, reply_to_email, is_active, is_verified, verified_at)
      values ('${A}', 'Drift', 'general_manual_operations', 'production', 'drift@example.test', 'svar@example.test', true, true, now());
    insert into auth.users(id) select unnest(array['${handler}','${companyOwner}','${both}','${superadmin}','${reader}','${foreignHandler}']::uuid[]);
    insert into public.permissions(id, key, name, is_active) values ('${id(30)}', 'metering.write', 'metering.write', true), ('${id(31)}', 'metering.read', 'metering.read', true) on conflict do nothing;
    insert into public.roles(id, key, name) values ('${id(32)}', 'operations_agent', 'operations_agent'), ('${id(33)}', 'company_admin', 'company_admin'), ('${id(34)}', 'customer_service', 'customer_service') on conflict do nothing;
    insert into public.role_permissions(role_id, permission_id) select r.id, p.id from public.roles r, public.permissions p where (r.key in ('operations_agent', 'company_admin') and p.key in ('metering.write', 'metering.read')) or (r.key = 'customer_service' and p.key = 'metering.read') on conflict do nothing;
    insert into public.company_memberships(company_id, user_id, status, is_active, role) values ('${A}', '${handler}', 'active', true, 'operations_agent'), ('${A}', '${companyOwner}', 'active', true, 'company_admin'), ('${A}', '${both}', 'active', true, 'company_admin'), ('${A}', '${reader}', 'active', true, 'customer_service'), ('${B}', '${foreignHandler}', 'active', true, 'operations_agent');
    insert into public.user_roles(user_id, company_id, role_id, role, status, is_active) select u, c, r.id, r.key, 'active', true from (values ('${handler}'::uuid, '${A}'::uuid, 'operations_agent'), ('${companyOwner}', '${A}', 'company_admin'), ('${both}', '${A}', 'company_admin'), ('${reader}', '${A}', 'customer_service'), ('${foreignHandler}', '${B}', 'operations_agent')) x(u, c, k) join public.roles r on r.key = k;
    insert into public.admin_users(user_id, role, is_active) values ('${superadmin}', 'super_admin', true);
    insert into public.user_permissions(user_id, company_id, permission_id, permission_key) select '${both}', '${A}', id, key from public.permissions where key = 'metering.write';
    update auth.users set email_confirmed_at = now() where id::text like 'e5550000%';
    insert into public.user_profiles(id, user_status) select id, 'active' from auth.users where id::text like 'e5550000%' on conflict (id) do update set user_status = 'active'`)
}, 120_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  state.sent.length = 0
  await seed(`
    update public.metering_points set estimated_annual_consumption_kwh = null; delete from gridex_billing_source.mail_value_receipts; delete from gridex_billing_source.mail_source_receipts; delete from gridex_billing_source.annual_consumption_statements; delete from public.metering_mail_deferrals; delete from public.normalized_metering_values; delete from public.metering_value_sources; delete from public.grid_owner_data_requests where id::text like 'f5550000%';
    delete from public.metering_mail_value_differences; delete from public.metering_mail_proposals; delete from public.metering_request_case_events; delete from public.metering_request_cases; delete from public.metering_mail_settings;
    delete from public.manual_email_outbox; delete from public.manual_inbound_messages; delete from public.grid_owner_information_requests; delete from public.customer_data_tasks; delete from public.normalized_metering_values; delete from public.metering_values;
    delete from public.ediel_unresolved_items; delete from public.ediel_messages; delete from public.grid_owner_data_requests; delete from public.grid_owner_contact_channels; delete from public.customer_cases;
    update public.companies set billing_settings = '{}'; update public.customer_contracts set withdrawal_requested_at = null; update public.customer_sites set protected_identity = false; update public.customer_supply_periods set end_date = null, status = 'active';
    insert into public.grid_owner_contact_channels(grid_owner_id, channel_type, email, is_enabled, is_verified, verified_at) values ('${owner}', 'facility_information_request', 'matvarden@example.test', true, true, now());
    insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, grid_owner_id, request_scope, status, sent_at, request_payload, requested_period_start, requested_period_end)
      values ('${request}', '${A}', '${customer}', '${site}', '${point}', '${owner}', 'meter_values', 'sent', now(), '{"requested_period_start":"2026-10-31T23:00:00.000Z","requested_period_end":"2026-11-30T23:00:00.000Z","requested_resolution":"month"}', '2026-10-31', '2026-11-30');
    insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, grid_owner_data_request_id, message_sent_at) values ('${e73}', '${A}', 'outbound', 'UTILTS', 'E73', 'production', '${request}', now())`)
})

describe('nej från nätägaren', () => {
  it('fel hos oss blir ett ärende med orsak och aldrig ett mejl, även när utskick är på', async () => {
    await turnOn(); await refuse(aperak('42', '209')); await sweep(); await send()
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', step: 'nekat', action_code: 'ratta_uppgift', reason_text: 'Nätägaren nekade. Anläggnings-id godtogs inte.' })
    expect([state.sent, await rows('select 1 from public.manual_email_outbox')]).toEqual([[], []])
    expect(await hasOpenMeteringCase(A, point, { start: START, end: END })).toBe(true)
  })
  it('en okänd orsak blir ett ärende utan mejl', async () => {
    await turnOn(); await refuse(aperak('42', '999')); await sweep(); await send()
    expect((await theCase()).action_code).toBe('las_nej'); expect(state.sent).toEqual([])
  })
  it('ett avvisande svar visar nej även på begäran, som annars stod kvar som skickad', async () => {
    await refuse(`UNA:+.? 'UNH+1+UTILTS:D:02B:UN'STS+E01::260+41::260+E50::260'UNT+3+1'`, 'UTILTS_ERR'); await sweep()
    expect(await rows('select status, failure_reason from public.grid_owner_data_requests')).toEqual([{ status: 'failed', failure_reason: 'Nätägaren nekade. Perioden godtogs inte.' }])
  })
  it('dubbelt nej ger ett ärende och ett mejl', async () => {
    await turnOn(); await refuse(TECHNICAL); await sweep(); await refuse(TECHNICAL, 'APERAK', id(40)); await sweep(); await sweep(); await send(); await sweep(); await send()
    expect(await rows('select 1 from public.metering_request_cases')).toHaveLength(1)
    expect(state.sent).toHaveLength(1)
    expect(await rows(`select 1 from public.metering_request_case_events where source_key like 'nej:%'`)).toHaveLength(2)
  })
  it('kopplar inte ett svar från ett annat bolag', async () => {
    await refuse(TECHNICAL); await seed(`update public.ediel_messages set company_id = '${B}' where id = '${answer}'`); await sweep()
    expect(await theCase()).toBeUndefined()
  })
})

describe('nätägarens fil godkändes inte', () => {
  const rejectFile = (n: number, company = A) => seed(`insert into public.ediel_unresolved_items(id, company_id, source_message_id, issue_type, severity, environment, reason, extracted_identifiers, status)
    values ('${id(n)}', '${company}', '${id(n + 1)}', 'business_match_or_authorization', 'warning', 'production', 'Serien kunde inte godkännas.', '${JSON.stringify({ reason: 'e66_request_series_rejected', dataRequestId: request, rejectedSeries: ['1'], storedSeries: [] })}', 'open')`)
  const items = () => rows('select status, resolution_status from public.ediel_unresolved_items order by id')
  it('ger ett mejl en gång och ärendet stängs först när värdena har kommit', async () => {
    await turnOn(); await rejectFile(80); await sweep(); await rejectFile(82); await sweep(); await send(); await sweep(); await send()
    expect(await theCase()).toMatchObject({ status: 'vantar_pa_svar', reason_text: 'Nätägaren svarade, men värdena i filen kunde inte godkännas.' })
    expect(await rows('select 1 from public.metering_request_cases')).toHaveLength(1)
    expect(state.sent).toHaveLength(1)
    const waiting = { status: 'open', resolution_status: null }
    expect(await items()).toEqual([waiting, waiting])
    await edielValue(53, START, '2026-11-15T23:00:00+00:00', 400); await sweep()
    expect(await items()).toEqual([waiting, waiting])
    await edielValue(53, '2026-11-15T23:00:00+00:00', END, 410); await sweep()
    expect((await theCase()).status).toBe('lost')
    const closed = { status: 'resolved', resolution_status: 'values_received' }
    expect(await items()).toEqual([closed, closed])
  })
  it('i ett annat bolag påverkar inte begäran', async () => {
    await turnOn(); await rejectFile(84, B); await sweep(); await send()
    expect([await theCase(), state.sent]).toEqual([undefined, []])
  })
})

describe('mejlet', () => {
  it('är avstängt tills superadmin slår på det, och skickas då en gång med rätt innehåll', async () => {
    await refuse(TECHNICAL); await sweep(); await send()
    expect([(await theCase()).action_code, state.sent]).toEqual(['utskick_avstangt', []])
    await expect(meteringMailRpc('gridex_metering_mail_set_sending_v1', { p_company_id: A, p_actor_user_id: handler, p_enabled: true })).rejects.toThrow(/forbidden/)
    await turnOn(); await sweep()
    expect(await theCase()).toMatchObject({ status: 'pagar', action_code: null })
    expect((await send()).sent).toBe(1); await sweep(); await sweep(); await send()
    expect(state.sent).toHaveLength(1)
    expect(state.sent[0].to).toBe('matvarden@example.test')
    for (const part of [FACILITY, 'NÄT', '2026-11-01 00:00 till 2026-12-01 00:00', 'svar@example.test']) expect(state.sent[0].text).toContain(part)
    expect(JSON.stringify(state.sent[0])).not.toMatch(/Kund Exempel|kund@example/)
    expect(await theCase()).toMatchObject({ status: 'vantar_pa_svar', step: 'mejlat' })
    // Kundens och anläggningens egna uppgifter rörs inte av en begäran om mätvärden.
    expect(await rows(`select facility_data_status from public.customer_sites`)).toEqual([{ facility_data_status: 'unverified' }])
  })
  it('databasen stoppar ett köat mejl om utskick stängs av innan det går', async () => {
    await turnOn(); await refuse(TECHNICAL); await sweep()
    await meteringMailRpc('gridex_metering_mail_set_sending_v1', { p_company_id: A, p_actor_user_id: superadmin, p_enabled: false })
    await send(); expect(state.sent).toEqual([])
    await sweep(); expect((await theCase()).action_code).toBe('utskick_avstangt')
    await turnOn(); await sweep(); await send(); expect(state.sent).toHaveLength(1)
  })
  it('saknad adress blir en tydlig uppgift och mejlet går när adressen finns', async () => {
    await turnOn(); await seed('delete from public.grid_owner_contact_channels'); await refuse(TECHNICAL); await sweep(); await sweep()
    expect((await theCase()).action_code).toBe('adress_saknas')
    expect(await rows('select description from public.customer_data_tasks')).toEqual([{ description: 'Fyll i och kontrollera nätägarens mejladress. En begäran om mätvärden väntar på den.' }])
    await seed(`insert into public.grid_owner_contact_channels(grid_owner_id, channel_type, email, is_enabled, is_verified, verified_at) values ('${owner}', 'facility_information_request', 'ny@example.test', true, true, now())`)
    await sweep(); await send(); expect(state.sent.map(mail => mail.to)).toEqual(['ny@example.test'])
  })
  it.each([
    ['kunden har ångrat sig', `update public.customer_contracts set withdrawal_requested_at = now()`, 'kunden_angrat'],
    ['ångern är registrerad som ärende', `insert into public.customer_cases(company_id, customer_id, customer_contract_id, case_type, status, title) values ('${A}', '${customer}', '${contract}', 'withdrawal', 'open', 'Ånger')`, 'kunden_angrat'],
    ['leveransen täcker inte perioden', `update public.customer_supply_periods set end_date = '2026-11-10', status = 'ended'`, 'leverans_saknas'],
    ['kunden är skyddad', 'update public.customer_sites set protected_identity = true', 'skyddad_kund'],
  ])('skickas inte när %s, inte ens när det redan ligger i kö', async (_name, change, code) => {
    await turnOn(); await refuse(TECHNICAL); await sweep()
    expect(await rows(`select 1 from public.manual_email_outbox where status = 'queued'`)).toHaveLength(1)
    await seed(change); await send(); expect(state.sent).toEqual([])
    await sweep(); expect((await theCase()).action_code).toBe(code)
  })
  it('stoppas när Ediel-värden kommer, och ärendet löses', async () => {
    await turnOn(); await refuse(TECHNICAL); await sweep(); await edielValue(50, START, END, 800); await sweep(); await send()
    expect(await theCase()).toMatchObject({ status: 'lost', step: 'klart', resolution_note: 'Värdena kom från nätägaren på vanligt sätt.' })
    expect([state.sent, await rows('select status, last_error_code from public.manual_email_outbox')]).toEqual([[], [{ status: 'failed', last_error_code: 'metering_case_stopped' }]])
  })
  it('testmiljöns begäran går aldrig till den riktiga nätägaren', async () => {
    await turnOn(); await refuse(TECHNICAL); await seed(`update public.ediel_messages set environment = 'test'`); await sweep(); await send()
    expect([(await theCase()).action_code, state.sent]).toEqual(['testmiljo', []])
  })
  it('påminner två gånger med mellanrum och lämnar sedan över till en person', async () => {
    await turnOn(); await refuse(TECHNICAL); await sweep(); await send()
    const day = async (businessDays: number) => { await age(businessDays); await sweep(); await send(); await sweep() }
    await day(4); expect(state.sent).toHaveLength(1)
    await day(5); expect(state.sent).toHaveLength(2)
    await day(9); expect(state.sent).toHaveLength(2)
    await day(10); expect(state.sent).toHaveLength(3)
    expect(state.sent[2].text).toContain('sista påminnelse')
    await day(15); await day(20); expect(state.sent).toHaveLength(3)
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', action_code: 'inget_mejlsvar' })
  })
})

describe('uteblivet svar och eget val', () => {
  const silent = () => seed(`update public.ediel_messages set message_sent_at = now() - interval '20 days'`)
  it('föreslår mejl efter fristen men skickar inte självt', async () => {
    await turnOn(); await sweep(); expect(await theCase()).toBeUndefined()
    await silent(); await sweep(); await send()
    expect([await theCase(), state.sent]).toMatchObject([{ status: 'behover_atgard', action_code: 'foresla_mejl' }, []])
    await requestMeteringValuesByMail({ companyId: A, actorUserId: handler, caseId: (await theCase()).id }); await send()
    expect(state.sent).toHaveLength(1)
  })
  it('ett eget val för en begäran i testmiljön skickar inget', async () => {
    await turnOn(); await seed(`update public.ediel_messages set environment = 'test'`)
    await requestMeteringValuesByMail({ companyId: A, actorUserId: handler, dataRequestId: request }); await send()
    expect([(await theCase()).action_code, state.sent]).toEqual(['testmiljo', []])
  })
  it('handläggaren kan begära via mejl direkt och får inget andra mejl', async () => {
    await turnOn(); await requestMeteringValuesByMail({ companyId: A, actorUserId: handler, dataRequestId: request }); await send(); await sweep()
    const again = await requestMeteringValuesByMail({ companyId: A, actorUserId: handler, dataRequestId: request }); await send()
    expect([state.sent.length, again.message]).toEqual([1, 'Ett mejl är redan skickat för perioden. Inget nytt mejl skickas.'])
    await expect(requestMeteringValuesByMail({ companyId: B, actorUserId: foreignHandler, dataRequestId: request })).rejects.toThrow('hittades inte')
  })
})

describe('svaret', () => {
  const mailed = async () => { await turnOn(); await refuse(TECHNICAL); await sweep(); await send(); await sweep() }
  it('blir ett förslag, sparas först när en behörig godkänner och får källan mejl', async () => {
    await mailed(); await reply(60, csv(MONTH)); await sweep(); await sweep()
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', step: 'granska', action_code: 'granska_varden' })
    expect(await rows('select 1 from public.metering_values')).toEqual([])
    for (const actor of [reader, companyOwner, foreignHandler]) await expect(approve(actor)).rejects.toThrow(/forbidden/)
    await expect(approve(foreignHandler, B)).rejects.toThrow(/not_found/)
    expect(await approve(handler)).toMatchObject({ saved: 1, skipped: 0, complete: true })
    expect(await rows(`select source_system, value_kwh::float kwh, billing_status, billing_gate_status, is_current, raw_payload ->> 'inboundMessageId' original from public.metering_values`))
      .toEqual([{ source_system: 'mejl', kwh: 812.4, billing_status: 'pending_match', billing_gate_status: 'pending_match', is_current: true, original: id(60) }])
    expect(await theCase()).toMatchObject({ status: 'lost', step: 'klart' })
    expect(await approve(handler)).toMatchObject({ saved: 0, already: true })
    await sweep(); expect(await rows('select status from public.grid_owner_information_requests')).toEqual([{ status: 'completed' }])
    // Autopiloten begär inte samma period igen.
    expect(await hasOpenMeteringCase(A, point, { start: START, end: END })).toBe(true)
  })
  it('sent Ediel-värde ersätter mejlvärdet och skillnaden syns', async () => {
    await mailed(); await reply(61, csv(MONTH)); await sweep(); await approve(both)
    await edielValue(51, START, '2026-11-15T23:00:00+00:00', 400)
    expect(await rows('select 1 from public.metering_values where is_current')).toHaveLength(2)
    await edielValue(51, '2026-11-15T23:00:00+00:00', END, 410)
    expect(await rows(`select is_current, revision_status from public.metering_values where source_system = 'mejl'`)).toEqual([{ is_current: false, revision_status: 'replaced' }])
    const view = await readCustomerMetering({ companyId: A, customerId: customer })
    expect(view.differences).toMatchObject([{ mejlKwh: 812.4, edielKwh: 810 }])
    expect(view.values).toMatchObject([{ source: 'ediel', month: '2026-11', count: 2 }])
  })
  it('mejlvärden skriver aldrig över Ediel-värden som redan finns', async () => {
    await mailed(); await reply(62, csv('@;2026-11-01;2026-11-30;812,4\r\n')); await sweep(); await edielValue(52, START, END, 800)
    expect(await approve(handler)).toMatchObject({ saved: 0, skipped: 1 })
    expect(await rows(`select source_system from public.metering_values where is_current`)).toEqual([{ source_system: 'ediel_utilts' }])
  })
  it('fel anläggning i filen kan inte godkännas', async () => {
    await mailed(); await reply(63, csv(MONTH, '735999000000000024')); await sweep()
    expect(await proposal()).toMatchObject({ status: 'kan_inte_anvandas', value_rows: [], issues: [{ text: 'Filen gäller en annan anläggning.' }] })
    expect((await theCase()).action_code).toBe('las_svar')
    await expect(approve(handler)).rejects.toThrow(/not_approvable/)
  })
  it('ett svar från okänd avsändare blir inget förslag', async () => {
    await mailed(); await reply(64, csv(MONTH), { credible: false }); await reply(65, csv(MONTH), { held: ['sender_not_authenticated'] }); await sweep()
    expect(await proposal()).toBeUndefined()
  })
  it('en för stor fil från rätt avsändare läses bara om den namnger vår anläggning', async () => {
    await mailed(); await reply(66, Buffer.from('Från;Till;kWh\r\n2026-11-01;2026-11-30;5'), { held: ['document_text_limit'] }); await sweep()
    expect([await proposal(), (await theCase()).action_code]).toEqual([undefined, 'svar_hos_plattform'])
    await reply(67, csv(MONTH), { held: ['document_text_limit'] }); await sweep()
    expect([(await proposal()).status, (await theCase()).action_code]).toEqual(['forslag', 'granska_varden'])
  })
  it('stoppar godkännande av annat än det som visades', async () => {
    await mailed(); await reply(68, csv(MONTH)); await sweep(); const p = await proposal()
    await expect(meteringMailRpc('gridex_approve_metering_mail_proposal_v1', { p_company_id: A, p_proposal_id: p.id, p_actor_user_id: handler, p_rows_hash: 'annat' })).rejects.toThrow(/not_approvable/)
  })
})

describe('roller, arkiv och gemensam form', () => {
  const decide = (actor: string, decision: string, note: string | null = 'Klart per telefon', company = A) => theCase().then(row => meteringMailRpc('gridex_metering_mail_decide_v1', { p_company_id: company, p_case_id: row.id, p_actor_user_id: actor, p_decision: decision, p_note: note }))
  it('bolagsägare läser, handläggare och superadmin gör, och dubbel roll räknas', async () => {
    const can = (actor: string, company = A) => meteringMailRpc('gridex_metering_mail_can_handle_v1', { p_actor_user_id: actor, p_company_id: company })
    expect(await Promise.all([can(companyOwner), can(reader), can(foreignHandler), can(handler), can(both), can(superadmin), can(superadmin, B), can(handler, B)])).toEqual([false, false, false, true, true, true, true, false])
    expect(await rows(`select public.gridex_actor_has_company_permission('${companyOwner}', '${A}', 'metering.write') r`)).toEqual([{ r: true }])
  })
  it('löst ärende arkiveras med tid, raderas inte och kan öppnas igen av behörig', async () => {
    await refuse(aperak('42', '209')); await sweep()
    await expect(decide(companyOwner, 'los')).rejects.toThrow(/forbidden/); await expect(decide(handler, 'los', '')).rejects.toThrow(/note_required/); await expect(decide(foreignHandler, 'los', 'Fel bolag', B)).rejects.toThrow(/not_found/)
    await decide(handler, 'los'); await sweep()
    const archived = await listMeteringCases({ companyId: A }, { arkiv: true })
    expect(archived).toMatchObject([{ typ: 'matvarden', kund: { id: customer, namn: 'Kund Exempel' }, bolag: { id: A, namn: 'Bolag A' }, natagare: { id: owner, namn: 'Exempelnät' }, status: 'löst', steg: 'Klart', orsak: 'Nätägaren nekade. Anläggnings-id godtogs inte.' }])
    expect(archived[0].lostTid).toBeTruthy(); expect(archived[0].lank).toContain(`/admin/customers/${customer}`)
    expect(await listMeteringCases({ companyId: A }, { arkiv: false })).toEqual([]); expect(await listMeteringCases({ companyId: B })).toEqual([]); expect(await listMeteringCases({ companyId: null })).toHaveLength(1)
    await expect(decide(companyOwner, 'oppna')).rejects.toThrow(/forbidden/)
    await decide(handler, 'oppna'); await sweep()
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', resolved_at: null })
    const direct = db.transaction(async tx => { await tx.exec('set local role service_role'); await tx.exec('delete from public.metering_request_cases') })
    await expect(direct).rejects.toThrow(/permission denied/)
  })
  it('skyddad kund namnges inte i listan', async () => {
    await refuse(TECHNICAL); await sweep(); await seed('update public.customer_sites set protected_identity = true')
    expect((await listMeteringCases({ companyId: A }))[0].kund.namn).toBe('Skyddad kund')
  })
  it('inloggade webbroller når inte tabellerna direkt', async () => {
    for (const table of ['metering_request_cases', 'metering_mail_proposals', 'metering_mail_settings']) expect(await rows(`select has_table_privilege('authenticated', 'public.${table}', 'select') a, has_table_privilege('anon', 'public.${table}', 'select') b`)).toEqual([{ a: false, b: false }])
  })
})

it('alla nya tabeller är klassade, låsta för webbroller och har bolaget i varje unik nyckel', async () => {
  const tables = await rows<{ t: string; kind: string | null; rls: boolean }>(`select c.relname t, k.kind, c.relrowsecurity rls from pg_class c left join public.platform_table_classification k on k.table_name = c.relname
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and (c.relname like 'metering\\_mail\\_%' or c.relname like 'metering\\_request\\_case%') order by 1`)
  expect(tables).toEqual(['metering_mail_deferrals', 'metering_mail_proposals', 'metering_mail_settings', 'metering_mail_value_differences', 'metering_request_case_events', 'metering_request_cases'].map(t => ({ t, kind: 'tenant', rls: true })))
  expect(await rows(`select i.relname from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class c on c.oid = x.indrelid where x.indisunique and not x.indisprimary
    and (c.relname like 'metering\\_mail\\_%' or c.relname like 'metering\\_request\\_case%' or i.relname = 'grid_owner_information_requests_metering_case_uidx') and pg_get_indexdef(x.indexrelid) not like '%company_id%'`)).toEqual([])
})

describe('bolag som bara gör interna utkast', () => {
  const drafts = (mode: 'internal' | null, company = A) => seed(`update public.companies set billing_automation_enabled = ${mode !== null},
    billing_settings = ${mode ? `'${JSON.stringify({ monthly_drafts: { company_id: company, mode, environment: 'production' } })}'` : `'{}'`} where id = '${company}'`)
  const nothing = async () => expect([state.sent, await rows('select 1 from public.manual_email_outbox'), await rows('select 1 from public.grid_owner_information_requests')]).toEqual([[], [], []])
  it('ger varken ärende, kö eller mejl trots att bolagets mejl är på', async () => {
    await turnOn(); await drafts('internal'); await refuse(TECHNICAL); await sweep(); await send(); await sweep()
    expect(await theCase()).toBeUndefined(); await nothing()
    await expect(requestMeteringValuesByMail({ companyId: A, actorUserId: handler, dataRequestId: request })).rejects.toThrow('metering_mail_internal_drafts')
    expect(await theCase()).toBeUndefined(); await nothing()
    await drafts(null); await sweep(); await send()
    expect(state.sent, 'när läget är avstängt går mejlet som vanligt').toHaveLength(1)
  })
  it('stoppar ett mejl som redan låg i kön och alla påminnelser', async () => {
    await turnOn(); await refuse(TECHNICAL); await sweep()
    expect(await rows(`select status from public.manual_email_outbox`)).toEqual([{ status: 'queued' }])
    await drafts('internal'); await send(); expect(state.sent).toEqual([])
    await sweep(); await send()
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', action_code: 'interna_utkast' }); expect(state.sent).toEqual([])
    await drafts(null); await sweep(); await send(); expect(state.sent).toHaveLength(1)
    await drafts('internal'); await age(5); await sweep(); await send(); expect(state.sent).toHaveLength(1)
  })
  it('ett annat bolags läge och ett bolag med fakturapartner påverkas inte', async () => {
    await turnOn(); await drafts('internal', B)
    await seed(`update public.companies set billing_settings = '{"monthly_drafts":{"provider":"file_export","environment":"production"}}' where id = '${A}'`)
    await refuse(TECHNICAL); await sweep(); await send(); expect(state.sent).toHaveLength(1)
  })
})

const snapshot = id(70), version = id(71), plan = id(72)
const CONTRACT_WITH_PRICE = `update public.customer_contracts set metering_point_id = '${point}', starts_at = '2026-01-01', contract_price_snapshot_id = '${snapshot}', price_area_used = 'SE3', termination_reason = null, status = 'active'`
beforeAll(() => seed(`
  insert into public.price_plan_versions(id, company_id, price_plan_id, version_number, status, locked_at, content_sha256) values ('${version}', '${A}', '${plan}', 1, 'active', now(), repeat('a', 64));
  insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, snapshot_json, snapshot_hash, valid_from, source, base_price_components_snapshot, price_components_snapshot) values ('${snapshot}', '${A}', '${customer}', '${contract}', '${version}', '{"price_area":"SE3"}', repeat('a', 64), '2026-01-01', 'signature_prepare', '[{"source_type":"fixed","weight_percent":100,"fixed_price_sek_per_kwh":1}]', '[]')`))

describe('hela kedjan genom de riktiga rutterna', () => {
  const call = (path: string, method: 'GET' | 'POST') => new NextRequest(`https://ops.example${path}`, { method, headers: { authorization: 'Bearer hemlig-i-prov' } })
  const cron = async () => {
    process.env.CUSTOMER_OPERATION_CRON_SECRET = 'hemlig-i-prov'
    const response = await cronRoute(call('/api/internal/customer-operations/cron', 'GET')), body = await response.json()
    expect([response.status, body.result.meteringMailCases.errors]).toEqual([200, []])
  }
  const outbox = async () => {
    process.env.MANUAL_EMAIL_OUTBOX_CRON_SECRET = 'hemlig-i-prov'
    expect((await outboxRoute(call('/api/internal/manual-email/outbox/process', 'POST'))).status).toBe(200)
  }
  const answer = async (file: Buffer) => {
    const from = 'matvarden@example.test'
    return ingestManualInboundEmail({ mailbox: 'svar@example.test', mailboxCompanyId: A, fromEmail: from, toEmail: 'svar@example.test', subject: `Re: ${state.sent[0].subject}`, bodyText: 'Hej! Värdena finns i filen.', providerMessageId: `<${createHash('sha256').update(file).digest('hex').slice(0, 12)}@example.test>`,
      attachments: [{ mimePart: 2, filename: 'svar.csv', contentType: 'text/csv', sizeBytes: file.length, sourceRole: 'attachment', sha256: createHash('sha256').update(file).digest('hex'), contentBase64: file.toString('base64') }],
      senderVerification: { version: 1, status: 'verified', method: 'dkim', from_email: from, signing_domain: 'example.test', raw_sha256: 'a'.repeat(64), signed_headers: ['from', 'subject', 'content-type', 'content-transfer-encoding', 'mime-version'] } as never })
  }
  it('en stor fil med timvärden från nätägaren blir ett förslag genom den riktiga mejlmottagningen', async () => {
    await seed(`update public.grid_owner_data_requests set request_payload = request_payload || '{"requested_resolution":"hour"}'`)
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron(); expect(state.sent).toHaveLength(1)
    const stamp = (at: number) => new Date(at + 3_600_000).toISOString().slice(0, 16).replace('T', ' ')
    const first = Date.parse(START), hours = Array.from({ length: 720 }, (_, hour) => `@;${stamp(first + hour * 3_600_000)};${stamp(first + (hour + 1) * 3_600_000)};1,5\r\n`).join('')
    await answer(csv(hours)); await cron()
    expect(await theCase(), JSON.stringify(await rows('select processing_state, correlation_evidence from public.manual_inbound_messages')).slice(0, 1500)).toMatchObject({ step: 'granska', action_code: 'granska_varden' })
    expect((await proposal()).value_rows).toHaveLength(720)
  })
  it('månadens värde från nätägaren går från nej till fakturerbart helt utan en person', async () => {
    await seed(`update public.metering_points set estimated_annual_consumption_kwh = 9600; ${CONTRACT_WITH_PRICE}`)
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron()
    await answer(csv(MONTH)); await cron()
    expect(await theCase()).toMatchObject({ status: 'lost', step: 'klart' })
    expect(await rows('select source_system, billing_status from public.metering_values')).toEqual([{ source_system: 'mejl', billing_status: 'billable' }])
    await cron(); await outbox(); expect(state.sent).toHaveLength(1)
  })
  it('en fil om en annan anläggning ger inget förslag', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron()
    await answer(csv(MONTH, '735999888888888881')); await cron()
    expect((await theCase()).action_code).toBe('svar_hos_plattform')
    expect(await rows(`select 1 from public.metering_mail_proposals where status = 'forslag'`)).toEqual([])
  })
  it('en köad påminnelse skickas inte när svaret har kommit, varken före eller efter att svaret har lästs', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron(); await age(5); await cron()
    expect(await rows(`select 1 from public.manual_email_outbox where status = 'queued'`)).toHaveLength(1)
    await seed(`update public.manual_email_outbox set status = 'blocked_tenant_state' where status = 'queued'`)
    await answer(csv(MONTH))
    await expect(db.query(`update public.manual_email_outbox set status = 'queued' where status = 'blocked_tenant_state'`)).rejects.toThrow('metering_mail_blocked:svar_finns')
    await seed(`update public.manual_email_outbox set status = 'queued' where status = 'blocked_tenant_state'`)
    await outbox(); expect(state.sent).toHaveLength(1)
    await cron(); await outbox(); expect(state.sent).toHaveLength(1)
    expect((await theCase()).step).toBe('granska')
    expect(await rows(`select 1 from public.manual_email_outbox where status in ('queued', 'sending', 'blocked_tenant_state')`)).toEqual([])
  })
  it('en köad påminnelse stoppas även när svaret läses först', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron(); await age(5); await cron()
    await answer(csv(MONTH)); await cron()
    expect(await rows(`select status, last_error_code from public.manual_email_outbox order by created_at desc limit 1`)).toEqual([{ status: 'failed', last_error_code: 'metering_case_stopped' }])
    await outbox(); expect(state.sent).toHaveLength(1)
  })
  it('efter avvisade värden kan personalen be om det som saknas, och påminnelserna börjar om', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron(); await age(5); await cron(); await outbox(); expect(state.sent).toHaveLength(2)
    await answer(csv(MONTH)); await cron()
    const ask = async () => requestMeteringValuesByMail({ companyId: A, actorUserId: handler, caseId: (await theCase()).id, supplement: true })
    await expect(ask(), 'värdena ska granskas först').rejects.toThrow('supplement_unavailable')
    await meteringMailRpc('gridex_metering_mail_decide_v1', { p_company_id: A, p_case_id: (await theCase()).id, p_actor_user_id: handler, p_decision: 'avvisa', p_note: 'Fel nivå', p_proposal_id: (await proposal()).id })
    await cron(); await outbox(); expect(state.sent, 'inget går av sig självt').toHaveLength(2)
    expect((await readCustomerMetering({ companyId: A, customerId: customer })).cases[0]).toMatchObject({ kanKomplettera: true, kanMejla: false })
    await ask(); await cron(); await outbox(); await cron()
    expect(state.sent).toHaveLength(3); expect(state.sent[2].subject).toContain('Komplettering'); expect(state.sent[2].text).toContain('Tack för ert svar')
    expect(await theCase()).toMatchObject({ status: 'vantar_pa_svar', step: 'mejlat' })
    await cron(); await outbox(); expect(state.sent).toHaveLength(3)
    await age(5, 'max'); await cron(); await outbox(); await cron()
    expect(state.sent).toHaveLength(4); expect(state.sent[3].subject).toMatch(/påminnelse/i); expect(state.sent[3].text).not.toContain('sista')
    await answer(csv('@;2026-11-01;2026-11-30;810,0\r\n')); await cron()
    expect(await approve(handler)).toMatchObject({ saved: 1, complete: true })
  })
  it('när en del av värdena är godkänd begärs bara resten', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron(); await outbox(); await cron()
    await answer(csv('@;2026-11-01;2026-11-15;400\r\n')); await cron(); expect(await approve(handler)).toMatchObject({ complete: false })
    await requestMeteringValuesByMail({ companyId: A, actorUserId: handler, caseId: (await theCase()).id, supplement: true }); await outbox()
    expect(state.sent).toHaveLength(2); expect(state.sent[1].text).toContain('- från 2026-11-16 00:00 till 2026-12-01 00:00'); expect(state.sent[1].text).not.toContain('Alla värden')
  })
  it('trasiga begäranden blockerar inte kön utan får en uppgift', async () => {
    const broken = (n: number) => `f5550000-0000-4000-8000-${String(n).padStart(12, '0')}`
    await turnOn()
    await seed(Array.from({ length: 30 }, (_, i) => `insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, grid_owner_id, request_scope, status, sent_at, request_payload) values ('${broken(i)}', '${A}', '${customer}', '${site}', '${point}', '${owner}', 'meter_values', 'sent', now(), '{}');
      insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_received_at) values ('${broken(100 + i)}', '${A}', 'inbound', 'APERAK', 'APERAK', 'production', '${TECHNICAL.replaceAll("'", "''")}', now() - interval '2 days');
      insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, grid_owner_data_request_id, message_sent_at, ack_outcome, related_message_id) values ('${broken(200 + i)}', '${A}', 'outbound', 'UTILTS', 'E73', 'production', '${broken(i)}', now() - interval '3 days', 'negative', '${broken(100 + i)}');`).join(''))
    await refuse(TECHNICAL); await runMeteringMailSweep({ limit: 25 }); expect(await theCase()).toBeUndefined()
    await runMeteringMailSweep({ limit: 25 }); expect(await theCase()).toMatchObject({ step: 'nekat' })
    expect(await rows(`select 1 from public.customer_data_tasks where description like 'En begäran om mätvärden saknar en tydlig period%'`)).toHaveLength(1)
    expect((await runMeteringMailSweep({ limit: 100 })).unreadablePeriods).toBe(0)
  })
  it('första mejlet väntar på ägarens ja, och mejl som väntade samtidigt görs om efteråt', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron()
    // Den gemensamma spärren för första mejlet stoppar raden i kön med den här orsaken.
    await seed(`update public.manual_email_outbox set status = 'blocked_tenant_state', blocked_reason = 'first_mail_owner_consent_required'`)
    await cron(); await outbox(); expect(state.sent).toHaveLength(0)
    expect(await theCase()).toMatchObject({ action_code: 'forsta_mejlet' })
    expect((await theCase()).action_text).toContain('väntar på godkännande')
    expect(await rows('select 1 from public.manual_email_outbox'), 'inget nytt mejl utan ett skickat första mejl').toHaveLength(1)
    await seed(`insert into public.manual_email_outbox(id, company_id, to_email, subject, body_text, body_html, status, sent_at, recipient_resolution, idempotency_key) values ('${id(900)}', '${A}', 'annan@example.test', 'x', 'x', 'x', 'sent', now() + interval '1 second', '{"metering_case_id":"annat"}', 'metering-values:annat-arende')`)
    await cron(); await outbox(); expect(state.sent).toHaveLength(1)
    expect(await rows(`select status from public.manual_email_outbox where id <> '${id(900)}' order by created_at`)).toEqual([{ status: 'failed' }, { status: 'sent' }])
    await cron(); await outbox(); expect(state.sent).toHaveLength(1)
  })
  it('ett ja från ägaren släpper det väntande mejlet genom den vanliga kön', async () => {
    await turnOn(); await refuse(TECHNICAL); await cron()
    await seed(`update public.manual_email_outbox set status = 'blocked_tenant_state', blocked_reason = 'first_mail_owner_consent_required'`); await cron()
    await db.exec(`update public.manual_email_outbox set status = 'queued', blocked_reason = null`)
    await cron(); await outbox(); await cron(); expect(state.sent).toHaveLength(1)
    expect(await theCase()).toMatchObject({ status: 'vantar_pa_svar', action_code: null })
  })
  it('ett bolag med många begäranden stänger inte ute ett annat bolag', async () => {
    const other = (n: number) => `f5550000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const refused = (n: number, company: string, days: number) => `insert into public.grid_owner_data_requests(id, company_id, metering_point_id, customer_id, request_scope, status, sent_at, request_payload) values ('${other(n)}', '${company}', '${point}', '${customer}', 'meter_values', 'sent', now(), '{}');
      insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, message_received_at) values ('${other(500 + n)}', '${company}', 'inbound', 'APERAK', 'APERAK', 'production', now() - interval '${days} days');
      insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, grid_owner_data_request_id, message_sent_at, ack_outcome, related_message_id) values ('${other(700 + n)}', '${company}', 'outbound', 'UTILTS', 'E73', 'production', '${other(n)}', now() - interval '9 days', 'negative', '${other(500 + n)}');`
    await seed(Array.from({ length: 30 }, (_, n) => refused(n, A, 5)).join('') + refused(90, B, 1))
    const found = await meteringMailRpc<Array<{ company_id: string }>>('gridex_metering_mail_candidates_v1', { p_limit: 25 })
    expect(found.filter(item => item.company_id === B)).toHaveLength(1)
  })
  it('nekad → ärende → mejl förberett → avstängt → på → påminnelse → svar → granskat → sparat → arkiverat', async () => {
    await refuse(TECHNICAL); await cron(); await outbox()
    expect(await theCase()).toMatchObject({ status: 'behover_atgard', step: 'nekat', action_code: 'utskick_avstangt' })
    expect((await theCase()).information_request_id).toBeTruthy(); expect(state.sent).toEqual([])
    await turnOn(); await cron(); await outbox(); await cron()
    expect([(await theCase()).status, state.sent.length]).toEqual(['vantar_pa_svar', 1])
    await age(5)
    await cron(); await outbox(); await cron(); await outbox()
    expect(state.sent).toHaveLength(2); expect(state.sent[1].subject).toMatch(/påminnelse/i)

    const received = await answer(csv(MONTH))
    expect(received, JSON.stringify(await rows('select processing_state, correlation_evidence from public.manual_inbound_messages'))).toMatchObject({ resolutionStatus: 'matched', requestId: (await theCase()).information_request_id })
    await cron(); expect(await rows('select 1 from public.metering_values')).toEqual([])
    expect(await theCase()).toMatchObject({ step: 'granska', action_code: 'granska_varden' })
    expect(await approve(handler)).toMatchObject({ saved: 1, complete: true })
    await seed(`update public.manual_email_outbox set sent_at = sent_at - interval '30 days' where sent_at is not null`)
    await cron(); await outbox()
    expect(state.sent).toHaveLength(2)
    expect(await rows('select source_system, value_kwh::float kwh from public.metering_values where is_current')).toEqual([{ source_system: 'mejl', kwh: 812.4 }])
    expect(await listMeteringCases({ companyId: A }, { arkiv: true })).toMatchObject([{ status: 'löst', steg: 'Klart' }])
    const view = await readCustomerMetering({ companyId: A, customerId: customer })
    expect([...new Set(view.cases[0].historik.map(event => event.steg))]).toEqual(expect.arrayContaining(['Begärt', 'Nekat', 'Mejlat', 'Svar']))
  })
})

describe('automatiskt godkännande och fakturaunderlag', () => {
  const FROM = 'matvarden@example.test'
  const mailed = async (annual: number | null = 9600) => {
    await seed(`update public.metering_points set estimated_annual_consumption_kwh = ${annual}`)
    await turnOn(); await refuse(TECHNICAL); await sweep(); await send(); await sweep()
  }
  const values = () => rows<{ id: string; status: string; gate: string; source: string }>(`select n.id, n.billing_status status, n.billing_gate_status gate, n.source_type source from public.normalized_metering_values n where revision_status = 'current' order by period_start`)
  const basis = async (value: string) => (await rows<{ b: Record<string, unknown> }>('select gridex_billing_source.basis_v1($1, $2) b', [A, value]))[0].b
  const source = async (underlay: string) => (await rows<{ b: { mail?: boolean; values: Array<Record<string, unknown>> } }>('select source_basis b from gridex_billing_source.underlay_bindings where underlay_id = $1', [underlay]))[0].b
  const readRpc = <T>(name: string, args: Record<string, unknown>) => meteringMailRpc<T>(name, args)
  /** Samma kommando som månadskörningen skickar, byggt av de värden som spärren har släppt fram. */
  async function underlay() {
    const ready = await rows<{ id: string; q: string; s: string; e: string }>(`select id, quantity_kwh::text q, period_start::text s, period_end::text e from public.normalized_metering_values where revision_status = 'current' and billing_status = 'billable' and billing_gate_status = 'eligible' order by period_start`)
    const price = { pricing_snapshot_id: snapshot, contract_price_snapshot_id: snapshot, price_plan_version_id: version, pricing_snapshot: { price_area: 'SE3' }, price_area: 'SE3' }
    const who = { customer_id: customer, metering_point_id: point }, kind = { energy_direction: 'consumption', settlement_type: 'invoice' }
    return readRpc<string>('gridex_store_billing_underlay', { p_company_id: A, p_actor_user_id: null,
      p_underlay: { ...who, ...price, ...kind, site_id: site, customer_site_id: site, supply_period_id: supply, contract_id: contract, customer_contract_id: contract, underlay_year: 2026, underlay_month: 11, billing_period_start: START, billing_period_end: END,
        status: 'validated', readiness_status: 'ready', total_kwh: ready.reduce((sum, row) => sum + Number(row.q), 0), source_system: 'normalized_metering_values', payload: { ...kind, billing_period_start_instant: START, billing_period_end_instant: END } },
      p_items: ready.map(row => ({ ...who, ...kind, source_normalized_metering_value_id: row.id, source_table: 'normalized_metering_values', period_start: row.s, period_end: row.e, quantity: Number(row.q), quantity_kwh: Number(row.q), unit: 'kWh', product_code: null, register_code: null, status: 'ready_for_pricing', warnings: [], metadata: {} })) })
  }
  const lockPrice = async (id_: string, n: number) => {
    await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status) values ('${id(n)}', '${A}', '${id_}', '${customer}', 'success')`)
    await db.query(`update public.pricing_runs set status = 'locked' where id = $1`, [id(n)])
  }
  beforeEach(() => seed(`
    delete from public.customer_invoices; delete from public.pricing_preview_lines; delete from gridex_billing_source.estimate_correction_applications; delete from gridex_billing_source.estimate_corrections; delete from gridex_billing_source.correction_journal; delete from gridex_billing_source.underlay_bindings; delete from public.billing_underlay_items; delete from public.billing_underlay_events; delete from public.billing_underlays; delete from public.pricing_runs; delete from public.customer_operation_tasks;
    update public.metering_points set estimated_annual_consumption_kwh = null, product_direction = null;
    ${CONTRACT_WITH_PRICE}`))

  it('när allt stämmer sparas värdena utan granskning och går till fakturaunderlaget med spår till fil och mejl', async () => {
    await mailed(); await reply(300, csv(MONTH), { from: FROM }); await sweep()
    expect(await theCase()).toMatchObject({ status: 'lost', step: 'klart', action_text: null, resolution_note: 'Värdena från mejlet godkändes automatiskt.' })
    expect(await proposal()).toMatchObject({ status: 'godkant', decided_by: null, decision_note: 'Godkänt automatiskt. Alla kontroller stämde.' })
    const [value, ...rest] = await values()
    expect([rest, value]).toMatchObject([[], { status: 'billable', gate: 'eligible', source: 'mejl' }])
    const file = createHash('sha256').update(csv(MONTH)).digest('hex'), bound = await underlay()
    expect(await source(bound)).toMatchObject({ mail: true, values: [{ sourceKind: 'mejl', qualified: true, automatic: true, sourceMessageId: null, inboundMessageId: id(300), proposalId: (await proposal()).id, sourcePayloadHash: file, quantityKwh: '812.4' }] })
    expect(await rows('select status, readiness_status, total_kwh::float kwh from public.billing_underlays')).toEqual([{ status: 'validated', readiness_status: 'ready', kwh: 812.4 }])
    expect(await rows(`select 1 from public.ediel_unresolved_items`)).toEqual([])
    // En ny genomgång ändrar inget.
    // Den riktiga månadskörningen tar med värdet.
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const run = await generateBillingUnderlaysForMonth({ companyId: A, billingMonth: '2026-11', createdBy: null })
    expect(run.results).toMatchObject([{ status: 'ready_for_pricing', sourceRows: 1, warnings: [] }])
    await sweep(); expect(await values()).toEqual([value]); expect(await underlay()).toBe(bound)
  })
  it('hela kedjan med timvärden går igenom utan en person', async () => {
    await seed(`update public.grid_owner_data_requests set request_payload = request_payload || '{"requested_resolution":"hour"}'`)
    await mailed()
    const stamp = (at: number) => new Date(at + 3_600_000).toISOString().slice(0, 16).replace('T', ' '), first = Date.parse(START)
    await reply(301, csv(Array.from({ length: 720 }, (_, hour) => `@;${stamp(first + hour * 3_600_000)};${stamp(first + (hour + 1) * 3_600_000)};1,1\r\n`).join('')), { from: FROM, held: ['document_text_limit', 'manual_reply_structure_incomplete'] })
    await sweep()
    expect((await theCase()).status).toBe('lost')
    const stored = await values()
    expect([stored.length, stored.every(value => value.status === 'billable')]).toEqual([720, true])
  }, 120_000)

  it('en hel november med kvartsvärden ger exakt ett fakturaunderlag utan handläggning', async () => {
    await seed(`update public.grid_owner_data_requests set request_payload = request_payload || '{"requested_resolution":"quarter_hour"}'`)
    await mailed()
    const stamp = (at: number) => new Date(at + 3_600_000).toISOString().slice(0, 16).replace('T', ' '), first = Date.parse(START)
    await reply(390, csv(Array.from({ length: 2880 }, (_, quarter) => `@;${stamp(first + quarter * 900_000)};${stamp(first + (quarter + 1) * 900_000)};0,25\r\n`).join('')), { from: FROM, held: ['document_text_limit', 'manual_reply_structure_incomplete'] })
    await sweep()
    expect((await theCase()).status).toBe('lost')
    // Högst 1 000 köposter per körning. Nästa körning ska fortsätta utan dubbletter.
    await sweep()
    await sweep()
    const stored = await values()
    expect([stored.length, stored.every(value => value.status === 'billable')]).toEqual([2880, true])
    expect(await proposal()).toMatchObject({ status: 'godkant', decided_by: null })
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const result = await generateBillingUnderlaysForMonth({ companyId: A, billingMonth: '2026-11', createdBy: null })
    expect(result.results).toMatchObject([{ status: 'ready_for_pricing', sourceRows: 2880, warnings: [] }])
    const [row] = await rows<{id: string; kwh: number}>('select id, total_kwh::float kwh from public.billing_underlays')
    expect(row.kwh).toBe(720)
    const evidence = await source(row.id)
    expect(evidence.mail).toBe(true)
    expect(evidence.values).toHaveLength(2880)
    expect(evidence.values.every(item => item.sourceKind === 'mejl' && item.automatic === true && item.qualified === true)).toBe(true)
    await sweep()
    expect(await rows('select id from public.billing_underlays')).toEqual([{ id: row.id }])
    expect(await values()).toHaveLength(2880)
  }, 600_000)

  const month = csv(MONTH), one = { from: FROM }
  it.each<[string, Parameters<typeof reply>[1], Parameters<typeof reply>[2], string, string?]>([
    ['avsändaren är inte bekräftad', month, { ...one, proof: 'unverified' }, 'Avsändaren är inte bekräftad.'],
    ['en annan adress hos nätägaren', month, { from: 'nagon@example.test' }, 'annan adress än nätägarens kontrollerade'],
    ['adressen är inte längre kontrollerad', month, one, 'annan adress än nätägarens kontrollerade', 'update public.grid_owner_contact_channels set is_verified = false'],
    ['filen säger inte vilken anläggning den gäller', Buffer.from('Från;Till;kWh\r\n2026-11-01;2026-11-30;812,4'), one, 'vilken anläggning'],
    ['serien har en lucka', csv('@;2026-11-01;2026-11-10;300\r\n'), one, 'Värden saknas'],
    ['samma värde finns två gånger', csv(MONTH + MONTH), one, 'två gånger'],
    ['värdena är preliminära', Buffer.from(`Anläggnings-id;Från;Till;Förbrukning (kWh);Status\r\n${FACILITY};2026-11-01;2026-11-30;812,4;Preliminärt`), one, 'preliminära'],
    ['mejlet säger att värdena är preliminära', month, { ...one, body: 'Obs! Preliminära värden.' }, 'preliminära'],
    ['nivån är orimlig', csv('@;2026-11-01;2026-11-30;81240\r\n'), one, 'Kontrollera att nivån är rimlig'],
    ['nivån går inte att jämföra', month, one, 'inga tidigare värden', 'update public.metering_points set estimated_annual_consumption_kwh = null'],
    ['upplösningen är en annan', csv(Array.from({ length: 30 }, (_, i) => `@;2026-11-${String(i + 1).padStart(2, '0')};2026-11-${String(i + 1).padStart(2, '0')};27\r\n`).join('')), one, 'annan upplösning'],
    ['värden finns redan', month, one, 'finns redan värden', 'EDIEL'],
    ['anläggningen matar in el', Buffer.from(`Anläggnings-id;Från;Till;Produktion (kWh)\r\n${FACILITY};2026-11-01;2026-11-30;812,4`), one, 'matar in el|inga tidigare värden', `update public.metering_points set product_direction = 'production'`],
    ['kunden har ångrat avtalet', month, one, 'ångrat avtalet', 'update public.customer_contracts set withdrawal_requested_at = now()'],
    ['kunden har flyttat', month, one, 'har flyttat', `update public.customer_contracts set termination_reason = 'move_out'`],
  ])('avvikelse: %s ger ett ärende med skäl och inget sparas', async (_name, file, options, reason, change) => {
    await mailed(); if (change === 'EDIEL') await edielValue(54, START, '2026-11-15T23:00:00+00:00', 400); else if (change) await seed(change)
    const before = await values()
    await reply(302, file, options); await sweep(); await sweep()
    const row = await theCase()
    expect(row).toMatchObject({ status: 'behover_atgard', step: 'granska', action_code: 'granska_varden' })
    expect(row.action_text).toMatch(new RegExp(`^Värdena gick inte att godkänna automatiskt\\..*(${reason})`))
    expect([(await proposal()).status, (await values()).map(value => value.source)]).toEqual(['forslag', before.map(value => value.source)])
  })
  it.each(['Preliminära värden', 'Beräknade värden', 'Uppskattade värden'])('enbart i brödtexten: %s kan inte bli fakturerbara efter granskning', async body => {
    await mailed(); await reply(361, month, { ...one, body }); await sweep()
    expect((await proposal()).status).toBe('forslag')
    await approve(handler); await sweep()
    const [value] = await values()
    expect([value.status, (await basis(value.id)).reason]).toEqual(['pending_match', 'mail_source_not_final'])
  })
  it('öppen nivåavvikelse i en inläst fil håller även uppskattningen för samma kund', async () => {
    await mailed()
    await reply(364, csv('@;2026-11-01;2026-11-30;81240\r\n'), one); await sweep()
    expect((await theCase()).action_text).toContain('Kontrollera att nivån är rimlig')
    const result = await readRpc<{ state: string }>('gridex_read_estimate_basis_v1', { p_company_id: A, p_customer_id: customer, p_metering_point_id: point, p_start: START, p_end: END })
    expect(result.state).toBe('mail_review')
    expect(await values()).toEqual([])
  })
  it('en oprövad årsuppgift får inte ge mejlvärden en rimlig nivå', async () => {
    await mailed(null)
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id,customer_id,metering_point_id,source,annual_kwh,source_message_id)
        values ('${A}','${customer}','${point}','grid_owner',44000,gen_random_uuid())`)
    try {
      await reply(362, csv('@;2026-11-01;2026-11-30;3600\r\n'), one); await sweep()
      expect((await theCase()).action_text).toContain('inga tidigare värden')
      expect(await values()).toEqual([])
    } finally { await seed('delete from gridex_billing_source.annual_consumption_statements') }
  })
  it('en ny kunds årsuppgift får inte användas för den tidigare kunden', async () => {
    await mailed()
    await seed(`update public.metering_points set customer_id=gen_random_uuid() where id='${point}'`)
    try {
      await reply(363, month, one); await sweep()
      expect((await proposal()).issues.some(issue => issue.text.includes('inga tidigare värden'))).toBe(true)
      expect((await theCase()).action_text).toContain('inga tidigare värden')
      expect(await values()).toEqual([])
    } finally { await seed(`update public.metering_points set customer_id='${customer}' where id='${point}'`) }
  })
  it('flera filer i svaret avgörs av en person', async () => {
    await mailed(); await reply(303, month, one); await reply(304, csv('@;2026-11-01;2026-11-30;700\r\n'), one); await sweep()
    expect((await theCase()).action_text).toContain('flera filer')
    expect(await values()).toEqual([])
  })
  it('ändrade värden i förslaget kan inte godkännas automatiskt', async () => {
    await mailed(); await reply(305, month, { ...one, proof: 'unverified' }); await sweep()
    await seed(`update public.metering_mail_proposals set value_rows = jsonb_set(value_rows, '{0,kwh}', '"800"'); update public.manual_inbound_messages set extracted_payload = jsonb_set(extracted_payload, '{sender_verification,status}', '"verified"')`)
    await sweep(); expect((await theCase()).action_text).toContain('har ändrats sedan filen lästes')
  })
  it('en ändrad originalfil kan inte godkännas automatiskt', async () => {
    await mailed(); await reply(312, month, { ...one, proof: 'unverified' }); await sweep()
    await seed(`update public.manual_inbound_messages set attachments = jsonb_set(attachments, '{0,contentBase64}', to_jsonb('${csv('@;2026-11-01;2026-11-30;900\r\n').toString('base64')}'::text)), extracted_payload = jsonb_set(extracted_payload, '{sender_verification,status}', '"verified"')`)
    await sweep(); expect((await theCase()).action_text).toContain('Originalfilen stämmer inte')
  })
  it('en granskad avvikelse går vidare till fakturering, men aldrig preliminära värden', async () => {
    await mailed(null); await reply(306, month, one); await sweep(); await approve(handler); await sweep()
    expect(await values()).toMatchObject([{ status: 'billable', gate: 'eligible' }])
    await seed('delete from gridex_billing_source.mail_value_receipts; delete from gridex_billing_source.mail_source_receipts; delete from public.normalized_metering_values; delete from public.metering_values; delete from public.metering_mail_proposals; delete from public.manual_inbound_messages; delete from public.metering_request_case_events')
    await seed(`update public.metering_request_cases set status = 'behover_atgard', step = 'svar', resolved_at = null`)
    await reply(307, Buffer.from(`Anläggnings-id;Från;Till;Förbrukning (kWh);Status\r\n${FACILITY};2026-11-01;2026-11-30;812,4;Beräknat`), one); await sweep(); await approve(handler); await sweep()
    const [value] = await values()
    expect([value.status, (await basis(value.id)).reason]).toEqual(['pending_match', 'mail_source_not_final'])
  })
  it('källan gäller bara det som kvittot visar, och kravet på Ediel-meddelande är kvar för övriga källor', async () => {
    await mailed(); await reply(308, month, one); await sweep()
    const [value] = await values(), same = async () => (await basis(value.id)).qualified
    expect(await same()).toBe(true)
    for (const [change, undo] of [
      [`update public.metering_mail_proposals set value_rows = jsonb_set(value_rows, '{0,kwh}', '"1"')`, `update public.metering_mail_proposals set value_rows = jsonb_set(value_rows, '{0,kwh}', '"812.4"')`],
      [`update public.metering_mail_proposals set status = 'avvisat'`, `update public.metering_mail_proposals set status = 'godkant'`],
      ['update public.normalized_metering_values set quantity_kwh = 1; update public.metering_values set value_kwh = 1', 'update public.normalized_metering_values set quantity_kwh = 812.4; update public.metering_values set value_kwh = 812.4'],
      [`update public.metering_values set source_system = 'ediel_utilts'`, `update public.metering_values set source_system = 'mejl'`],
      ['delete from gridex_billing_source.mail_value_receipts', ''],
    ]) { await seed(change); expect(await same()).toBe(false); if (undo) { await seed(undo); expect(await same()).toBe(true) } }
    await expect(db.query(`select public.gridex_set_metering_billing_gate('${A}', source_metering_value_id, id, '{"billing_status":"billable","billing_gate_status":"eligible"}') from public.normalized_metering_values`)).rejects.toThrow()
  })
  it('kvitton kan inte ändras, och inloggade roller når varken kvitton eller funktioner', async () => {
    await mailed(); await reply(309, month, one); await sweep()
    await expect(db.query('update gridex_billing_source.mail_value_receipts set kwh = 1')).rejects.toThrow(/append_only/)
    await expect(db.query('delete from gridex_billing_source.mail_source_receipts')).rejects.toThrow(/append_only/)
    expect(await rows(`select p.proname, r.rolname from pg_proc p cross join (values ('anon'), ('authenticated')) r(rolname) where p.proname like any (array['gridex_metering_mail_%', 'mail_rows%', 'mail_basis%', 'mail_proposal%', 'mail_corrected%', 'store_mail_%', 'gridex_approve_metering%']) and has_function_privilege(r.rolname, p.oid, 'execute')`)).toEqual([])
    const p = await proposal()
    await expect(meteringMailRpc('gridex_metering_mail_auto_approve_v1', { p_company_id: B, p_proposal_id: p.id, p_rows_hash: p.rows_hash })).rejects.toThrow(/not_found/)
    await expect(meteringMailRpc('gridex_approve_metering_mail_proposal_v1', { p_company_id: A, p_proposal_id: p.id, p_actor_user_id: null, p_rows_hash: p.rows_hash })).rejects.toThrow(/forbidden/)
  })
  it('ett värde som stoppas av avtalet får ett ärende och följer med när avtalet är rättat', async () => {
    await mailed(); await seed('update public.customer_contracts set metering_point_id = null, price_area_used = null'); await reply(313, month, one); await sweep()
    expect(await values()).toMatchObject([{ status: 'blocked' }])
    expect(await rows(`select status from public.ediel_unresolved_items where issue_type = 'billing_gate_blocked'`)).toEqual([{ status: 'open' }])
    await seed(CONTRACT_WITH_PRICE); await sweep(); expect(await values()).toMatchObject([{ status: 'blocked' }])
    await seed(`update public.normalized_metering_values set billing_gate_evaluated_at = now() - interval '2 days'`); await sweep()
    expect(await values()).toMatchObject([{ status: 'billable', gate: 'eligible' }])
  })
  it('kommer Ediel-värden efter fakturan rättas skillnaden på nästa faktura, utan ärende', async () => {
    await mailed(); await reply(310, month, one); await sweep()
    const original = await underlay(); await lockPrice(original, 320)
    const correctable = () => readRpc<Array<{ underlayId: string; billedKwh: string }>>('gridex_read_correctable_estimates_v1', { p_company_id: A, p_before_month: '2026-12' })
    expect(await correctable()).toEqual([])
    await edielValue(55, START, END, 800)
    expect(await rows(`select 1 from gridex_billing_source.correction_journal`)).toEqual([])
    expect(await rows(`select 1 from public.customer_operation_tasks`)).toEqual([])
    expect(await correctable()).toMatchObject([{ underlayId: original, billedKwh: '812.4' }])
  })
  it.each([false, true])('mejlmånad, faktura, senare Ediel-värde och rättelserad på nästa faktura med de riktiga motorerna (blandat underlag %s)', async mixed => {
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const { createBillingExportRun } = await import('@/lib/billing/exportCenter')
    /** Underlag, låst pris och fakturautkast som i månadskörningen. */
    const bill = async (billingMonth: string) => {
      const run = await generateBillingUnderlaysForMonth({ companyId: A, billingMonth, createdBy: null })
      expect(run.results, JSON.stringify(run)).toMatchObject([{ status: 'ready_for_pricing', warnings: [] }])
      const exported = await createBillingExportRun({ companyId: A, actorUserId: null, periodMonth: billingMonth, targetSystem: 'nordfin', exportFormat: 'json' })
      expect(exported, JSON.stringify(exported)).toMatchObject({ rows_ready: 1, rows_blocked: 0 })
      const [invoice] = await rows<{ id: string; underlay: string; ex: number; inc: number }>(`select i.id, e.billing_underlay_id underlay, i.amount_ex_vat::float ex, i.amount_inc_vat::float inc from public.customer_invoices i join public.invoice_export_items e on e.id = i.invoice_export_item_id where to_char(i.period_start, 'YYYY-MM') = $1`, [billingMonth])
      const lines = await rows<{ type: string; text: string; ex: number }>(`select l.line_type as type, l.description as text, l.amount_ex_vat::float ex from public.pricing_preview_lines l join public.pricing_runs r on r.id = l.pricing_run_id where r.billing_underlay_id = $1 and r.status = 'locked' order by l.sort_order`, [invoice.underlay])
      return { invoice, lines }
    }
    // Ediel-värdenas egen kvalificering prövas i egna prov och är ersatt här. Mejlvärdena går genom den riktiga funktionen.
    await db.exec(`alter function gridex_billing_source.bases_v1(uuid, uuid[], boolean, boolean) rename to bases_real_v1;
      create function gridex_billing_source.bases_v1(p_company uuid, p_values uuid[], p_precision boolean, p_capture boolean) returns jsonb language sql as $f$
        select coalesce(jsonb_agg(case when n.source_message_id is null then gridex_billing_source.bases_real_v1(p_company, array[n.id], p_precision, p_capture) -> 0
          else jsonb_build_object('b', jsonb_build_object('qualified', true, 'quality', null, 'qualityEstablished', true, 'productCode', n.product_code, 'registerCode', n.register_code, 'version', 1, 'reason', null,
            'normalizedValueId', n.id, 'sourceMessageId', n.source_message_id, 'quantityType', '136', 'quantityKwh', gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) end order by v.i), '[]')
        from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$`)
    try {
    const checkValues = async () => {
      const { updateMeterValueBillingReadiness } = await import('@/lib/billing/meterValueBillingMatcher')
      for (const value of await rows<{ id: string; s: Date; e: Date; m: string }>(`select id, period_start s, period_end e, source_ediel_message_id m from public.metering_values where is_current`))
        expect(await updateMeterValueBillingReadiness({ meterValue: { id: value.id, company_id: A, metering_point_id: point, period_start: new Date(value.s).toISOString(), period_end: new Date(value.e).toISOString(), source_ediel_message_id: value.m, canonical_dedupe_key: null, source_transaction_reference: null } })).toBe('billable')
    }
    const split = '2026-11-10T23:00:00+00:00'
    await mailed()
    if (mixed) {
      await edielValue(56, split, END, 512.4)
      await reply(315, csv('@;2026-11-01;2026-11-10;300\r\n'), one)
      await sweep(); await approve(handler); await sweep(); await checkValues()
    } else { await reply(314, month, one); await sweep() }
    const november = await bill('2026-11')
    expect(november.invoice).toMatchObject({ ex: 812.4, inc: 1015.5 })
    if (mixed) expect((await source(november.invoice.underlay)).values).toHaveLength(2)
    await edielValue(57, mixed ? split : START, END, mixed ? 500 : 800)
    await edielValue(58, END, '2026-12-31T23:00:00+00:00', 500)
    await checkValues()
    const december = await bill('2026-12')
    expect(december.lines.map(line => line.ex)).toEqual([500, -12.4])
    expect(december.lines[1].text.replace(/−/g, '-')).toBe('Rättelse för november 2026: fakturerad 812,4 kWh, verklig 800 kWh, skillnad -12,4 kWh')
    expect(december.invoice).toMatchObject({ ex: 487.6, inc: 609.5 })
    // Rättelsen tas bara ut en gång. Den första fakturan står kvar och ingen kreditering begärs.
    expect(await readRpc('gridex_read_correctable_estimates_v1', { p_company_id: A, p_before_month: '2027-01' })).toMatchObject([{ underlayId: november.invoice.underlay, valueKey: expect.any(String) }])
    expect(await rows('select amount_inc_vat::float inc from public.customer_invoices where id = $1', [november.invoice.id])).toEqual([{ inc: 1015.5 }])
    expect(await rows('select 1 from gridex_billing_source.correction_journal')).toEqual([]); expect(await rows('select 1 from public.customer_operation_tasks')).toEqual([])
    } finally {
      await db.exec(`drop function gridex_billing_source.bases_v1(uuid, uuid[], boolean, boolean); alter function gridex_billing_source.bases_real_v1(uuid, uuid[], boolean, boolean) rename to bases_v1`)
    }
  }, 60_000)
  it('kommer Ediel-värden före fakturan gäller de i stället för mejlvärdet', async () => {
    await mailed(); await reply(311, month, one); await sweep()
    const original = await underlay(); await edielValue(56, START, END, 800)
    expect(await values()).toMatchObject([{ source: 'ediel_utilts' }])
    // Underlaget är märkt för rättelse och kan inte faktureras på det gamla värdet.
    expect(await rows('select underlay_id from gridex_billing_source.correction_journal')).toEqual([{ underlay_id: original }])
  })
})
