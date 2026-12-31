// r4456: PB.03, NY.53, NY.63
// Två personer beslutar samtidigt på en riktig databas med riktiga inloggningar: högst en version av
// kunduppgifterna gäller, och en återkallelse låter aldrig en äldre version börja gälla. Ett redan sänt Z03
// går att återta hela vägen från handläggarens begäran, även när uppgifterna har rättats eller återkallats.
// Nätets Z04 med framtida start hör till det Z03 som sändes, aldrig till ett som har ersatts.
// E-postservern är ersatt; inget lämnar provet.
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
const smtp = vi.hoisted(() => vi.fn())
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: smtp }) } }))
import { decisionUser } from './helpers/ediel-decision-original-native-fixture'
import { addProductionConstraints, dropProductionConstraints, OUTBOUND_BUSINESS_EVENT_INDEX } from '../__tests__/helpers/r443ProductionForm'
import { seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal, type NormalSwitchStageNativeFixture } from './helpers/ediel-normal-switch-native-fixture'
import { supabaseService } from '@/lib/supabase/service'
import { getEdielMessageById } from '@/lib/ediel/db'
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'
import { prepareAndQueueSwitchCancellation } from '@/lib/ediel/flows/prodatSwitchCancellation'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { buildCancellationProspectiveZ04 } from './helpers/ediel-cancellation-prospective-source-2ea'
import { nativeProdatReception } from './helpers/nativeProdatReception'
import { seedOriginalMailboxNative } from './helpers/originalMailboxNative'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import { matchMeteringPointForInbound, matchOutboundRequestForInbound } from '@/lib/inbound-mail/inboundMatcher'
import { createInboundEdielMessage } from '@/lib/inbound-mail/inboundStatusUpdater'

vi.mock('server-only', () => ({}))
// Knappens åtgärd körs på riktigt. Bara inloggningen och sidans uppdatering är ersatta.
const signedIn = vi.hoisted(() => ({ companyId: '', userId: '', roles: ['company_admin'], isPlatformAdmin: false, permissions: ['communication.read', 'communication.write'] }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<Record<string, unknown>>(), requireAdminActionAccess: async () => signedIn }))
vi.mock('@/lib/customer-notifications/notificationOrchestrator', () => ({ enqueueCustomerLifecycleNotification: async () => null }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: async () => null }))

const permissions = ['communication.read', 'communication.write', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write', 'metering.read', 'metering.write', 'ediel.source.review']
type Archived = { artifactId: string; sourceHash: string; agreementHash: string; claimsHash: string }

type Fixture = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>> | NormalSwitchStageNativeFixture

/** Tre handläggare i bolaget som registrerar, godkänner och återkallar kunduppgifter ur fixturens avtal. */
async function handlers(f: Fixture) {
  const password = randomUUID() + 'Aa1!'
  const [uploader, reviewer, second] = [await decisionUser(f.companyId, permissions, password), await decisionUser(f.companyId, permissions, password), await decisionUser(f.companyId, permissions, password)]
  const document = sql<{ bucket: string; path: string }>(`SELECT jsonb_build_object('bucket',storage_bucket,'path',storage_path) FROM public.customer_contract_documents
    WHERE company_id=${literal(f.companyId)} AND customer_contract_id=${literal(f.contractId)} AND document_type='signed_contract_pdf' ORDER BY id LIMIT 1`)
  const stored = await supabaseService.storage.from(document.bucket).download(document.path)
  expect(stored.error).toBeNull()
  const pdf = Buffer.from(await stored.data!.arrayBuffer())
  // Fixturens egen uppgift är den äldre version som aldrig får börja gälla igen.
  const seeded = sql<{ identity: unknown; masterdata: Record<string, unknown> }>(`SELECT jsonb_build_object('identity',customer_identity,'masterdata',end_user_masterdata) FROM gridex_customer_masterdata.signed_declarations WHERE company_id=${literal(f.companyId)}`)
  const archive = async (street: string, validFrom = '2026-02-01T00:00:00+01:00') => {
    const claims = { customerIdentity: seeded.identity, endUserMasterdata: { ...seeded.masterdata, streetParts: [street] }, sourceReference: 'Syntetiskt avtal', sourceVersion: street, validFrom, validTo: null }
    const packet = { format: 'ediel_contract_registered_source_v1', kind: 'masterdata_declaration', environment: 'test', contractId: f.contractId, agreementHash: createHash('sha256').update(pdf).digest('hex'), claims }
    const result = await uploader.client.rpc('ediel_archive_contract_original_source_v1', { p_company_id: f.companyId, p_actor_user_id: uploader.id, p_contract_id: f.contractId, p_environment: 'test', p_kind: 'masterdata_declaration',
      p_submission: { agreementBase64: pdf.toString('base64'), sourceBase64: Buffer.from(JSON.stringify(packet)).toString('base64'), issuerKeyId: null, representationId: null, signatureHex: null } })
    expect(result.error).toBeNull()
    expect(result.data.missing).toEqual(['independent_current_source_review'])
    return { street, ...result.data as Archived }
  }
  const approve = async (actor: typeof reviewer, a: Archived) => {
    const result = await actor.client.rpc('ediel_review_contract_original_source_v1', { p_company_id: f.companyId, p_actor_user_id: actor.id, p_artifact_id: a.artifactId,
      p_review: { sourceHash: a.sourceHash, agreementHash: a.agreementHash, claimsHash: a.claimsHash, decision: 'approve', reason: 'Syntetisk samtidig granskning' } })
    expect(result.error).toBeNull()
    return String(result.data.status)
  }
  const revoke = async (a: Archived) => {
    const result = await supabaseService.rpc('ediel_revoke_customer_masterdata_source_v1', { p_company_id: f.companyId, p_actor_user_id: reviewer.id, p_artifact_id: a.artifactId, p_reason: 'Syntetisk återkallelse' })
    return result.error?.message ?? String(result.data.status)
  }
  const prepare = () => supabaseService.rpc('ediel_prepare_customer_masterdata_v1', { p_company_id: f.companyId, p_customer_id: f.customerId, p_actor_user_id: uploader.id, p_as_of: `${futureNativeSupplyDate()}T00:00:00+01:00`, p_environment: 'test' })
  const applies = async () => {
    const result = await prepare()
    expect(result.error).toBeNull()
    return result.data.status === 'authorized' ? result.data.endUserMasterdata.streetParts[0] as string : (result.data.missing as string[]).join()
  }
  return { archive, approve, revoke, prepare, applies, reviewer, second }
}

it('samtidiga granskningar och återkallelser ger högst en gällande version', async () => {
  const f = await seedNormalSwitchNativeFixture()
  const { archive, approve, revoke, applies, reviewer, second } = await handlers(f)
  const sent = () => sql(`SELECT jsonb_agg(jsonb_build_object('id',id,'payload',raw_payload,'hash',immutable_payload_hash) ORDER BY id) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound'`)
  const before = sent()
  expect(before).toHaveLength(1)

  const latest = () => sql<string>(`SELECT to_jsonb(end_user_masterdata#>>'{streetParts,0}') FROM gridex_customer_masterdata.signed_declarations WHERE company_id=${literal(f.companyId)} ORDER BY valid_from DESC,approved_at DESC LIMIT 1`)

  let current = await applies()
  for (let round = 1; round <= 4; round++) {
    // Olika personer godkänner var sin version i samma ögonblick.
    const versions = [await archive(`Gatan ${round}A`), await archive(`Gatan ${round}B`)]
    const statuses = await Promise.all([approve(reviewer, versions[0]), approve(second, versions[1])])
    expect(statuses).toContain('authorized')
    current = await applies()
    expect(versions.filter((_, n) => statuses[n] === 'authorized').map(v => v.street)).toContain(current)
    expect(current).toBe(latest())

    // Den gällande återkallas två gånger samtidigt som en ny godkänns.
    const winner = versions.find(v => v.street === current)!, next = await archive(`Gatan ${round}C`)
    const [first, repeated, approved] = await Promise.all([revoke(winner), revoke(winner), approve(reviewer, next)])
    expect([first, repeated].sort()).toEqual(['contract_intake_already_revoked', 'revoked'])
    const after = await applies()
    expect(approved === 'authorized' ? [next.street, 'registered_masterdata_revoked'] : ['registered_masterdata_revoked']).toContain(after)

    // En version som godkänns efter återkallelsen gäller.
    const settled = await archive(`Gatan ${round}D`)
    expect(await approve(second, settled)).toBe('authorized')
    expect(await applies()).toBe(settled.street)
  }
  expect(sent()).toEqual(before)
})

afterEach(() => { vi.unstubAllEnvs() })
/** E-postservern tar emot allt, utan att något skickas. */
function mail(email = 'recipient@example.invalid') {
  for (const [key, value] of Object.entries({ EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: 'synthetic@example.invalid',
    EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato' })) vi.stubEnv(key, value)
  smtp.mockImplementation(async () => ({ accepted: [email], rejected: [], messageId: randomUUID(), response: '250 synthetic accepted' }))
}
type Billing = { street: string; postalCode: string; city: string }
/** Ett vanligt ärende: ingen har sparat ett val av fakturamottagare, och avtalet har sin faktureringsadress. */
function withoutChoice(f: Fixture, billing: Partial<Billing>) {
  sql(`UPDATE public.supplier_switch_requests SET validation_snapshot='{}'::jsonb WHERE id=${literal(f.switchId)} AND company_id=${literal(f.companyId)}`)
  bill(f, billing)
}
function bill(f: Fixture, billing: Partial<Billing>) {
  sql(`UPDATE public.customer_contracts SET billing_address_same_as_site=false,billing_street=${literal(billing.street ?? '')},billing_postal_code=${literal(billing.postalCode ?? '')},billing_city=${literal(billing.city ?? '')} WHERE id=${literal(f.contractId)} AND company_id=${literal(f.companyId)}`)
}
/** Fixturens kundnummer är ett långt internt id. Avtalet får här ett nummer av den längd som databasen ger en vanlig kund. */
const numberContract = (f: { companyId: string; contractId: string }) => { sql(`UPDATE public.customer_contracts SET contract_number=public.gridex_next_contract_number(company_id,'100001') WHERE id=${literal(f.contractId)} AND company_id=${literal(f.companyId)}`) }
/** Ett leverantörsbyte vars Z03 bygger på en registrerad och godkänd uppgift som går att återkalla. Vid inflyttning gäller uppgiften först från startdagen. */
async function switchWithApprovedSource(billing?: Billing, moveIn = false) {
  mail()
  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true, correctedSource: true, requestedStartDate: futureNativeSupplyDate(20), provider: mail })
  numberContract(f)
  if (billing) withoutChoice(f, billing)
  if (moveIn) sql(`UPDATE public.supplier_switch_requests SET prodat_variant='LK',prodat_reason='Z23',request_type='move_in' WHERE id=${literal(f.switchId)} AND company_id=${literal(f.companyId)}`)
  const people = await handlers(f), validFrom = moveIn ? `${f.requestedStartDate}T00:00:00+01:00` : undefined
  const source = await people.archive('Testgatan 1', validFrom)
  expect(await people.approve(people.reviewer, source)).toBe('authorized')
  const queued = await prepareAndQueueEdielZ03({ actorUserId: f.actorUserId, switchRequestId: f.switchId, communicationRouteId: f.routeId, environment: 'test' })
  const send = async (id: string) => sendEdielMessageViaSmtp((await getEdielMessageById(id))!, { actorUserId: f.actorUserId, smtpMimeMode: 'nodemailer-attachment' })
  return { f, ...people, source, validFrom, queued, send }
}
const correct = async (c: Awaited<ReturnType<typeof switchWithApprovedSource>>) => { expect(await c.approve(c.second, await c.archive('Rättgatan 2', c.validFrom))).toBe('authorized') }
const withdraw = async (c: Awaited<ReturnType<typeof switchWithApprovedSource>>) => { expect(await c.revoke(c.source)).toBe('revoked') }

it.each([['rättats', correct, 'Rättgatan 2'], ['återkallats', withdraw, 'registered_masterdata_revoked']] as const)('ett sänt Z03 går att återta och sända när uppgifterna har %s efteråt', async (_, change, now) => {
  const c = await switchWithApprovedSource()
  await c.send(c.queued.id)
  const original = (await getEdielMessageById(c.queued.id))!
  expect(original.status).toBe('sent')
  await change(c)
  expect(await c.applies()).toBe(now)
  const result = await prepareAndQueueSwitchCancellation({ companyId: c.f.companyId, switchRequestId: c.f.switchId, actorUserId: c.f.actorUserId, preferredRouteId: c.f.routeId, environment: 'test' })
  expect(result.status).toBe('queued')
  if (!('message' in result)) throw Error('z03c_message_required')
  const customer = (raw: string) => raw.split("'").filter(segment => segment.startsWith('NAD+UD'))
  expect(customer(result.message.raw_payload!)).toEqual(customer(original.raw_payload!))
  expect(customer(result.message.raw_payload!).join()).toContain('Testgatan 1')
  expect(result.message).toMatchObject({ company_id: c.f.companyId, message_code: 'Z03', original_message_id: original.id })
  await c.send(result.message.id)
  expect((await getEdielMessageById(result.message.id))!.status).toBe('sent')
  expect((await getEdielMessageById(original.id))!.raw_payload).toBe(original.raw_payload)
})

it.each([['rättats', correct], ['återkallats', withdraw]] as const)('ett Z03 som inte är sänt stoppas när uppgifterna har %s', async (_, change) => {
  const c = await switchWithApprovedSource()
  smtp.mockClear()
  await change(c)
  await expect(c.send(c.queued.id)).rejects.toThrow(/customer_masterdata|registered_masterdata/)
  expect(smtp).not.toHaveBeenCalled()
  expect((await getEdielMessageById(c.queued.id))!.status).not.toBe('sent')
})

/** Handläggaren trycker "Förbered Z03". */
const press = (c: Awaited<ReturnType<typeof switchWithApprovedSource>>, environment = 'test') => {
  signedIn.companyId = c.f.companyId; signedIn.userId = c.f.actorUserId
  const form = new FormData()
  for (const [key, value] of Object.entries({ switchRequestId: c.f.switchId, communicationRouteId: c.f.routeId, forceRegenerate: 'true', environment })) form.set(key, value)
  return prepareZ03WithReasonAction(null, form)
}
const switchState = (c: Awaited<ReturnType<typeof switchWithApprovedSource>>) => sql<{ switch: { outbound_z03_message_id: string }, messages: unknown[], outbox: { ediel_message_id: string, status: string }[], requests: { status: string }[] }>(`SELECT jsonb_build_object(
  'switch',(SELECT to_jsonb(s) FROM public.supplier_switch_requests s WHERE id=${literal(c.f.switchId)}),
  'messages',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at,m.id) FROM public.ediel_messages m WHERE switch_request_id=${literal(c.f.switchId)}),
  'outbox',(SELECT jsonb_agg(to_jsonb(o) ORDER BY o.created_at,o.id) FROM public.ediel_outbox o WHERE company_id=${literal(c.f.companyId)}),
  'requests',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at,r.id) FROM public.outbound_requests r WHERE source_id=${literal(c.f.switchId)}))`)

const parties = (raw: string | null, role: string) => (raw ?? '').split("'").filter(segment => segment.startsWith(`NAD+${role}`))

/** Driftens spärr mot två levande utskick, och dess egna nycklar och villkor, saknas i provdatabasen. Redan sparade rader prövas inte. */
const guard = (guarded: boolean) => { sql(`DROP INDEX IF EXISTS public.outbound_requests_canonical_business_event_uidx; ${dropProductionConstraints()} ${guarded ? `${OUTBOUND_BUSINESS_EVENT_INDEX}; ${addProductionConstraints(false)}` : ''} SELECT to_jsonb(true)`) }
afterEach(() => { guard(false) })

it.each([['utan', false], ['med', true]] as const)('ett vanligt ärende utan sparat val: rättad och godkänd adress ger ett nytt Z03, och det gamla avbryts (%s driftens spärr och nycklar)', async (_, guarded) => {
  guard(guarded)
  const c = await switchWithApprovedSource({ street: 'Testgatan 1', postalCode: '12345', city: 'Teststad' })
  const first = (await getEdielMessageById(c.queued.id))!
  expect(first.status).toBe('queued')
  expect(parties(first.raw_payload, 'UD').join()).toContain('Testgatan 1')
  // Fält 261 är avtalets eget nummer.
  const agreement = sql<string>(`SELECT to_jsonb(contract_number) FROM public.customer_contracts WHERE id=${literal(c.f.contractId)}`)
  expect(agreement).toBeTruthy()
  expect((first.raw_payload ?? '').split("'")).toContain(`RFF+ANJ:${agreement}`)
  // Avtalet faktureras till kundens adress. Då skickas ingen fakturamottagare.
  expect(parties(first.raw_payload, 'IV')).toEqual([])

  await correct(c)
  // Avtalets faktureringsadress är nu en annan än kundens, och skickas därför med.
  expect(await press(c)).toBeNull()
  const after = switchState(c), replacement = (await getEdielMessageById(after.switch.outbound_z03_message_id))!
  expect(replacement.id).not.toBe(first.id)
  expect(replacement).toMatchObject({ company_id: c.f.companyId, environment: 'test', status: 'queued', message_code: 'Z03' })
  expect(parties(replacement.raw_payload, 'UD').join()).toContain('Rättgatan 2')
  expect(parties(replacement.raw_payload, 'IV').join()).toContain('Testgatan 1')
  expect((await getEdielMessageById(first.id))!.status).toBe('cancelled')
  expect(Object.fromEntries(after.outbox.map(row => [row.ediel_message_id, row.status]))).toEqual({ [first.id]: 'superseded', [replacement.id]: 'queued' })
  expect(after.requests.map(row => row.status)).toEqual(['cancelled', 'prepared'])

  smtp.mockClear()
  await expect(c.send(first.id)).rejects.toThrow()
  expect(smtp).not.toHaveBeenCalled()
  mail()
  await c.send(replacement.id)
  expect((await getEdielMessageById(replacement.id))!.status).toBe('sent')
})

/** Nätets svar kommer med post och går genom det vanliga intaget. `li` är ärendereferensen som nätet svarar på. */
async function gridOwnerConfirms(c: Awaited<ReturnType<typeof switchWithApprovedSource>>, li: string, reason: 'Z22' | 'Z23') {
  const { received, receivedAt, edition } = nativeProdatReception()
  const { f } = c, raw = buildCancellationProspectiveZ04({ ...f, caseReference: li }, received).replace("CAV+Z22'", `CAV+${reason}'`)
  expect(raw).toContain(`CAV+${reason}'`)
  const arrived = await seedOriginalMailboxNative(sql, literal, { companyId: f.companyId, environment: 'test', raw, receivedAt, smtpFrom: assertEdielSmtpReadiness().from, reuseCompanyMailbox: true })
  const outboundMatch = await matchOutboundRequestForInbound({ companyId: f.companyId, environment: 'test', parsed: arrived.parsed, inboundEmailMessageId: arrived.inboundEmailMessageId, parseResultId: arrived.parseResultId })
  const meteringPointMatch = await matchMeteringPointForInbound({ companyId: f.companyId, parsed: arrived.parsed })
  const id = await createInboundEdielMessage({ companyId: f.companyId, actorUserId: f.actorUserId, environment: 'test', inboundEmailMessageId: arrived.inboundEmailMessageId, parseResultId: arrived.parseResultId, parsed: arrived.parsed, outboundMatch, meteringPointMatch })
  if (!id) throw Error(`z04_birth_required ${JSON.stringify({ outboundMatch, meteringPointMatch })}`)
  expect((await getEdielMessageById(id))!).toMatchObject({ company_id: f.companyId, message_code: 'Z04', rule_profile_key: `PRODAT:Z04:${reason === 'Z22' ? 'L' : 'LK'}:${edition}` })
  await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: id })
  const partition = sql<unknown>(`SELECT payload->'sourceObjectPartition' FROM public.ediel_message_events WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(id)} AND payload ? 'sourceObjectPartition' ORDER BY created_at DESC LIMIT 1`)
  return { id, partition }
}
/** Kvittensen på Z04 behöver en egen väg till nätet. */
function acknowledgementRoute(f: Fixture) {
  const config = assertEdielSmtpReadiness(), route = randomUUID()
  sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
    VALUES(${literal(route)},${literal(f.companyId)},'Synthetic Z04 ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test','ediel',true,'recipient@example.invalid');
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
    VALUES(${literal(randomUUID())},${literal(f.companyId)},${literal(route)},'Synthetic Z04 ACK profile','test','edifact','edifact',${literal(f.sender)},${literal(f.receiver)},'23-DDQ-PRODAT',true,true,'unencrypted',${literal(config.from)},${literal(config.host)},${config.port},'recipient@example.invalid','recipient@example.invalid')`)
}
/** Allt som en bekräftad eller startad leverans skulle ändra i bolaget. */
const market = (f: Fixture) => sql<{ periods: Record<string, unknown>[], activations: unknown[] }>(`SELECT jsonb_build_object(
  'periods',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]') FROM public.customer_supply_periods p WHERE company_id=${literal(f.companyId)}),
  'switches',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.supplier_switch_requests s WHERE company_id=${literal(f.companyId)}),
  'contracts',(SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.customer_contracts k WHERE company_id=${literal(f.companyId)}),
  'originals',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.ediel_messages m WHERE company_id=${literal(f.companyId)} AND direction='outbound' AND message_code='Z03'),
  'requests',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.outbound_requests r WHERE company_id=${literal(f.companyId)}),
  'confirmations',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.source_message_id),'[]') FROM gridex_received_sources.normal_switch_confirmations n WHERE company_id=${literal(f.companyId)}),
  'activations',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.period_id),'[]') FROM gridex_received_sources.normal_supply_activations a WHERE company_id=${literal(f.companyId)}))`)
const caseReference = (raw: string | null) => {
  const wire = tokenizeEdifact(raw ?? ''), own = wire.segments.filter(segment => segment.tag === 'RFF' && segmentComposite(segment, 1, wire.una)[0] === 'LI')
  expect(own).toHaveLength(1)
  return segmentComposite(own[0], 1, wire.una)[1]
}

it.each([['Z04L', 'Z22', false], ['Z04LK', 'Z23', true]] as const)('%s med framtida start hör till det Z03 som sändes, inte till det som ersattes', async (_, reason, moveIn) => {
  const c = await switchWithApprovedSource({ street: 'Testgatan 1', postalCode: '12345', city: 'Teststad' }, moveIn), { f } = c
  acknowledgementRoute(f)
  const first = (await getEdielMessageById(c.queued.id))!
  expect(first.raw_payload).toContain(`CAV+${reason}'`)
  await correct(c)
  expect(await press(c)).toBeNull()
  const replacement = (await getEdielMessageById(switchState(c).switch.outbound_z03_message_id))!
  expect(replacement.id).not.toBe(first.id)
  expect(parties(replacement.raw_payload, 'UD').join()).toContain('Rättgatan 2')
  await c.send(replacement.id)
  expect((await getEdielMessageById(replacement.id))!.status).toBe('sent')
  const [abandoned, current] = [caseReference(first.raw_payload), caseReference(replacement.raw_payload)]
  expect(abandoned).not.toBe(current)

  // Nätet svarar på det avbrutna Z03:t. Svaret hålls, och ingenting i ärendet ändras.
  const before = market(f)
  expect(before.periods).toEqual([])
  expect((await gridOwnerConfirms(c, abandoned, reason)).partition).toEqual([expect.objectContaining({ disposition: 'held', reason: 'normal_z04_exact_sent_original_required' })])
  expect(market(f)).toEqual(before)

  // Nätet svarar på ersättaren.
  const confirmed = await gridOwnerConfirms(c, current, reason)
  expect(confirmed.partition).toEqual([expect.objectContaining({ disposition: 'applied' })])
  const after = market(f)
  expect(after.periods).toEqual([expect.objectContaining({ company_id: f.companyId, customer_id: f.customerId, contract_id: f.contractId, metering_point_id: f.pointId, status: 'confirmed_by_grid_owner', start_date: f.requestedStartDate, actual_start_date: null,
    source_message_id: confirmed.id, source_switch_request_id: f.switchId, metadata: expect.objectContaining({ normalSourceBasis: expect.objectContaining({ originalMessageId: replacement.id }) }) })])
  expect(Date.parse(String(after.periods[0].market_start_at))).toBe(Date.parse(`${f.requestedStartDate}T00:00:00+01:00`))
  expect(sql(`SELECT jsonb_agg(jsonb_build_object('original',original_message_id,'source',source_message_id,'li',source_object->>'li')) FROM gridex_received_sources.normal_switch_confirmations WHERE company_id=${literal(f.companyId)}`)).toEqual([{ original: replacement.id, source: confirmed.id, li: current }])
  expect(after.activations).toEqual([])

  // Tidskörningen före startdagen ändrar ingenting. Svaret saknar skäl: handläggaren har rätt att köra.
  expect(await advanceSupplyMarketDeadlines({ actorUserId: f.actorUserId, companyId: f.companyId, limit: 10 })).toEqual({ updated: 0 })
  const swept = await supabaseService.rpc('ediel_advance_supply_deadlines_v1', { p_company_id: f.companyId, p_actor_user_id: f.actorUserId, p_limit: 10 })
  expect(swept.error).toBeNull()
  expect(swept.data).toEqual({ updated: 0, normalActivated: 0 })
  expect(market(f)).toEqual(after)
})

it('utan fullständig faktureringsadress i avtalet skapas inget Z03, varken första gången eller som ersättning', async () => {
  const c = await switchWithApprovedSource({ street: 'Testgatan 1', postalCode: '12345', city: 'Teststad' })
  bill(c.f, { street: 'Testgatan 1' })
  const before = switchState(c), text = 'Avtalet saknar en fullständig faktureringsadress. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida och gör anmälan på nytt.'
  expect(await press(c)).toEqual({ error: text })
  expect(switchState(c)).toEqual(before)

  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate(20), provider: mail })
  numberContract(f)
  withoutChoice(f, {})
  await expect(prepareAndQueueEdielZ03({ actorUserId: f.actorUserId, switchRequestId: f.switchId, communicationRouteId: f.routeId, environment: 'test' })).rejects.toThrow(text)
  expect(sql(`SELECT jsonb_build_object('messages',(SELECT count(*) FROM public.ediel_messages WHERE switch_request_id=${literal(f.switchId)}),'requests',(SELECT count(*) FROM public.outbound_requests WHERE source_id=${literal(f.switchId)}))`)).toEqual({ messages: 0, requests: 0 })
})

it.each([['utan', false], ['med', true]] as const)('två samtidiga klick på Förbered Z03 ger ett nytt Z03 (%s driftens spärr och nycklar)', async (_, guarded) => {
  guard(guarded)
  const c = await switchWithApprovedSource({ street: 'Testgatan 1', postalCode: '12345', city: 'Teststad' })
  await correct(c)
  const answers = await Promise.all([press(c), press(c)])
  expect(answers.filter(answer => answer === null)).toHaveLength(1)
  const after = switchState(c), replacement = after.switch.outbound_z03_message_id
  expect(replacement).not.toBe(c.queued.id)
  expect(after.outbox.filter(row => row.status === 'queued').map(row => row.ediel_message_id)).toEqual([replacement])
  expect(after.requests.map(row => row.status).sort()).toEqual(['cancelled', 'prepared'])
  expect((after.messages as { status: string }[]).filter(row => row.status !== 'cancelled')).toHaveLength(1)
})

it('Förbered Z03 med stoppat underlag lämnar det köade orört, och ett godkänt försök ger ett nytt Z03 som köas och sänds', async () => {
  const c = await switchWithApprovedSource()
  const before = switchState(c)
  expect(before.switch.outbound_z03_message_id).toBe(c.queued.id)
  expect(before.outbox.map(row => row.status)).toEqual(['queued'])
  await withdraw(c)
  expect((await press(c))?.error).toContain('Kunduppgifterna ur avtalet är återkallade.')
  expect(switchState(c)).toEqual(before)

  // Ärendets valda fakturamottagare bär kundens gamla adress. Den gissas aldrig om, och det köade Z03:t ligger kvar.
  await correct(c)
  expect(await press(c)).toEqual({ error: 'Anmälan kunde inte skapas. Ärendets uppgift om fakturamottagare stämmer inte med de godkända kunduppgifterna.' })
  expect(switchState(c)).toEqual(before)

  // Ett nytt val för den rättade adressen. Provet skriver valet direkt i ärendet.
  sql(`UPDATE public.supplier_switch_requests SET validation_snapshot=replace(validation_snapshot::text,'Testgatan 1','Rättgatan 2')::jsonb WHERE id=${literal(c.f.switchId)} AND company_id=${literal(c.f.companyId)}`)
  const logged = vi.spyOn(console, 'error')
  const replaced = await press(c)
  expect(replaced, `${replaced?.error} ${JSON.stringify(logged.mock.calls)}`).toBeNull()
  logged.mockRestore()
  const after = switchState(c), replacement = after.switch.outbound_z03_message_id
  expect(replacement).not.toBe(c.queued.id)
  expect((await getEdielMessageById(c.queued.id))!.status).toBe('cancelled')
  const queued = (await getEdielMessageById(replacement))!
  expect(queued).toMatchObject({ company_id: c.f.companyId, environment: 'test', status: 'queued', message_code: 'Z03' })
  expect(queued.raw_payload).toContain('Rättgatan 2')
  expect(Object.fromEntries(after.outbox.map(row => [row.ediel_message_id, row.status]))).toEqual({ [c.queued.id]: 'superseded', [replacement]: 'queued' })
  expect(after.requests.map(row => row.status)).toEqual(['cancelled', 'prepared'])

  smtp.mockClear()
  await expect(c.send(c.queued.id)).rejects.toThrow()
  expect(smtp).not.toHaveBeenCalled()
  mail()
  await c.send(replacement)
  expect(smtp).toHaveBeenCalledOnce()
  expect((await getEdielMessageById(replacement))!.status).toBe('sent')

  // Ett skickat Z03 ersätts aldrig.
  const sent = switchState(c)
  expect(await press(c)).toEqual({ error: 'Ärendets anmälan är redan skickad eller håller på att skickas. Ingen ny har skapats.' })
  expect(switchState(c)).toEqual(sent)
})

it('en förberedelse och en återkallelse som möts väntar på varandra utan att låsa sig', async () => {
  const f = await seedNormalSwitchNativeFixture({ deferOriginal: true })
  const { archive, approve, revoke, prepare, reviewer } = await handlers(f)
  const source = await archive('Testgatan 1')
  expect(await approve(reviewer, source)).toBe('authorized')
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  // En tredje anslutning håller kunden, så att förberedelsen stannar mitt i medan återkallelsen börjar.
  const holder = spawn('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'])
  const released = new Promise(resolve => holder.on('close', resolve))
  holder.stdin.write(`BEGIN; SELECT 'held' FROM public.customers WHERE id=${literal(f.customerId)} AND company_id=${literal(f.companyId)} FOR UPDATE;\n`)
  await new Promise<void>(resolve => holder.stdout.on('data', data => { if (String(data).includes('held')) resolve() }))
  const waiting = () => sql<number>(`SELECT to_jsonb(count(*)) FROM pg_stat_activity WHERE wait_event_type='Lock' AND datname=current_database()`)
  const until = async (count: number) => { for (let n = 0; n < 40 && waiting() < count; n++) await pause(50); expect(waiting()).toBeGreaterThanOrEqual(count) }
  const prepared = Promise.resolve(prepare())
  await until(1)
  const revoked = revoke(source)
  await until(2)
  holder.stdin.end('COMMIT;\n')
  expect(await released).toBe(0)
  const [first, second] = await Promise.all([prepared, revoked])
  expect(first.error).toBeNull()
  expect(first.data).toMatchObject({ status: 'authorized', endUserMasterdata: { streetParts: ['Testgatan 1'] } })
  expect(second).toBe('revoked')
  expect((await prepare()).data).toMatchObject({ status: 'held' })
})
