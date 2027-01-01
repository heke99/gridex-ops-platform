// r4456: NY.53, NY.58, NY.68
// Hela vägen i en egen lokal databas: ett mottaget original, svaren skapas, ställs i kö och sänds en gång var.
// Bolaget är pausat eller avslutat. Bara e-postservern är utbytt. Alla bolag, personer och adresser är påhittade.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const smtp = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: smtp }) } }))

import { getEdielMessageById } from '@/lib/ediel/db'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { matchMeteringPointForInbound, matchOutboundRequestForInbound } from '@/lib/inbound-mail/inboundMatcher'
import { createInboundEdielMessage } from '@/lib/inbound-mail/inboundStatusUpdater'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { utiltsErrGatewayFixture } from '../__tests__/helpers/utiltsErrGatewayFixture'
import { utiltsNativeSourceFixture } from '../__tests__/helpers/utiltsNativeSourceFixture'
import { buildCancellationProspectiveZ04 } from './helpers/ediel-cancellation-prospective-source-2ea'
import { nativeProdatReception } from './helpers/nativeProdatReception'
import { futureNativeSupplyDate, literal, nativeSql as sql, seedNormalSwitchNativeFixture } from './helpers/ediel-normal-switch-native-fixture'
import { recordOriginalMailboxNativeReception, seedOriginalMailboxNative } from './helpers/originalMailboxNative'
import { recordUtiltsTechnicalReception, registerUtiltsIssuer, seedUtiltsIssuerHistoryGround } from './helpers/utiltsConsumptionParties'

const FROM = 'synthetic@example.invalid'
beforeEach(() => {
  smtp.mockReset()
  smtp.mockImplementation(async () => ({ accepted: ['recipient@example.invalid'], rejected: [], messageId: randomUUID(), response: '250 synthetic accepted' }))
  for (const [key, value] of Object.entries({ EDIEL_SHARED_MAILBOX_ADDRESS: FROM, EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend',
    EDIEL_SMTP_FROM: FROM, EDIEL_SMTP_USER: FROM, EDIEL_SMTP_PASS: 'synthetic-only', EDIEL_EMAIL_PROVIDER: 'strato' })) vi.stubEnv(key, value)
})
afterEach(() => vi.unstubAllEnvs())

/** Samma läge i databasen som efter livscykelns övergång. */
const setStatus = (company: string, status: string) => sql(`UPDATE public.companies SET status=${literal(status)},is_active=${status === 'active'} WHERE id=${literal(company)}`)
/** Den tekniska personen måste vara super_admin och medlem. En vanlig medlem förlorar sina rättigheter när bolaget inte är aktivt. */
const makeAutomation = (actor: string) => sql(`INSERT INTO public.admin_users(user_id,role,is_active) VALUES(${literal(actor)},'super_admin',true) ON CONFLICT(user_id) WHERE user_id IS NOT NULL DO UPDATE SET role='super_admin',is_active=true`)
const randomRef = (length = 14) => randomUUID().replaceAll('-', '').slice(0, length)
type Reply = { id: string; family: string; outcome: string | null; status: string; outboxId: string | null; outboxStatus: string | null }
const replies = (company: string, source: string) => sql<Reply[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'family',m.message_family,'outcome',m.ack_outcome,'status',m.status,'outboxId',o.id,'outboxStatus',o.status) ORDER BY m.message_family),'[]')
  FROM public.ediel_messages m LEFT JOIN public.ediel_outbox o ON o.ediel_message_id=m.id WHERE m.company_id=${literal(company)} AND m.direction='outbound' AND m.related_message_id=${literal(source)}`)

function ackRoute(company: string, sender: string, receiver: string, application: string) {
  const config = assertEdielSmtpReadiness(), route = randomUUID()
  sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,environment_type,target_system,is_active,target_email) VALUES(${literal(route)},${literal(company)},'Synthetic ACK','ediel_ack','bilateral_test','ediel',true,'recipient@example.invalid');
    INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,smtp_to,receiver_email,mailbox,smtp_host,smtp_port)
    VALUES(${literal(company)},${literal(route)},'Synthetic ACK','test','edifact','edifact',${literal(sender)},${literal(receiver)},${literal(application)},true,true,'unencrypted','recipient@example.invalid','recipient@example.invalid',${literal(config.from)},${literal(config.host)},${config.port})`)
}

/** Ett bolag som har sänt en Z03 medan det var aktivt, och nätägarens Z04 på den. */
async function switchCase() {
  const f = await seedNormalSwitchNativeFixture({ requestedStartDate: futureNativeSupplyDate(), provider: () => undefined })
  makeAutomation(f.actorUserId)
  ackRoute(f.companyId, f.sender, f.receiver, '23-DDQ-PRODAT')
  smtp.mockClear()
  return f
}
async function receiveZ04(f: Awaited<ReturnType<typeof switchCase>>) {
  const { received, receivedAt, version } = nativeProdatReception()
  const donor = tokenizeEdifact(buildCancellationProspectiveZ04(f, received))
  const body = donor.segments.filter(s => !['UNA', 'UNB', 'UNH', 'UNT', 'UNZ'].includes(s.tag)).map((s, index, segments) => {
    if (s.tag === 'BGM') return `BGM+Z04+${randomRef(20)}+9+AB`
    const previous = segments[index - 1]
    return s.tag === 'CAV' && previous?.tag === 'CCI' && segmentComposite(previous, 2, donor.una)[0] === 'Z14'
      ? `CAV+${segmentComposite(s, 1, donor.una).slice(0, 4).join(donor.una.componentDataElementSeparator)}` : s.raw
  })
  const raw = EdifactEnvelopeCodec.encode({ sender: f.receiver, receiver: f.sender, senderQualifier: '14', receiverQualifier: '14', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true,
    environment: 'test', interchangeReference: randomRef(), messages: [{ messageReference: randomRef(), messageTypeToken: version.messageTypeToken, businessSegments: body }] })
  const mail = await seedOriginalMailboxNative(<T,>(statement: string) => sql<T>(`BEGIN; SET LOCAL ROLE service_role; ${statement}; COMMIT;`), literal,
    { companyId: f.companyId, environment: 'test', raw, receivedAt, smtpFrom: assertEdielSmtpReadiness().from })
  const outboundMatch = await matchOutboundRequestForInbound({ companyId: f.companyId, environment: 'test', parsed: mail.parsed, inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId })
  const meteringPointMatch = await matchMeteringPointForInbound({ companyId: f.companyId, parsed: mail.parsed })
  const id = await createInboundEdielMessage({ companyId: f.companyId, actorUserId: f.actorUserId, environment: 'test', inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId, parsed: mail.parsed, outboundMatch, meteringPointMatch })
  expect(id).toBeTruthy()
  return id!
}

/** Sänder allt som svarar på originalet, genom utkorgen, och prövar att varje svar går ut exakt en gång. */
async function sendReplies(company: string, actor: string, source: string, expected: Array<[string, string]>) {
  const queued = replies(company, source)
  expect(queued.map(reply => [reply.family, reply.outcome])).toEqual(expected)
  smtp.mockClear()
  for (const reply of queued) {
    expect(reply.outboxId).toBeTruthy()
    expect(await sendOutboxItem({ actorUserId: actor, outboxItemId: reply.outboxId!, workerId: `r4456-${randomUUID()}`, smtpMimeMode: 'nodemailer-attachment' })).toMatchObject({ status: 'sent' })
  }
  expect(smtp).toHaveBeenCalledTimes(expected.length)
  for (const reply of replies(company, source)) expect(reply).toMatchObject({ status: 'sent', outboxStatus: 'sent' })
  // Samma original en gång till, och kön en gång till: inget nytt svar.
  await processInboundEdielMessage({ actorUserId: actor, edielMessageId: source })
  for (const reply of queued) expect((await sendOutboxItem({ actorUserId: actor, outboxItemId: reply.outboxId! })).status).not.toBe('sent')
  expect(replies(company, source).map(reply => reply.id)).toEqual(queued.map(reply => reply.id))
  expect(smtp).toHaveBeenCalledTimes(expected.length)
}

describe('NY.53, NY.58: Z04 till ett bolag som inte är aktivt', () => {
  it('pausat bolag tar emot en korrekt Z04: CONTRL och positiv APERAK sänds en gång var', async () => {
    const f = await switchCase()
    setStatus(f.companyId, 'paused')
    const source = await receiveZ04(f)
    await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: source })
    await sendReplies(f.companyId, f.actorUserId, source, [['APERAK', 'positive'], ['CONTRL', 'positive']])
  }, 180_000)

  it('avslutat bolag, Z04 mottagen före slutet: CONTRL och positiv APERAK sänds en gång var', async () => {
    const f = await switchCase(), source = await receiveZ04(f)
    setStatus(f.companyId, 'closed')
    await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: source })
    await sendReplies(f.companyId, f.actorUserId, source, [['APERAK', 'positive'], ['CONTRL', 'positive']])
  }, 180_000)

  it('utan medlemskap i bolaget stoppas svaret som förut', async () => {
    const f = await switchCase(), source = await receiveZ04(f)
    await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: source })
    setStatus(f.companyId, 'paused')
    const outsider = randomUUID()
    sql(`INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous) VALUES(${literal(outsider)},'authenticated','authenticated',${literal(`${outsider}@example.invalid`)},now(),'{}','{}',now(),now(),false,false);
      INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(outsider)},${literal(`${outsider}@example.invalid`)},'Synthetic outsider','active') ON CONFLICT(id) DO UPDATE SET user_status='active'`)
    makeAutomation(outsider)
    smtp.mockClear()
    const queued = replies(f.companyId, source)
    expect(queued).toHaveLength(2)
    for (const reply of queued) await expect(sendEdielMessageViaSmtp((await getEdielMessageById(reply.id))!, { actorUserId: outsider, smtpMimeMode: 'nodemailer-attachment' })).rejects.toBeTruthy()
    expect(smtp).not.toHaveBeenCalled()
    expect(replies(f.companyId, source).map(reply => reply.status)).not.toContain('sent')
  }, 180_000)
})

describe('NY.53, NY.68: nya affärer stoppas', () => {
  it('en Z03 som är märkt som kvittens i utkorgen sänds inte från ett pausat bolag, varken genom kön eller direkt', async () => {
    const f = await seedNormalSwitchNativeFixture({ requestedStartDate: futureNativeSupplyDate() })
    makeAutomation(f.actorUserId)
    const outboxId = sql<string>(`SELECT to_jsonb(id) FROM public.ediel_outbox WHERE ediel_message_id=${literal(f.originalZ03.id)}`)
    sql(`UPDATE public.ediel_outbox SET message_family='APERAK',message_code='APERAK',ack_outcome='positive' WHERE id=${literal(outboxId)}`)
    setStatus(f.companyId, 'paused')
    expect((await sendOutboxItem({ actorUserId: f.actorUserId, outboxItemId: outboxId, workerId: `r4456-${randomUUID()}` })).status).toBe('blocked')
    expect(sql(`SELECT jsonb_build_object('status',status,'reason',blocked_reason) FROM public.ediel_outbox WHERE id=${literal(outboxId)}`)).toEqual({ status: 'blocked_tenant_state', reason: 'tenant_paused' })
    await expect(sendEdielMessageViaSmtp(f.originalZ03, { actorUserId: f.actorUserId, smtpMimeMode: 'nodemailer-attachment' })).rejects.toMatchObject({ message: expect.stringContaining('ediel_transport_actor_not_authorized') })
    expect(smtp).not.toHaveBeenCalled()
  }, 180_000)
})

describe('NY.53, NY.58: UTILTS E66 med fel till ett bolag som inte är aktivt', () => {
  /** Ett litet bolag med anläggning, rutt för svar och en godkänd avsändare av mätvärden. */
  async function meterCase() {
    const free = (from: number, to: number, extra = '') => sql<string>(`SELECT to_jsonb(min(n)::text) FROM generate_series(${from},${to}) n WHERE NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=n::text)${extra}`)
    const own = free(56000, 56999, ` AND NOT EXISTS(SELECT FROM public.ediel_actor_settings x WHERE x.environment='test' AND x.ediel_id=n::text)`)
    const issuer = free(80000, 89999, ` AND NOT EXISTS(SELECT FROM gridex_utilts_issuer.namespaces x WHERE x.registry_actor_key='SYNTHETIC-NATIVE-ISSUER:'||n::text)`)
    const [company, actor, customer, site, point, grid] = Array.from({ length: 6 }, () => randomUUID())
    sql(`INSERT INTO public.companies(id,name,status) VALUES(${literal(company)},'Synthetic response company','active');
      INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous) VALUES(${literal(actor)},'authenticated','authenticated',${literal(`${actor}@example.invalid`)},now(),'{}','{}',now(),now(),false,false);
      INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(actor)},${literal(`${actor}@example.invalid`)},'Synthetic automation','active') ON CONFLICT(id) DO UPDATE SET user_status='active';
      INSERT INTO public.company_memberships(company_id,user_id,membership_role,status,accepted_at,metadata,role,is_active,joined_at,role_key) VALUES(${literal(company)},${literal(actor)},'operations','active',now(),'{}','member',true,now(),'operations');
      INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) SELECT ${literal(actor)},${literal(company)},id,key,'allow','active',true FROM public.permissions WHERE key='metering.write' AND is_active;
      INSERT INTO public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) VALUES(${literal(company)},'test','electricity',true,clock_timestamp()-interval '1 day');
      INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) VALUES(${literal(company)},'test',${literal(actor)},'EdielId',${literal(own)},clock_timestamp()-interval '1 day');
      INSERT INTO public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) VALUES(${literal(company)},'test',${literal(actor)},'electricity_supplier',clock_timestamp()-interval '1 day');
      INSERT INTO public.ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id) VALUES(${literal(company)},'test','Synthetic supplier',${literal(own)},${literal(own)});
      INSERT INTO public.customers(id,company_id,customer_number,name,customer_type) VALUES(${literal(customer)},${literal(company)},${literal(customer)},'Synthetic','private');
      INSERT INTO public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) VALUES(${literal(grid)},${literal(company)},${literal(grid)},${literal(issuer)},'test',true,'active',${literal(issuer)});
      INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,site_type,status,country,facility_id,grid_owner_id) VALUES(${literal(site)},${literal(company)},${literal(customer)},'Synthetic','consumption','active','SE','735999260731000007',${literal(grid)});
      INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,grid_owner_id) VALUES(${literal(point)},${literal(company)},${literal(customer)},${literal(site)},${literal(site)},'735999260731000007','735999260731000007',${literal(grid)})`)
    makeAutomation(actor)
    ackRoute(company, own, issuer, '23-DDQ-E66-T')
    registerUtiltsIssuer(sql, literal, issuer, actor)
    return { company, actor, customer, site, point, grid, own, issuer }
  }
  async function receiveE66(f: Awaited<ReturnType<typeof meterCase>>, outcome: 'accepted' | 'processability_rejected' = 'processability_rejected') {
    const fixture = utiltsErrGatewayFixture({ company: f.company, receiver: f.own, issuer: f.issuer, transactions: [{ reference: `R4456-${randomRef(10)}`, outcome }] })
    const { id, raw, parsed } = utiltsNativeSourceFixture(fixture.raw_payload!.replaceAll('GRIDEX2607E66MSG001', `D${randomRef(16)}`), randomUUID()), receivedAt = '2026-10-15T20:00:00Z'
    const mail = await seedOriginalMailboxNative(sql, literal, { companyId: f.company, environment: 'test', raw, parsed, receivedAt, smtpFrom: FROM, senderEmail: 'recipient@example.invalid' })
    sql(`INSERT INTO public.ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,validation_report,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id)
      VALUES(${[id, f.company, f.customer, f.site, f.point, f.grid].map(literal).join(',')},'test','inbound','edifact','UTILTS','E66','received',${literal(raw)},'{}','{}',${literal(receivedAt)},'{}',${[parsed.applicationReference, f.issuer, f.own, parsed.interchangeReference, mail.inboundEmailMessageId, mail.inboundEmailMessageId].map(literal).join(',')})`)
    await recordOriginalMailboxNativeReception({ ...mail, companyId: f.company, sourceMessageId: id, actorUserId: f.actor })
    const { data } = await supabaseService.from('ediel_messages').select('*').eq('id', id).single()
    await recordUtiltsTechnicalReception(data as EdielMessageRow, f.actor)
    seedUtiltsIssuerHistoryGround(sql, literal, id, f.actor)
    return id
  }

  it.each([['paused', 'före'], ['closed', 'efter']] as const)('bolaget är %s %s mottagningen: CONTRL och UTILTS-ERR sänds en gång var', async (status, when) => {
    const f = await meterCase()
    if (when === 'före') setStatus(f.company, status)
    const source = await receiveE66(f)
    if (when === 'efter') setStatus(f.company, status)
    await processInboundEdielMessage({ actorUserId: f.actor, edielMessageId: source })
    await sendReplies(f.company, f.actor, source, [['CONTRL', 'positive'], ['UTILTS_ERR', 'negative']])
  }, 180_000)

  it('en korrekt E66 till ett pausat bolag tas emot och kvitteras', async () => {
    const f = await meterCase()
    setStatus(f.company, 'paused')
    const source = await receiveE66(f, 'accepted')
    await processInboundEdielMessage({ actorUserId: f.actor, edielMessageId: source })
    await sendReplies(f.company, f.actor, source, [['APERAK', 'positive'], ['CONTRL', 'positive']])
  }, 180_000)
})
