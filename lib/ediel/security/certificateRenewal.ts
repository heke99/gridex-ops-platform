import 'server-only'
// R44.3 rad 141 (C07): förnyelseärendet för ett eget certifikat. reviewRenewal prövar varje
// steg mot certifikatets egna publika uppgifter och den sparade ärendetiden. Privat nyckel,
// P12 och lösenord läses aldrig här.
import { randomUUID, X509Certificate } from 'node:crypto'
import { renewalOrderWindow, reviewRenewal } from '@/lib/ediel/operations/transitions166'
import { parsePublicCertificate, publicCertificateDer, type ParsedPublicCertificate } from '@/lib/ediel/security/certificateCdp'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type RenewalStatus = 'open' | 'ordered' | 'installed' | 'closed'
export type RenewalReview = 'order' | 'install_promptly' | 'new_address_required' | 'escalate' | 'held'
export type CertificateRenewalCase = {
  id: string; company_id: string | null; certificate_id: string; environment: 'test' | 'production'; fingerprint_sha256: string
  issued_at: string; expires_at: string; handler_user_id: string | null; handler_email: string; edition: string; address: string; next_address: string
  status: RenewalStatus; opened_at: string; ordered_at: string | null; order_reference: string | null
  installed_at: string | null; installed_certificate_id: string | null; installed_fingerprint_sha256: string | null
  follow_up_on: string | null; followed_up_at: string | null; follow_up_reference: string | null
}
export type ReviewedRenewalCase = CertificateRenewalCase & { review: RenewalReview; lastOrderDay: string }

const COLUMNS = 'id,company_id,certificate_id,environment,fingerprint_sha256,issued_at,expires_at,handler_user_id,handler_email,edition,address,next_address,status,opened_at,ordered_at,order_reference,installed_at,installed_certificate_id,installed_fingerprint_sha256,follow_up_on,followed_up_at,follow_up_reference'
// Bara publika kolumner. Lägg aldrig till p12_*, private_key_*, secret_* eller password_*.
const CERTIFICATE_COLUMNS = 'id,company_id,environment,usage,public_certificate_pem'

type Reply = { data: unknown; error: unknown }
type Query = PromiseLike<Reply> & {
  eq: (column: string, value: string) => Query; is: (column: string, value: null) => Query
  order: (column: string, options: { ascending: boolean }) => Query; limit: (count: number) => Query; maybeSingle: () => PromiseLike<Reply>
}
/** Bolagets rader, eller uttryckligt de plattformsgemensamma (company_id NULL). Aldrig ett annat bolags. */
function scoped(companyId: string, table: 'ediel_certificates' | 'ediel_certificate_renewal_cases', columns: string, source: 'company' | 'platform'): Query {
  const db = tenantDb(companyId)
  if (source === 'company') return db.from(table).select(columns) as Query
  // service-role-undantag COMPANY_ID_NULL_UTTRYCKLIGT: Plattformens gemensamma certifikat och förnyelser saknar bolag.
  return (db.unscoped().from(table as 'ediel_certificates').select(columns) as unknown as Query).is('company_id', null)
}

export class CertificateRenewalError extends Error {
  constructor(readonly code: string) { super(code) }
}
const REFUSALS = [
  'certificate_renewal_forbidden', 'certificate_renewal_certificate_unknown', 'certificate_renewal_already_open', 'certificate_renewal_handler_unknown',
  'certificate_renewal_case_unknown', 'certificate_renewal_step_not_available', 'certificate_renewal_invalid',
] as const

function review(row: Pick<CertificateRenewalCase, 'id' | 'company_id' | 'environment' | 'fingerprint_sha256' | 'issued_at' | 'expires_at' | 'edition' | 'address' | 'next_address' | 'opened_at' | 'ordered_at' | 'order_reference'> & { handler: string }, reviewedAt: string): RenewalReview {
  const scope = { companyId: row.company_id ?? 'platform', environment: row.environment, caseId: row.id,
    legalPartyId: row.company_id ?? 'platform', objectId: row.fingerprint_sha256 } as const
  return reviewRenewal(scope, {
    reviewedAt, certificate: row.fingerprint_sha256, handler: row.handler, edition: row.edition, address: row.address, nextAddress: row.next_address,
    issued: { ...scope, at: row.issued_at, reference: row.fingerprint_sha256 }, expiresAt: row.expires_at,
    opened: { ...scope, at: row.opened_at, reference: row.id },
    ordered: row.ordered_at && row.order_reference ? { ...scope, at: row.ordered_at, reference: row.order_reference } : null,
  }).status as RenewalReview
}

/** Adresserna som certifikatet självt anger, ur alternativnamn och ämne. */
export function certificateAddresses(pem: string): string[] {
  const certificate = new X509Certificate(publicCertificateDer(pem))
  const names = [...(certificate.subjectAltName ?? '').matchAll(/email:([^,\s"]+)/gi), ...certificate.subject.matchAll(/emailAddress=([^\n]+)/gi)]
  return [...new Set(names.map(match => match[1].trim().toLowerCase()))]
}

type StoredCertificate = { id: string; companyId: string | null; environment: string; parsed: ParsedPublicCertificate; addresses: string[] }
async function readCertificate(companyId: string, certificateId: string, now: Date): Promise<StoredCertificate> {
  const own = await scoped(companyId, 'ediel_certificates', CERTIFICATE_COLUMNS, 'company').eq('id', certificateId).maybeSingle()
  if (own.error) throw own.error
  const found = own.data ? own : await scoped(companyId, 'ediel_certificates', CERTIFICATE_COLUMNS, 'platform').eq('id', certificateId).maybeSingle()
  if (found.error) throw found.error
  const row = found.data as { id: string; company_id: string | null; environment: string; usage: string | null; public_certificate_pem: string | null } | null
  if (!row || (row.usage !== 'inbound_private' && row.usage !== 'sender_signing')) throw new CertificateRenewalError('certificate_renewal_certificate_unknown')
  if (!row.public_certificate_pem) throw new CertificateRenewalError('certificate_renewal_certificate_unreadable')
  try {
    return { id: row.id, companyId: row.company_id, environment: row.environment, parsed: parsePublicCertificate(row.public_certificate_pem, now), addresses: certificateAddresses(row.public_certificate_pem) }
  } catch { throw new CertificateRenewalError('certificate_renewal_certificate_unreadable') }
}

type Rpc = (name: 'gridex_open_ediel_certificate_renewal_v1' | 'gridex_advance_ediel_certificate_renewal_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function save(name: Parameters<Rpc>[0], args: Record<string, unknown>): Promise<CertificateRenewalCase> {
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, name, args)
  if (error) throw new CertificateRenewalError(REFUSALS.find(code => error.message === code) ?? 'certificate_renewal_not_saved')
  const row = data as CertificateRenewalCase | null
  if (!row?.id) throw new CertificateRenewalError('certificate_renewal_not_saved')
  return row
}
const stop = (code: string): never => { throw new CertificateRenewalError(code) }

export async function openCertificateRenewal(input: {
  companyId: string; certificateId: string; handlerEmail: string; edition: string; address: string; nextAddress: string; actorUserId: string; now?: Date
}): Promise<CertificateRenewalCase> {
  const now = input.now ?? new Date()
  const certificate = await readCertificate(input.companyId, input.certificateId, now)
  const address = input.address.trim().toLowerCase(), nextAddress = input.nextAddress.trim().toLowerCase(), edition = input.edition.trim()
  if (certificate.addresses.length > 0 && !certificate.addresses.includes(address)) stop('certificate_renewal_address_mismatch')
  const row = { id: randomUUID(), company_id: certificate.companyId, environment: certificate.environment as 'test' | 'production',
    fingerprint_sha256: certificate.parsed.fingerprintSha256, issued_at: certificate.parsed.notBefore, expires_at: certificate.parsed.notAfter,
    edition, address, next_address: nextAddress,
    // Stegen registreras med minutupplösning. Då kan en beställning i samma minut inte hamna före öppnandet.
    opened_at: new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString(), ordered_at: null, order_reference: null }
  const status = review({ ...row, handler: input.handlerEmail.trim() }, row.opened_at)
  if (status === 'held') stop('certificate_renewal_held')
  return save('gridex_open_ediel_certificate_renewal_v1', {
    p_company_id: input.companyId, p_case_id: row.id, p_certificate_id: certificate.id, p_fingerprint: row.fingerprint_sha256,
    p_issued_at: row.issued_at, p_expires_at: row.expires_at, p_handler_email: input.handlerEmail, p_edition: edition,
    p_address: address, p_next_address: nextAddress, p_opened_at: row.opened_at, p_review_status: status, p_actor_user_id: input.actorUserId,
  })
}

export type RenewalStep =
  | { step: 'order'; at: string; reference: string }
  | { step: 'install'; at: string; certificateId: string; followUpOn: string }
  | { step: 'follow_up'; at: string; reference: string }
  | { step: 'handler'; handlerEmail: string }

export async function advanceCertificateRenewal(input: { companyId: string; caseId: string; actorUserId: string; now?: Date } & RenewalStep): Promise<CertificateRenewalCase> {
  const now = input.now ?? new Date()
  const current = (await readCases(input.companyId)).find(row => row.id === input.caseId)
  if (!current) return stop('certificate_renewal_case_unknown')
  const args = { p_company_id: input.companyId, p_case_id: input.caseId, p_step: input.step, p_actor_user_id: input.actorUserId }
  if (input.step === 'handler') return save('gridex_advance_ediel_certificate_renewal_v1', { ...args, p_facts: { handlerEmail: input.handlerEmail }, p_review_status: null })

  const ordered = input.step === 'order' ? { ordered_at: input.at, order_reference: input.reference.trim() } : {}
  const status = review({ ...current, ...ordered, handler: current.handler_user_id ?? '' }, now.toISOString())
  if (status === 'held') stop('certificate_renewal_held')
  if (input.step !== 'install') return save('gridex_advance_ediel_certificate_renewal_v1', { ...args, p_facts: { at: input.at, reference: input.reference }, p_review_status: status })

  const replacement = await readCertificate(input.companyId, input.certificateId, now)
  // Det nya certifikatet ska vara ett annat, gälla nu, gälla längre och vara utställt på ärendets nya adress.
  if (replacement.parsed.fingerprintSha256 === current.fingerprint_sha256 || replacement.companyId !== current.company_id || replacement.environment !== current.environment
    || !['valid', 'expires_soon'].includes(replacement.parsed.validity) || Date.parse(replacement.parsed.notAfter) <= Date.parse(current.expires_at)) stop('certificate_renewal_replacement_invalid')
  if (!replacement.addresses.includes(current.next_address)) stop('certificate_renewal_address_mismatch')
  return save('gridex_advance_ediel_certificate_renewal_v1', { ...args, p_review_status: status, p_facts: {
    at: input.at, certificateId: replacement.id, fingerprint: replacement.parsed.fingerprintSha256, followUpOn: input.followUpOn } })
}

async function readCases(companyId: string): Promise<CertificateRenewalCase[]> {
  const results = await Promise.all((['company', 'platform'] as const).map(source =>
    scoped(companyId, 'ediel_certificate_renewal_cases', COLUMNS, source).order('expires_at', { ascending: true }).limit(500)))
  return results.flatMap(result => {
    if (result.error) throw result.error
    return (result.data ?? []) as CertificateRenewalCase[]
  })
}

/** Bolagets och de plattformsgemensamma ärendena, prövade på nytt mot dagens datum. */
export async function readCertificateRenewals(input: { companyId: string; now?: Date }): Promise<ReviewedRenewalCase[]> {
  const reviewedAt = (input.now ?? new Date()).toISOString()
  const cases = await readCases(input.companyId)
  return cases.map(row => ({
    ...row, review: review({ ...row, handler: row.handler_user_id ?? '' }, reviewedAt),
    lastOrderDay: renewalOrderWindow(row.expires_at, reviewedAt).lastOrderDay,
  }))
}

const REVIEW_TEXT: Readonly<Record<RenewalReview, string>> = {
  order: 'Beställ det nya certifikatet senast sista beställningsdagen.',
  install_promptly: 'Certifikatet är beställt. Installera det så snart det levereras.',
  new_address_required: 'Adressen ändras. Det nya certifikatet ska beställas på den nya adressen.',
  escalate: 'Sista beställningsdagen är nådd eller passerad. Eskalera förnyelsen.',
  held: 'Ärendet saknar en uppgift, till exempel ansvarig. Komplettera ärendet.',
}
export function renewalReviewText(row: ReviewedRenewalCase): string {
  if (row.status === 'closed') return 'Förnyelsen är efterkontrollerad och avslutad.'
  if (row.status === 'installed') return `Det nya certifikatet är installerat. Efterkontroll ${row.follow_up_on}.`
  return REVIEW_TEXT[row.review]
}
const FEEDBACK: Readonly<Record<string, string>> = {
  saved: 'Ärendet är sparat.',
  certificate_renewal_held: 'Ärendet sparades inte. Kontrollera ansvarig, utgåva, adresser och tider.',
  certificate_renewal_forbidden: 'Bara plattformens superadministratör kan hantera förnyelser.',
  certificate_renewal_certificate_unknown: 'Certifikatet finns inte bland bolagets egna certifikat.',
  certificate_renewal_certificate_unreadable: 'Certifikatets publika del saknas eller kan inte läsas.',
  certificate_renewal_already_open: 'Certifikatet har redan ett förnyelseärende.',
  certificate_renewal_handler_unknown: 'Den ansvariga måste vara en aktiv användare i bolaget eller plattformsadministratör.',
  certificate_renewal_case_unknown: 'Ärendet finns inte för det valda bolaget.',
  certificate_renewal_step_not_available: 'Steget kan inte registreras nu. Ordningen är beställning, installation och efterkontroll.',
  certificate_renewal_invalid: 'Uppgiften sparades inte. Kontrollera datum, tider och referens.',
  certificate_renewal_address_mismatch: 'Certifikatet är inte utställt på ärendets adress.',
  certificate_renewal_replacement_invalid: 'Det nya certifikatet måste vara ett annat, gälla nu och gälla längre än det gamla.',
}
export function renewalFeedback(code: string | null | undefined): string | null {
  if (!code) return null
  return Object.hasOwn(FEEDBACK, code) ? FEEDBACK[code] : 'Ärendet kunde inte bekräftas. Läs ärendet innan du försöker igen.'
}
