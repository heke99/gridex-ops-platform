import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readStoredPoaPdf } from '@/lib/customers/poaDocuments'
import { findGridOwnerManualContact, isManualSupplierInformationRequest, manualPoaAllowsRequest, readManualSupplierSendContext, readPowerOfAttorneyForSend } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { manualFacilityIssue } from '@/lib/customer-operations/manualFacilityAddress'
import { buildPoaEvidence, resolveManualRecipient } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { archivedPoaSha256, processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { renderManualEmailTemplate } from '@/lib/email/manualGridOwnerTemplates'
import { resolveManualOperationsMailbox, type ManualMailboxChannelType } from '@/lib/email/manualOperationsMailbox'
import { poaMailEvidence } from '@/lib/email/poaMailEvidence'
import { isCustomerProcessingRestricted } from '@/lib/gdpr/restriction'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { ACCESS_CODE_KIND, accessCode, accessCodeHash, CODE_MARK, GRID_OWNER_MAIL_VERSION, NEW_LINK_KIND, linkToken, secureLinkMark, tokenHash } from './secureLink'

/** Samma tid som i databasens funktion som öppnar länken. */
export const SECURE_SESSION_SECONDS = 30 * 60

type Row = Record<string, unknown>
type Bound = { link: string; company: string; request: string; poa: string }
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

export type SecureCase = {
  link: string; caseReference: string | null; company: string; supplier: boolean; recipient: string | null; asks: string[]
  name: string | null; identity: string | null; customerNumber: string | null; address: string | null; facilityId: string | null
  poaReference: string | null; poaVerification: string | null
}
const GENERAL = 'Länken går inte att använda. Svara på mejlet så skickar vi en ny.'
const MESSAGES: Record<string, string> = {
  used: 'Länken är redan använd. Svara på mejlet så skickar vi en ny.',
  expired: 'Länken har gått ut. Svara på mejlet så skickar vi en ny.',
  too_many_attempts: 'För många försök. Vänta en timme och försök igen.',
  wait: 'En kod är redan skickad. Vänta en minut innan ni ber om en ny.',
  too_many_codes: 'Inga fler koder kan skickas för länken. Svara på mejlet så skickar vi en ny länk.',
  code_wrong: 'Koden stämmer inte. Försök igen.',
  code_expired: 'Koden har gått ut. Be om en ny kod.',
  code_missing: 'Be om en kod först.',
  session_expired: 'Tiden har gått ut. Svara på mejlet så skickar vi en ny länk.',
}
/** Ett okänt id och ett återkallat ärende får samma svar. */
export const secureCaseMessage = (code: string) => MESSAGES[code] ?? GENERAL
export class SecureCaseRefused extends Error {
  constructor(readonly code: string) { super(code); this.name = 'SecureCaseRefused' }
}

async function rpc<T>(name: string, args: Row): Promise<T> {
  const { data, error } = await supabaseService.rpc(name, args)
  if (error) throw error
  return data as T
}
function bound(value: unknown): Bound {
  const answer = record(value)
  if (answer.stop || !answer.link) throw new SecureCaseRefused(String(answer.stop ?? 'unknown'))
  return answer as Bound
}
async function readState(token: string, ipHash: string | null): Promise<Bound> {
  // Ett id som inte har rätt form prövas ändå, så att gissningar räknas.
  return bound(await rpc('gridex_grid_owner_link_state_v1', { p_token_hash: tokenHash(token.slice(0, 200)), p_ip_hash: ipHash }))
}

/** Mottagarens kontrollerade adress och fullmakten som de är nu. Elhandlarens ärende har egna krav på behörigheten. */
async function readRecipient(company: string, request: Row, channelType: string) {
  if (isManualSupplierInformationRequest(request)) return readManualSupplierSendContext({ companyId: company, request })
  const [contact, poa] = await Promise.all([
    request.grid_owner_id ? findGridOwnerManualContact({ companyId: company, gridOwnerId: String(request.grid_owner_id), channelType }) : null,
    readPowerOfAttorneyForSend({ companyId: company, poaId: String(request.poa_id) }),
  ])
  return contact && poa ? { contact, poa } : null
}

// Samma krav som när mejlet skickas: mottagaren är fortfarande motpartens kontrollerade adress,
// fullmakten gäller och kunden har inget skydd eller någon spärr.
async function readContext(link: Bound) {
  const one = async (table: string, columns: string, id: unknown) => {
    const { data, error } = await tenantSelect(link.company, table, columns).eq('id', id).maybeSingle()
    if (error) throw error
    return data as Row | null
  }
  const refused = () => new SecureCaseRefused('closed')
  const request = await one('grid_owner_information_requests', '*', link.request)
  const mail = await one('manual_email_outbox', 'id,to_email,from_email,reply_to,subject,recipient_resolution', link.link)
  if (!request || !mail || request.poa_id !== link.poa) throw refused()
  const resolution = record(mail.recipient_resolution)
  const party = await readRecipient(link.company, request, text(resolution.contact_channel_type) ?? text(record(request.metadata).channel_type) ?? 'facility_information_request')
  const current = party && resolveManualRecipient(party.contact).selected_to_email
  if (!current || current.toLowerCase() !== text(mail.to_email)?.toLowerCase()) throw refused()
  const poa = party.poa
  const [customer, site] = await Promise.all([one('customers', '*', request.customer_id), one('customer_sites', '*', request.customer_site_id)])
  if (!customer || !site || poa.id !== link.poa || poa.customer_id !== customer.id || site.customer_id !== customer.id ||
      customer.protected_identity === true || site.protected_identity === true ||
      !manualPoaAllowsRequest(poa, request) || archivedPoaSha256(poa) !== record(resolution.secure_link).document_sha256 ||
      await manualFacilityIssue(link.company, request) ||
      await isCustomerProcessingRestricted({ companyId: link.company, customerId: String(customer.id), operation: 'communications' })) throw refused()
  return { request, mail, customer, site, poa }
}

async function queueMail(company: string, id: string, row: Row, attempt = id) {
  const now = new Date().toISOString(), key = `grid-owner-link:${attempt}`
  const { error } = await tenantInsert(company, 'manual_email_outbox', { ...row, id, attachments: [], status: 'queued',
    provider: 'resend', idempotency_key: key, provider_idempotency_key: key, actual_recipient_email: row.to_email, external_delivery: true,
    next_attempt_at: now, queued_at: now })
  if (error) throw error
}

/** Första klicket. Visar inget, förbrukar inget och skickar en kod till adressen som fick mejlet. */
export async function requestCaseCode(token: string, ipHash: string | null): Promise<void> {
  const link = await readState(token, ipHash)
  const { request, mail } = await readContext(link)
  const id = randomUUID()
  const answer = await rpc<string>('gridex_grid_owner_link_code_v1', { p_company_id: link.company, p_link_id: link.link,
    p_code_hash: accessCodeHash(link.link, accessCode(id)), p_ip_hash: ipHash })
  if (answer !== 'sent') throw new SecureCaseRefused(answer)
  const body = `Hej,\n\nEr kod för ärende ${text(request.case_reference) ?? ''} är ${CODE_MARK}. Den gäller i 15 minuter.\n\nHar ni inte öppnat länken behöver ni inte göra något. Lämna inte koden till någon annan.`
  const { secure_link: _link, mail_reply: _reply, ...resolution } = record(mail.recipient_resolution)
  void _link; void _reply
  await queueMail(link.company, id, { request_id: link.request, to_email: mail.to_email, from_email: mail.from_email, reply_to: mail.reply_to,
    subject: `[${text(request.case_reference) ?? 'Ärende'}] Kod för att öppna ärendet`, body_text: body, body_html: `<p>${body.replaceAll('\n\n', '</p><p>')}</p>`,
    recipient_resolution: { ...resolution, follow_up_kind: ACCESS_CODE_KIND, content_version: GRID_OWNER_MAIL_VERSION } })
  const result = await processManualEmailOutbox({ companyId: link.company, outboxId: id, limit: 1 })
  if (!result.sent && !result.deliveryUncertain) throw new SecureCaseRefused('code_not_sent')
}

/** Rätt kod förbrukar länken. Uppgifterna finns bara i svaret, aldrig i adressen eller i sidans källkod. Sessionen går till en skyddad kaka. */
export async function openCase(token: string, code: string, ipHash: string | null): Promise<{ session: string; details: SecureCase }> {
  const link = await readState(token, ipHash)
  await readContext(link)
  const session = randomBytes(32).toString('base64url')
  const answer = await rpc<string>('gridex_open_grid_owner_link_v1', { p_company_id: link.company, p_link_id: link.link,
    p_code_hash: accessCodeHash(link.link, code.replace(/\D/g, '').slice(0, 6)), p_session_hash: tokenHash(session), p_ip_hash: ipHash })
  if (answer !== 'opened') throw new SecureCaseRefused(answer)
  return { session, details: await readOpenCase(link.link, session, ipHash) }
}

/** En öppnad länk visas igen i samma webbläsare tills de 30 minuterna är slut. Länken och fullmakten prövas på nytt och varje visning loggas. */
export async function readOpenCase(linkId: string, session: string, ipHash: string | null): Promise<SecureCase> {
  const view = await openSession(linkId, session, 'opened', ipHash)
  const { request, customer, site, poa } = await readContext(view)
  const supplier = isManualSupplierInformationRequest(request)
  const [company, owner] = await Promise.all([
    // unscoped: bolagets egen rad har inget company_id, och nätägare och elhandlare kan vara gemensamma. Mottagaren är redan prövad mot bolaget.
    tenantDb(view.company).unscoped().from('companies').select('name,legal_name').eq('id', view.company).maybeSingle(),
    supplier ? tenantDb(view.company).unscoped().from('electricity_suppliers').select('name').eq('id', record(request.metadata).supplier_id).maybeSingle()
      : tenantDb(view.company).unscoped().from('grid_owners').select('name').eq('id', request.grid_owner_id).maybeSingle(),
  ])
  if (company.error) throw company.error
  if (owner.error) throw owner.error
  const proof = poaMailEvidence(poa)
  const person = [customer.first_name, customer.last_name].map(text).filter(Boolean).join(' ')
  return {
    link: view.link, caseReference: text(request.case_reference), company: text(company.data?.legal_name) ?? text(company.data?.name) ?? 'Elhandelsbolaget', supplier, recipient: text(owner.data?.name),
    asks: (Array.isArray(request.requested_fields) ? request.requested_fields : []).flatMap(field => ASKS[String(field)] ?? []),
    name: text(customer.company_name) ?? text(customer.full_name) ?? text(customer.name) ?? (person || null),
    identity: text(customer.personal_number) ?? text(customer.org_number) ?? text(customer.identity_number) ?? text(customer.organization_number),
    customerNumber: text(customer.customer_number),
    address: [text(site.street), [text(site.postal_code), text(site.city)].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null,
    facilityId: text(site.facility_id), poaReference: text(proof.reference), poaVerification: text(proof.verificationReference),
  }
}
// Sessionen gäller bara ärendet den öppnades för, även om samma webbläsare har flera ärenden öppna.
async function openSession(linkId: string, session: string, view: 'opened' | 'document_opened', ipHash: string | null): Promise<Bound> {
  const found = bound(await rpc('gridex_read_grid_owner_link_session_v1', { p_session_hash: tokenHash(session.slice(0, 200)), p_view: view, p_ip_hash: ipHash }))
  if (found.link !== linkId) throw new SecureCaseRefused('unknown')
  return found
}
/** Länken i mejlet öppnad en gång till i samma webbläsare hör till det ärende som den skapades för. */
export const isLinkOf = (token: string, linkId: string) => token === linkToken(linkId)
const ASKS: Record<string, string> = { facility_id: 'Anläggnings-ID', metering_point_id: 'Mätpunkts-ID, om det är ett annat', grid_area_code: 'Nätområde',
  annual_consumption: 'Årsenergi', current_supplier: 'Nuvarande elhandelsföretag', metering_method: 'Mätmetod', reporting_frequency: 'Rapporteringsfrekvens',
  contract_status: 'Avtalsstatus', current_contract_end_date: 'Avtalets slutdatum', binding_period: 'Bindningstid', notice_period: 'Uppsägningstid',
  earliest_supplier_start_date: 'Datum då kunden tidigast kan starta hos en ny elhandlare', cancellation_deadline: 'Datum då avtalet senast måste sägas upp',
  cancellation_registered: 'Om uppsägning redan är registrerad', termination_fee: 'Brytavgift eller annan kostnad vid förtida avslut' }

export async function readCasePoa(linkId: string, session: string, ipHash: string | null): Promise<{ pdf: Buffer; filename: string }> {
  const view = await openSession(linkId, session, 'document_opened', ipHash)
  const { request, customer, mail } = await readContext(view)
  const pdf = await readStoredPoaPdf({ companyId: view.company, customerId: String(customer.id), powerOfAttorneyId: view.poa })
  const expected = record(record(mail.recipient_resolution).secure_link).document_sha256
  if (!pdf || createHash('sha256').update(pdf).digest('hex') !== expected) throw new SecureCaseRefused('closed')
  return { pdf, filename: `fullmakt-${(text(request.case_reference) ?? 'arende').replace(/[^A-Za-z0-9_-]/g, '')}.pdf` }
}

/** En handläggare skickar en ny länk. Den gamla slutar gälla när det nya mejlet lämnas till e-posttjänsten. */
export async function sendNewGridOwnerLink(input: { companyId: string; requestId: string }): Promise<'queued' | 'not_sent'> {
  const { data, error } = await tenantSelect(input.companyId, 'grid_owner_information_requests', '*').eq('id', input.requestId).maybeSingle()
  if (error) throw error
  const request = data as Row | null
  if (!request || !request.poa_id || request.request_type === 'metering_values_request' ||
      !['waiting_manual_response', 'manual_response_received', 'manual_email_sent'].includes(String(request.status))) return 'not_sent'
  const supplier = isManualSupplierInformationRequest(request), metadata = record(request.metadata)
  const channelType = (supplier ? 'supplier_switch_manual' : text(metadata.channel_type) ?? 'facility_information_request') as ManualMailboxChannelType
  const [party, mailbox, site, company] = await Promise.all([
    readRecipient(input.companyId, request, channelType),
    resolveManualOperationsMailbox({ companyId: input.companyId, channelType }),
    tenantSelect(input.companyId, 'customer_sites', 'id,facility_id').eq('id', request.customer_site_id).maybeSingle(),
    // unscoped: bolagets egen rad har inget company_id.
    tenantDb(input.companyId).unscoped().from('companies').select('name,legal_name,org_number').eq('id', input.companyId).maybeSingle(),
  ])
  if (site.error) throw site.error
  if (company.error) throw company.error
  const recipient = party && resolveManualRecipient(party.contact)
  if (!party || !recipient?.selected_to_email || !mailbox || !manualPoaAllowsRequest(party.poa, request) || !text(company.data?.org_number) ||
      (recipient.environment === 'production' && !recipient.externally_sendable)) return 'not_sent'
  const rendered = renderManualEmailTemplate('new_link', { secure_link: secureLinkMark(), case_reference: text(request.case_reference),
    facility_reference: text((site.data as Row | null)?.facility_id), ops_sender_name: text(process.env.MANUAL_GRID_OWNER_SENDER_NAME) ?? 'Gridex Operations',
    tenant_company_name: text(company.data?.legal_name) ?? text(company.data?.name), tenant_organization_number: text(company.data?.org_number) })
  // Nyckeln bygger på det senaste länkmejlet som är avslutat. Två klick ger då samma nyckel, och databasen tar bara emot det första mejlet.
  const mails = await tenantSelect(input.companyId, 'manual_email_outbox', 'id,status,recipient_resolution').eq('request_id', input.requestId).order('created_at', { ascending: false })
  if (mails.error) throw mails.error
  const last = ((mails.data ?? []) as unknown as Row[]).find(mail => record(mail.recipient_resolution).secure_link && !['queued', 'sending', 'blocked_tenant_state'].includes(String(mail.status)))
  try {
    await queueMail(input.companyId, randomUUID(), { request_id: input.requestId, to_email: recipient.selected_to_email, from_email: mailbox.fromEmail,
    reply_to: mailbox.replyToEmail ?? mailbox.fromEmail, subject: rendered.subject, body_html: rendered.bodyHtml, body_text: rendered.bodyText,
    recipient_resolution: { ...recipient, ...(supplier ? { resolution_mode: 'real_current_supplier_contact', contact_source_table: 'platform_actor_contacts', actual_supplier_contact_email: party.contact.email,
      supplier_id: metadata.supplier_id, supplier_actor_id: metadata.supplier_actor_id, supplier_contact_id: metadata.supplier_contact_id } : { recipient_contact_channel_id: party.contact.contactChannelId }),
      contact_channel_type: channelType, follow_up_kind: NEW_LINK_KIND,
      content_version: GRID_OWNER_MAIL_VERSION, secure_link: await buildPoaEvidence(input.companyId, party.poa), template_key: rendered.templateKey, template_version: rendered.templateVersion } }, `new:${input.requestId}:${last?.id ?? 'first'}`)
  } catch (failure) {
    if ((failure as { code?: string }).code !== '23505') throw failure
  }
  return 'queued'
}
