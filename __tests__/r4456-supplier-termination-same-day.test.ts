// r4456: SV.07, NY.47, J03, R5.02, T26, NY.13, T17, PM.11, NY.15
// Bolaget häver ett uttagsavtal: Z08H samma dag, aldrig efter hävningsdagen, och dagen efter bara med en
// skriven orsak. Proven går mot hela databasen i PGlite med appens roller och en ställd klocka. Inget sänds.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, archiveRescission, B, call, createRegisteredSupplyDatabase, GRID, masterdataClaims, must, registerTermination, reviewContractSource,
  reviewRescission, SAME_DAY_MIGRATION, seedRunningSupply, sha256, type Tenant,
} from './helpers/registeredSupplyBasisFixture'
import { selectedInvoiceeFact } from './fixtures/prodat-ud'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/registeredSupplyBasisFixture')).serviceBridge(() => io.db) }))
// Behörigheten i appen, bolagets avsändaridentitet, kundläsningen och prövningen av klagomål och socialnämnd har egna prov.
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: A.supplier, transportEdielId: A.supplier }) }))
vi.mock('@/lib/customer-legal/disconnectionReview', () => ({ z08hLegalGaps: async () => [] }))
vi.mock('@/lib/ediel/production/contractInvoicee', () => ({ readContractInvoicee: async () => ({ invoicee: null, fact: selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', ['Provgatan 1'], 'SE2', '12345', 'Provstad') }) }))
vi.mock('@/lib/cis/db-shared', async original => ({
  ...await original<typeof import('@/lib/cis/db-shared')>(),
  getCustomerExportContext: async (params: { companyId: string; customerId: string; actorUserId: string; asOf: string; environment: 'test' }) => {
    const { prepareCustomerMasterdataSource } = await import('@/lib/ediel/production/customerMasterdataSource')
    return {
      companyId: A.company, tenantIssues: [], contacts: [], contract: null, customerLifeEvent: null,
      customer: { id: A.customer, company_id: A.company, personal_number: '199001011234', full_name: 'Syntetisk Kund' },
      site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, street: 'Provgatan 1', postal_code: '12345', city: 'Provstad', country: 'SE' },
      meteringPoint: { id: A.point, company_id: A.company, customer_id: A.customer, site_id: A.site, ediel_metering_point_id: A.pointId, meter_point_id: A.pointId, grid_area_code: GRID.area, grid_owner_ediel_id: GRID.ediel },
      customerMasterdata: await prepareCustomerMasterdataSource(params),
    }
  },
}))

import { correctSupplierTerminationKind, registerSupplierTerminationWithdrawal, type SupplierTerminationFacts } from '@/lib/customer-contracts/terminationGridNotice'
import { evaluateOwnSendWindow } from '@/lib/ediel/rulebook/ownSendWindow'

const TERMINATED = '2027-01-05T16:20:00+01:00', LAST_DAY = '2027-01-20', GROUND = 'Väsentligt kontraktsbrott'
const OWNER = '26700000-0000-4000-8000-000000000030', PROFILE = '26700000-0000-4000-8000-000000000031'
let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const at = (time: string) => vi.setSystemTime(new Date(time))
/** Börjar om provet med databasens klocka på en annan tid. */
const restart = async (time: string) => { await db.exec('rollback'); at(time); await db.exec('begin') }
async function asOwner(work: () => Promise<unknown>) {
  await db.exec('set local session_replication_role = replica')
  await work()
  await db.exec('set local session_replication_role = origin')
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(TERMINATED) })
  db = await createRegisteredSupplyDatabase(); io.db = db
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.grid_owners(id, name, owner_code, ediel_id) values ($1, 'Syntetiskt nät', 'SYN', $2)`, [OWNER, GRID.ediel])
  await db.query(`update public.metering_points set grid_owner_id = $1, product_direction = 'consumption'`, [OWNER])
  await db.query(`update public.customer_contracts set energy_direction = 'consumption'`)
  await db.exec('set session_replication_role = origin')
  await Promise.all([import('@/lib/ediel/production/supplyRescissionOperation'), import('@/lib/ediel/intent/renderers/supplyRescission')])
}, 300_000)
afterAll(async () => { await db?.close(); vi.useRealTimers() })
beforeEach(async () => { at(TERMINATED); await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

const RESCISSION: SupplierTerminationFacts = { kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false }
/** Bolaget säger upp avtalet genom den riktiga registreringen, med dagens prövning av klagomål och tvist. */
async function terminate(facts: Partial<SupplierTerminationFacts> = {}, options: { tenant?: Tenant; terminatedAt?: string; registeredAt?: string; actor?: string } = {}) {
  const t = options.tenant ?? A, terminatedAt = options.terminatedAt ?? TERMINATED
  await asOwner(() => db.query(`insert into public.customer_disconnection_reviews(company_id, customer_id, contract_id, metering_point_id, matter, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution, decision, created_by, created_at)
    values ($1, $2, $3, $4, $5, $6::date, $6::date, 'Syntetisk prövning', true, 'none', 'none', 'proceed', $7, $8)`, [t.company, t.customer, t.contract, t.point, GROUND, terminatedAt.slice(0, 10), t.registrar, terminatedAt]))
  return registerSupplierTerminationWithdrawal({ companyId: t.company, customerContractId: t.contract, customerId: t.customer, terminatedAt, registeredAt: options.registeredAt ?? terminatedAt, ground: GROUND, actorUserId: options.actor ?? t.registrar, ...RESCISSION, ...facts })
}
type Task = { id: string; title: string; status: string; due: string; metadata: Record<string, unknown> }
const task = async (t = A) => (await rows<Task>(`select id, title, status, due_at::text as due, metadata from public.customer_operation_tasks where company_id = $1 and task_type = 'grid_termination_notice'`, [t.company]))[0]
const eventCount = async () => (await rows<{ n: number }>(`select count(*)::int as n from public.customer_contract_events where event_type = 'supplier_termination_withdrawal'`))[0].n

async function archived(lastDay = LAST_DAY) {
  const supply = await seedRunningSupply(db, A)
  await approvedBrp(db, A)
  return must(archiveRescission(db, A, supply, lastDay))
}
async function approved(lastDay = LAST_DAY) {
  const artifact = await archived(lastDay)
  return { artifact, review: await must(reviewRescission(db, A, artifact)) }
}
const mandate = (mandateId: string) => must(call<{ effectiveAt: string } | null>(db, 'service_role', 'ediel_read_supply_rescission_mandate_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_mandate_id: mandateId }))
const readArtifact = (artifactId: string, t = A) => call<{ status: string; missing: string[]; sendBlock: string | null }>(db, { user: t.registrar }, 'ediel_read_supply_rescission_artifact_v1', { p_company_id: t.company, p_actor_user_id: t.registrar, p_artifact_id: artifactId })
const approveLate = (artifactId: string, reason: string, t = A, actor = t.registrar) => call(db, 'service_role', 'ediel_approve_late_supply_rescission_v1', { p_company_id: t.company, p_actor_user_id: actor, p_artifact_id: artifactId, p_reason: reason })
const correct = (facts: Partial<SupplierTerminationFacts>, reason = 'Fel val i formuläret', actor = A.registrar, t = A) =>
  correctSupplierTerminationKind({ companyId: t.company, customerContractId: A.contract, customerId: A.customer, reason, actorUserId: actor, ...RESCISSION, ...facts })
const settle = (time = new Date().toISOString()) => must(call<{ completed: number; failed: number }>(db, 'service_role', 'gridex_settle_rescission_notices_v1', { p_checked_at: time, p_limit: 100 }))
const alarms = () => rows<{ event_key: string; kind: string }>(`select event_key, kind from public.gridex_ops_alarm_mail_queue_v1() where company_id = $1 and kind like 'termination%'`, [A.company])

let sequence = 0
const messageId = () => `26700000-0000-4000-8000-${String(900000 + ++sequence).padStart(12, '0')}`
/** Z08H har gått ut och nätföretaget har svarat. Själva sändningen och kopplingen av svaret har egna prov. */
async function sent(mandateId: string, options: { sentAt?: string; aperak?: 'positive' | 'negative'; z05l?: boolean; environment?: string } = {}) {
  const z08h = messageId(), z05l = messageId(), environment = options.environment ?? 'test', time = options.sentAt ?? new Date().toISOString()
  await asOwner(async () => {
    const message = (id: string, direction: string, family: string, code: string) => db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_sent_at, message_received_at) values ($1, $2, $3, $4, $5, $6, 'syntetiskt', $7, $8)`,
      [id, A.company, direction, family, code, environment, direction === 'outbound' ? time : null, direction === 'inbound' ? time : null])
    await message(z08h, 'outbound', 'PRODAT', 'Z08')
    await db.query(`insert into gridex_supply_rescission.outbound_operations(message_id, company_id, environment, actor_user_id, mandate_id, payload_hash, capability, creation_txid) values ($1, $2, $3, $4, $5, $6, '{}', 1)`, [z08h, A.company, environment, A.registrar, mandateId, sha256('syntetiskt')])
    if (options.z05l) {
      await message(z05l, 'inbound', 'PRODAT', 'Z05')
      await db.query(`insert into gridex_supply_rescission.end_receipts(source_message_id, mandate_id, company_id, environment, source_payload_hash, original_message_id, original_payload_hash, period_id, source_object, transition_hash)
        values ($1, $2, $3, $4, $5, $6, $5, $1, '{}', $5)`, [z05l, mandateId, A.company, environment, sha256('syntetiskt'), z08h])
    }
  })
  return { z08h, z05l, aperak: options.aperak ? await answered(z08h, options.aperak, environment) : null }
}
async function answered(z08h: string, outcome: 'positive' | 'negative', environment = 'test') {
  const aperak = messageId()
  await asOwner(async () => {
    await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_received_at) values ($1, $2, 'inbound', 'APERAK', 'APERAK', $3, 'syntetiskt', $4)`, [aperak, A.company, environment, new Date().toISOString()])
    await db.query(`insert into gridex_ack_authority.source_correlations(ack_message_id, source_message_id, company_id, environment, ack_payload_hash, source_payload_hash, canonical_assessment_id, ack_family, ack_outcome, ack_scope, acknowledged_references, scope_outcomes, actor_user_id)
        values ($1, $2, $3, $4, $5, $5, $1, 'APERAK', $6, 'message', '[]', '[]', $7)`, [aperak, z08h, A.company, environment, sha256('syntetiskt'), outcome, A.registrar])
  })
  return aperak
}

/** Z08H så som den skapas från mandatet, med kundens och anläggningens uppgifter. */
async function z08hDraft(mandateId: string) {
  await must(reviewContractSource(db, A, await must(archiveContractSource(db, A, 'masterdata_declaration', masterdataClaims))))
  const { readSupplyRescissionMandate } = await import('@/lib/ediel/production/supplyRescissionOperation')
  const basis = await readSupplyRescissionMandate({ companyId: A.company, actorUserId: A.registrar, mandateId })
  if (basis.status !== 'authorized') throw Error(basis.missing.join())
  const { buildSupplyRescissionDraft } = await import('@/lib/ediel/intent/renderers/supplyRescission')
  const { draft } = await buildSupplyRescissionDraft({
    actorUserId: A.registrar, basis, outboundRequestId: 'request',
    routeContext: {
      companyId: A.company, environment: 'test', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', receiverMessageSubAddress: null, applicationReference: '23-DDQ-PRODAT', defaultMessageVersion: null,
      route: { id: 'route' }, routeRuntime: { route_profile_id: 'profile' }, actor: { tenantIdentity: { legalActorId: A.legalActor }, legalActorEdielId: A.supplier, marketRoles: ['electricity_supplier'] },
    },
    intent: {
      id: 'intent', companyId: A.company, environment: 'test', operationId: basis.mandateId, payload: { transactionSubtype: 'H', supplyRescissionMandateId: basis.mandateId, actorRole: 'supplier' }, transactionReference: basis.lineItemReference,
      market: 'electricity', direction: 'outbound', messageFamily: 'PRODAT', messageCode: 'Z08', businessProcess: 'supplier_switch', customerId: A.customer, customerSiteId: A.site, meteringPointId: A.point, gridAreaCode: GRID.area,
      communicationRouteId: 'route', routeProfileId: 'profile', applicationReference: '23-DDQ-PRODAT', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubaddress: 'DDQ', receiverSubaddress: 'DDQ', interchangeReference: 'I1', messageReference: '1',
    },
  } as unknown as Parameters<typeof buildSupplyRescissionDraft>[0])
  return { draft, window: evaluateOwnSendWindow('Z08H-SANDFONSTER', basis.effectiveAt) }
}

describe('hävning ger Z08H samma dag', () => {
  it('uppsagt 5 januari 16.20 med slutdag 20 januari: person två godkänner 17.00 och Z08H får slutdatum 2027-01-21 00.00', async () => {
    expect(await terminate()).toMatchObject({ result: 'created', taskId: expect.any(String) })
    expect(await task()).toMatchObject({
      title: 'Hävning: granska och sänd Z08H i dag', status: 'open', due: '2027-01-05 22:59:59.999+00',
      metadata: { termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false, externalCode: 'Z08H', channelStatus: 'not_applicable' },
    })
    at('2027-01-05T17:00:00+01:00')
    const { review } = await approved()
    expect(review).toMatchObject({ status: 'authorized', missing: [] })

    const { draft, window } = await z08hDraft(review.mandateId!)
    expect(window).toMatchObject({ ok: true, date: LAST_DAY, sendDay: '2027-01-05' })
    expect(draft).toMatchObject({ messageCode: 'Z08', environment: 'test' })
    expect(draft.rawPayload).toContain('202701210000:203')
  })

  it('dagen efter sänds inget av sig självt, och först en skriven orsak från en behörig person öppnar', async () => {
    await terminate()
    const { artifact, review } = await approved()
    expect(await mandate(review.mandateId!)).not.toBeNull()
    expect((await approveLate(artifact.artifactId, 'Sen')).error?.message).toBe('late_supply_rescission_not_applicable:not_late')

    at('2027-01-06T08:00:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect((await must(readArtifact(artifact.artifactId)))).toMatchObject({ status: 'held', missing: ['z08h_late_send_requires_reason'], sendBlock: 'z08h_late_send_requires_reason' })
    expect((await approveLate(artifact.artifactId, '  ')).error?.message).toBe('late_supply_rescission_reason_required')
    expect((await approveLate(artifact.artifactId, 'Orsak', A, B.registrar)).error?.message).toBe('late_supply_rescission_forbidden')
    expect((await approveLate(artifact.artifactId, 'Orsak', B)).error?.message).toBe('supply_rescission_artifact_unavailable')
    expect(await mandate(review.mandateId!)).toBeNull()

    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    expect(await mandate(review.mandateId!)).toMatchObject({ effectiveAt: expect.stringContaining('2027-01-20T23:00:00') })
    expect(await rows(`select actor_user_id, company_id, new_values ->> 'reason' as reason from public.audit_logs where action = 'ediel.supply_rescission.late_send_approved'`))
      .toEqual([{ actor_user_id: A.registrar, company_id: A.company, reason: 'Granskaren var sjuk' }])
    expect((await task()).status).toBe('open')

    at('2027-01-21T00:30:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect((await must(readArtifact(artifact.artifactId))).missing).toEqual(['national_z08h_effective_calendar_day_cutoff_passed'])
    expect((await approveLate(artifact.artifactId, 'Ännu senare')).error?.message).toBe('late_supply_rescission_not_applicable:national_z08h_effective_calendar_day_cutoff_passed')
  })

  it('en granskning dagen efter ger inget mandat', async () => {
    await terminate()
    const artifact = await archived()
    at('2027-01-06T00:01:00+01:00')
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: ['z08h_late_send_requires_reason'] })
    // Med en skriven orsak kan den andra personen granska på nytt, och först då finns ett mandat.
    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    expect(await must(readArtifact(artifact.artifactId))).toMatchObject({ status: 'held', missing: ['registered_rescission_separate_review'], sendBlock: null })
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'authorized' })
  })

  it('hävning med omedelbar verkan sänds samma dag men inte dagen efter', async () => {
    await terminate({ supplyEndOn: '2027-01-05' })
    const { review } = await approved('2027-01-05')
    expect(review.status).toBe('authorized')
    const end = (await mandate(review.mandateId!))!.effectiveAt
    at('2027-01-06T00:01:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', end).ok).toBe(false)
  })

  it('en uppsägning den 31 december 2026 följer inte kravet på samma dag', async () => {
    await restart('2026-12-31T16:20:00+01:00')
    expect(await terminate({}, { terminatedAt: '2026-12-31T16:20:00+01:00' })).toMatchObject({ result: 'not_applicable', taskId: null })
    expect(await task()).toBeUndefined()
    const { review } = await approved()
    at('2027-01-02T09:00:00+01:00')
    expect(await mandate(review.mandateId!)).not.toBeNull()
  })

  it('utan registrerad uppsägning går samma dag inte att visa, så Z08H stoppas från 2027', async () => {
    const artifact = await archived()
    const block = async (day: string) => (await rows<{ block: string | null }>(`select gridex_supply_rescission.send_day_block_v1(a, $2::timestamptz) as block from gridex_supply_rescission.artifacts a where a.id = $1`, [artifact.artifactId, day]))[0].block
    expect(await block('2026-12-31T12:00:00+01:00')).toBeNull()
    expect(await block('2027-01-01T00:00:00+01:00')).toBe('registered_rescission_termination_missing')
  })

  it.each([
    ['vinter, sista minuten på hävningsdagen', '2027-01-20T23:00:00Z', '2027-01-20T22:59:00Z', true],
    ['vinter, dygnet efter', '2027-01-20T23:00:00Z', '2027-01-20T23:00:00Z', false],
    ['sommar, 23.30 svensk tid på hävningsdagen', '2027-07-10T23:00:00Z', '2027-07-10T21:30:00Z', true],
    ['sommar, 00.30 svensk tid dygnet efter men samma dygn i UTC+1', '2027-07-10T23:00:00Z', '2027-07-10T22:30:00Z', false],
    ['hävning mitt på dagen', '2027-01-20T11:30:00Z', '2027-01-20T20:00:00Z', true],
  ])('hävningsdagens gräns är samma i appen och databasen: %s', async (_name, end, now, ok) => {
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', end, new Date(now)).ok).toBe(ok)
    expect(await rows('select gridex_supply_rescission.calendar_cutoff_v1($1, $2) as ok', [end, now])).toEqual([{ ok }])
  })
})

describe('hävning som inte får göras', () => {
  const productionContract = () => asOwner(() => db.query(`update public.customer_contracts set energy_direction = 'production' where id = $1`, [A.contract]))
  const assignedSupply = () => asOwner(() => db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status, source_process) values ($1, $2, $3, '2026-12-01', 'active', 'assigned_supply')`, [A.company, A.customer, A.point]))
  it.each<[string, Partial<SupplierTerminationFacts>, string, (() => Promise<void>)?]>([
    ['utan uppgift om slaget', { kind: null }, 'supplier_termination_kind_required'],
    ['utan hävningsdag', { supplyEndOn: null }, 'supplier_termination_end_required'],
    ['med slutdag i går', { supplyEndOn: '2027-01-04' }, 'supplier_termination_end_in_past'],
    ['utan svar på frågan om frånkoppling', { disconnectionRequested: null }, 'supplier_termination_disconnection_answer_required'],
    ['med ja men utan dag för frånkopplingen', { disconnectionRequested: true }, 'supplier_termination_disconnection_answer_required'],
    ['fyra månader efter begärd frånkoppling', { disconnectionRequested: true, disconnectionRequestedOn: '2026-09-05' }, 'NY13_franskoppling_under_sex_manader'],
    ['en dag före sex månader', { disconnectionRequested: true, disconnectionRequestedOn: '2026-07-06' }, 'NY13_franskoppling_under_sex_manader'],
    ['av en anvisad leverans', {}, 'NY13_anvisat_avtal', assignedSupply],
    ['av produktion', {}, 'supplier_termination_requires_withdrawal_contract', productionContract],
  ])('%s stoppas, och inget registreras', async (_name, facts, message, prepare) => {
    await prepare?.()
    await expect(terminate(facts)).rejects.toThrow(message)
    expect(await eventCount()).toBe(0)
    expect(await task()).toBeUndefined()
  })

  it('sex månader efter begärd frånkoppling går bra', async () => {
    expect(await terminate({ disconnectionRequested: true, disconnectionRequestedOn: '2026-07-05' })).toMatchObject({ result: 'created' })
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['en annan uppsägning', { termination_kind: 'other' }, 'registered_rescission_other_termination'],
    ['en uppsägning utan slag', { termination_kind: null }, 'registered_rescission_kind_missing'],
    ['en hävning utan svar om frånkoppling', { disconnectionRequested: null }, 'registered_rescission_kind_missing'],
    ['en hävning fyra månader efter begärd frånkoppling', { disconnectionRequested: true, disconnectionRequestedOn: '2026-09-05' }, 'registered_rescission_disconnection_under_six_months'],
  ])('%s i avtalets historik ger inget mandat för Z08H', async (_name, changes, missing) => {
    await registerTermination(db, A, LAST_DAY, changes)
    const artifact = await archived()
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: expect.arrayContaining([missing]) })
    expect(await rows('select 1 from gridex_supply_rescission.mandates')).toEqual([])
  })
})

describe('rättelse av fel vald uppsägning', () => {
  it('ett godkänt mandat slutar gälla när uppsägningen rättas, och rättelsen loggas', async () => {
    await terminate()
    const { review } = await approved()
    await expect(correct({ kind: 'other' }, ' ')).rejects.toThrow('supplier_termination_correction_reason_required')
    await correct({ kind: 'other', disconnectionRequested: null })
    expect(await mandate(review.mandateId!)).toBeNull()
    expect(await task()).toMatchObject({ title: 'Anmäl uppsägningen skriftligt till nätföretaget i dag', metadata: { termination_kind: 'other', externalCode: null, disconnectionRequested: null } })
    expect(await rows(`select actor_user_id, old_values ->> 'termination_kind' as old, new_values ->> 'termination_kind' as new, metadata ->> 'reason' as reason from public.audit_logs where action = 'supplier_termination_kind_corrected'`))
      .toEqual([{ actor_user_id: A.registrar, old: 'rescission', new: 'other', reason: 'Fel val i formuläret' }])
  })

  it('en rättad slutdag efter godkännandet kräver ett nytt underlag och en ny granskning', async () => {
    await terminate()
    const { review } = await approved()
    await correct({ supplyEndOn: '2027-01-25' }, 'Fel slutdag')
    expect(await mandate(review.mandateId!)).toBeNull()
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    const next = await must(reviewRescission(db, A, await must(archiveRescission(db, A, supply, '2027-01-25'))))
    expect(next).toMatchObject({ status: 'authorized', missing: [] })
    expect(await mandate(next.mandateId!)).toMatchObject({ effectiveAt: expect.stringContaining('2027-01-25T23:00:00') })
    expect(await mandate(review.mandateId!)).toBeNull()
  })

  it('den som rättade uppsägningen kan inte själv godkänna Z08H', async () => {
    await terminate({ kind: 'other', disconnectionRequested: null })
    await correct({}, 'Det var en hävning', A.reviewer)
    expect(await must(reviewRescission(db, A, await archived()))).toMatchObject({ status: 'held', missing: ['registered_rescission_separate_reviewer'] })
  })

  it('en sänd Z08H låser uppsägningen, men inte när nätföretaget har avvisat den', async () => {
    await terminate()
    const { review } = await approved()
    const { z08h } = await sent(review.mandateId!)
    await expect(correct({ supplyEndOn: '2027-01-25' })).rejects.toThrow('supplier_termination_z08h_sent')
    await answered(z08h, 'negative')
    await correct({ supplyEndOn: '2027-01-25' })
    expect((await task()).metadata.supplyEndOn).toBe('2027-01-25')
    expect(await mandate(review.mandateId!)).toBeNull()
  })

  it('en rättelse återställer inte rätten att sända för sent', async () => {
    await terminate()
    const { artifact } = await approved()
    at('2027-01-06T08:00:00+01:00')
    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    await correct({ disconnectionRequested: true, disconnectionRequestedOn: '2026-01-10' })
    expect((await must(readArtifact(artifact.artifactId))).sendBlock).toBe('z08h_late_send_requires_reason')
  })

  it('en upprepad registrering med andra uppgifter ändrar inget och säger att uppsägningen ska rättas', async () => {
    await terminate()
    const again = async (facts: Partial<SupplierTerminationFacts>, changes: { ground?: string; note?: string } = {}) => registerSupplierTerminationWithdrawal({ companyId: A.company, customerContractId: A.contract, customerId: A.customer,
      terminatedAt: TERMINATED, registeredAt: TERMINATED, ground: GROUND, actorUserId: A.registrar, ...RESCISSION, ...facts, ...changes })
    await expect(again({ kind: 'other', disconnectionRequested: null })).rejects.toThrow('supplier_termination_other_kind_recorded')
    for (const facts of [{ supplyEndOn: '2027-01-25' }, { supplyEndOn: null }, { disconnectionRequested: true, disconnectionRequestedOn: '2026-01-10' }]) {
      await expect(again(facts)).rejects.toThrow('supplier_termination_other_facts_recorded')
    }
    for (const changes of [{ ground: 'En annan omständighet' }, { note: 'Ny notering' }]) await expect(again({}, changes)).rejects.toThrow('supplier_termination_ground_or_note_recorded')
    expect(await eventCount()).toBe(1)
    expect((await task()).metadata).toMatchObject({ termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false })
    expect((await again({})).result).toBe('existing')
  })

  /** Uppsägningen som den såg ut innan slaget efterfrågades: varken slag, svar om frånkoppling eller slutdag. */
  const beforeKind = (status = 'open') => asOwner(async () => {
    const strip = `metadata = metadata - array['termination_kind', 'supplyEndOn', 'disconnectionRequested', 'disconnectionRequestedOn', 'terminationKindSetBy', 'terminationKindSetAt']`
    await db.query(`update public.customer_contract_events set ${strip} where event_type = 'supplier_termination_withdrawal'`)
    await db.query(`update public.customer_operation_tasks set ${strip}, title = 'Äldre uppgift', status = $1::text, resolved_at = case when $1::text = 'open' then null else now() end where task_type = 'grid_termination_notice'`, [status])
  })

  it('en äldre uppsägning utan slag och slutdag kompletteras, granskas och blir Z08H', async () => {
    await terminate()
    await beforeKind()
    const artifact = await archived()
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: expect.arrayContaining(['registered_rescission_kind_missing']) })
    await expect(correct({ supplyEndOn: null })).rejects.toThrow('supplier_termination_end_required')
    await correct({}, 'Uppgifterna saknades')
    expect(await task()).toMatchObject({ title: 'Hävning: granska och sänd Z08H i dag', metadata: { termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false } })
    const review = await must(reviewRescission(db, A, artifact))
    expect(review).toMatchObject({ status: 'authorized', missing: [] })
    expect((await z08hDraft(review.mandateId!)).draft).toMatchObject({ messageCode: 'Z08', rawPayload: expect.stringContaining('202701210000:203') })
    expect(await rows(`select old_values, new_values ->> 'supplyEndOn' as new, metadata ->> 'reason' as reason from public.audit_logs where action = 'supplier_termination_kind_corrected'`))
      .toEqual([{ old_values: { termination_kind: null, supplyEndOn: null, disconnectionRequested: null, disconnectionRequestedOn: null }, new: LAST_DAY, reason: 'Uppgifterna saknades' }])
  })

  it('en äldre uppgift som redan är stängd öppnas igen när det var en hävning, men inte vid annan uppsägning', async () => {
    await terminate()
    await beforeKind('completed')
    await correct({ kind: 'other', supplyEndOn: null, disconnectionRequested: null })
    expect(await task()).toMatchObject({ title: 'Äldre uppgift', status: 'completed', metadata: { termination_kind: 'other' } })
    await expect(correct({})).rejects.toThrow('supplier_termination_task_closed')
    await beforeKind('completed')
    await correct({})
    expect(await task()).toMatchObject({ title: 'Hävning: granska och sänd Z08H i dag', status: 'open', metadata: { termination_kind: 'rescission' } })
  })

  it('utan behörighet i bolaget nekas rättelsen', async () => {
    await terminate()
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', B.registrar)).rejects.toThrow('supplier_termination_correction_forbidden')
    await asOwner(() => db.query(`delete from public.user_permissions where user_id = $1 and permission_key = 'contracts.write'`, [A.reviewer]))
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', A.reviewer)).rejects.toThrow('supplier_termination_correction_forbidden')
    expect((await task()).metadata.termination_kind).toBe('rescission')
    expect(await rows(`select 1 from public.audit_logs where action = 'supplier_termination_kind_corrected'`)).toEqual([])
  })

  it('utan ny slutdag står den registrerade kvar vid annan uppsägning', async () => {
    await terminate()
    await correct({ kind: 'other', supplyEndOn: null, disconnectionRequested: null })
    expect((await task()).metadata.supplyEndOn).toBe(LAST_DAY)
  })
})

describe('uppgiften stängs av bevis', () => {
  it('positivt APERAK stänger uppgiften, och Z05L läggs till som bevis', async () => {
    await terminate()
    const { review } = await approved()
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    const message = await sent(review.mandateId!, { aperak: 'positive', z05l: true })
    expect(await settle()).toEqual({ completed: 1, failed: 0 })
    expect(await task()).toMatchObject({ status: 'completed', metadata: { z08hMessageId: message.z08h, aperakOutcome: 'positive', aperakMessageId: message.aperak, z05lMessageId: message.z05l, onTime: true } })
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    expect(await alarms()).toEqual([])
  })

  it('ett avvisat eller obesvarat Z08H håller uppgiften öppen', async () => {
    await terminate()
    const { review } = await approved()
    const { z08h } = await sent(review.mandateId!)
    await settle()
    expect(await task()).toMatchObject({ status: 'open', title: 'Z08H är sänd – invänta positivt APERAK i dag' })
    expect(await alarms()).toEqual([])
    at('2027-01-05T18:00:00+01:00')
    const rejection = await answered(z08h, 'negative')
    await settle()
    expect(await task()).toMatchObject({ status: 'open', title: 'Nätföretaget har avvisat Z08H', metadata: { aperakOutcome: 'negative' } })
    expect((await alarms()).map(alarm => [alarm.kind, alarm.event_key])).toEqual([['termination_rescission_rejected', `task:${(await task()).id}:rescission_rejected:${rejection}`]])
    at('2027-01-05T19:00:00+01:00')
    // Ett mandat räcker till ett Z08H. En ny sändning kräver ett nytt granskat underlag.
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    const next = await must(archiveRescission(db, A, supply, LAST_DAY, undefined, { bytesBase64: Buffer.from('Nytt beslut om hävning. Avtalet hävs på grund av väsentligt kontraktsbrott.').toString('base64') }))
    await sent((await must(reviewRescission(db, A, next))).mandateId!)
    await settle()
    expect((await task()).metadata).not.toHaveProperty('aperakOutcome')
  })

  it('ett prov i testmiljön stänger inte uppgiften för ett bolag med skarp Ediel', async () => {
    await terminate()
    const { review } = await approved()
    await sent(review.mandateId!, { aperak: 'positive' })
    await asOwner(() => db.query(`insert into public.tenant_ediel_profiles(id, company_id, environment, market, is_enabled, valid_from) values ($1, $2, 'production', 'electricity', true, now() - interval '1 day')`, [PROFILE, A.company]))
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    expect((await task()).status).toBe('open')
  })

  it('larmar direkt, igen när dagen har passerat, och när svaret saknas', async () => {
    await terminate()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_today'])
    await restart('2027-01-06T08:00:00+01:00')
    await terminate()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_late'])
    at(TERMINATED)
    const { review } = await approved()
    await sent(review.mandateId!)
    await settle()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_unanswered'])
  })

  it('varken servern eller en inloggad kan stänga, ta bort eller ändra uppgiften vid sidan av beviset', async () => {
    await terminate()
    const { id } = await task()
    for (const sql of [`update public.customer_operation_tasks set status = 'done' where id = $1`, `update public.customer_operation_tasks set status = 'cancelled' where id = $1`,
      `update public.customer_operation_tasks set metadata = metadata || '{"aperakOutcome":"positive"}' where id = $1`, `update public.customer_operation_tasks set due_at = due_at + interval '1 day' where id = $1`, `delete from public.customer_operation_tasks where id = $1`]) {
      await db.exec('savepoint direct')
      await db.exec('set local role service_role')
      await expect(db.query(sql, [id])).rejects.toThrow('termination_notice_requires_evidence')
      await db.exec('rollback to savepoint direct')
    }
    await db.exec('set local role service_role')
    await db.query(`update public.customer_operation_tasks set status = 'in_progress' where id = $1`, [id])
    await db.exec('reset role')
    expect((await task()).status).toBe('in_progress')
  })

  it('ett annat bolag når inte uppsägningen', async () => {
    await terminate()
    const { artifact } = await approved()
    expect((await readArtifact(artifact.artifactId, B)).error?.message).toBe('supply_rescission_artifact_unavailable')
    expect((await reviewRescission(db, B, artifact)).error).not.toBeNull()
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', B.registrar, B)).rejects.toThrow('supplier_termination_contract_not_in_company')
    expect((await task()).metadata.termination_kind).toBe('rescission')
  })
})

describe('larmkön med uppsägningarna ovanpå de äldre källorna', () => {
  const queueSection = () => { const sql = readFileSync(`supabase/migrations/${SAME_DAY_MIGRATION}`, 'utf8'), from = sql.indexOf('-- LARMKÖN:'); return sql.slice(from, sql.indexOf('\n$$;', sql.indexOf('CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1()', from)) + 4) }
  const functions = () => rows(`select p.proname as name, p.prosecdef as definer, p.proconfig as config, has_function_privilege('service_role', p.oid, 'execute') as service,
    has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as client,
    exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner) as others, md5(p.prosrc) as body
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'gridex_ops_alarm_mail_queue%' order by 1`)

  it('ger varje äldre slag, bytets 24 timmar och uppsägningen exakt en gång', async () => {
    await terminate()
    const alarmId = (n: number) => `26700000-0000-4000-8000-${String(800000 + n).padStart(12, '0')}`
    await asOwner(async () => {
      const work = (n: number, type: string, metadata: Record<string, string>) => db.query(`insert into public.customer_operation_tasks(id, company_id, customer_id, task_type, status, priority, title, due_at, metadata) values ($1, $2, $3, $4, 'open', 'critical', 'Syntetisk', now(), $5)`,
        [alarmId(n), A.company, A.customer, type, JSON.stringify({ environment: 'production', eventKey: String(n), lastResortTaskKey: String(n), ...metadata })])
      await work(1, 'ediel_response_risk', { answer: 'APERAK', edielMessageId: alarmId(21) })
      await work(2, 'ediel_response_risk', { answer: 'CONTRL', edielMessageId: alarmId(22) })
      await work(3, 'last_resort_urgent_review', { lastResortCaseId: alarmId(23) })
      await work(4, 'last_resort_notice', { lastResortMessageId: alarmId(24) })
      for (const [n, cause] of [[5, 'party_unclear'], [6, 'mandate_missing']] as const) await db.query(`insert into public.ediel_unresolved_items(id, company_id, issue_type, severity, status, environment, reason, raw_payload, extracted_identifiers)
        values ($1, null, 'ediel_response_risk', 'critical', 'open', 'production', 'Syntetisk', 'x', $2)`, [alarmId(n), JSON.stringify({ responseRisk: { eventKey: alarmId(n), cause } })])
      await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key, environment, current_send_attempt_id) values ($1, $2, $3, 'delivery_uncertain', 'k', 'production', $4)`, [alarmId(7), A.company, alarmId(27), alarmId(37)])
      await db.query(`insert into public.ediel_drift_alarms(id, company_id, environment, alarm_kind, alarm_key, severity, summary) values ($1, $2, 'production', 'ack_deadline_overdue', 'k', 'critical', 'x')`, [alarmId(8), A.company])
      await db.query(`insert into public.ediel_certificates(id, company_id, environment, status, usage, certificate_fingerprint, secret_reference, valid_to, warning_days_before_expiry, critical_days_before_expiry) values ($1, $2, 'production', 'active', 'sender_signing', 'syntetisk', 'syntetisk', now() + interval '5 days', 60, 30)`, [alarmId(9), A.company])
      await db.query(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, incoming_supplier_name) values ($1, $2, $3, $4, $5, 'Syntetiskt')`, [alarmId(10), A.company, A.customer, A.site, A.point])
      await db.query(`insert into public.ediel_rule_reviews(id, company_id, environment, rule_id, subject_type, subject_key, status, input_refs, outcome, rule_edition, review_hash, last_reviewed_at) values ($1, $2, 'production', 'T24', 'supplier_switch', 'syntetisk', 'late', $3, $4, 'syntetisk', $5, now())`,
        [alarmId(11), A.company, JSON.stringify({ switchRequestId: alarmId(10) }), JSON.stringify({ limitAt: '2027-01-05T10:00:00Z', alarm: { step: '15', phase: 'passed' }, alarms: [{ event: '15', step: '15', dueAt: '2027-01-05T10:00:00Z', phase: 'passed' }] }), 'a'.repeat(64)])
    })
    const queue = await rows<{ event_key: string; kind: string }>('select event_key, kind from public.gridex_ops_alarm_mail_queue_v1()')
    // Bytets larm känns igen på nyckeln. Slagets namn säger också om tiden är hotad eller har gått ut.
    expect(queue.map(alarm => alarm.event_key === `switch24h:${alarmId(11)}:15` ? 'switch_24h' : alarm.kind).sort()).toEqual(['ack_overdue', 'certificate_expiring', 'delivery_uncertain', 'last_resort_notice', 'last_resort_urgent_review', 'mandate_missing',
      'party_unclear', 'response_aperak', 'response_contrl', 'switch_24h', 'termination_rescission_today'])
    expect(new Set(queue.map(alarm => alarm.event_key)).size).toBe(queue.length)
  })

  it('behåller SECURITY DEFINER och search_path, och bara ägaren får köra de namnbytta källorna', async () => {
    const config = ['search_path=pg_catalog']
    expect(await functions()).toEqual([
      expect.objectContaining({ name: 'gridex_ops_alarm_mail_queue_sources_v1', definer: true, config, service: false, client: false, others: false }),
      expect.objectContaining({ name: 'gridex_ops_alarm_mail_queue_v1', definer: true, config, service: true, client: false }),
    ])
  })

  it('en omkörning byter inte namn två gånger', async () => {
    const before = await functions()
    await db.exec(queueSection())
    expect(await functions()).toEqual(before)
  })

  it('avbryts med ett tydligt fel när bytets larm saknas i kön, och ändrar då inget', async () => {
    await db.exec(`drop function public.gridex_ops_alarm_mail_queue_v1();
      alter function public.gridex_ops_alarm_mail_queue_sources_v1() rename to gridex_ops_alarm_mail_queue_v1`)
    const older = readFileSync('supabase/migrations/20261223600000_ops_alarm_mail.sql', 'utf8'), from = older.indexOf('CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1()')
    await db.exec(older.slice(from, older.indexOf('\n$$;', from) + 4))
    const before = await functions()
    await db.exec('savepoint order_guard')
    await expect(db.exec(queueSection())).rejects.toThrow('supplier_termination_alarm_queue_requires_20261226800000')
    await db.exec('rollback to savepoint order_guard')
    expect(await functions()).toEqual(before)
  })
})

it('ingen klientroll når de nya funktionerna', async () => {
  expect(await rows(`select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon', 'authenticated']) r
    where (n.nspname = 'public' and p.proname in ('gridex_rescission_bars_v1', 'gridex_apply_termination_kind_v1', 'gridex_record_supplier_termination_withdrawal_v3', 'gridex_correct_supplier_termination_kind_v1',
      'ediel_approve_late_supply_rescission_v1', 'gridex_settle_rescission_notices_v1', 'gridex_termination_notice_alarms_v1', 'gridex_ops_alarm_mail_queue_v1', 'gridex_complete_termination_grid_notice_v3')
      or n.nspname = 'gridex_supply_rescission' and p.proname in ('termination_blocks_v1', 'send_day_block_v1', 'sent_rescission_v1')) and has_function_privilege(r, p.oid, 'execute')`)).toEqual([])
  expect(await rows(`select has_function_privilege('service_role', 'public.gridex_record_supplier_termination_withdrawal_v2(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid)', 'execute') as old`)).toEqual([{ old: false }])
})
