import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type CompanyEmailVerificationStatus = 'not_started' | 'pending_dns' | 'verified' | 'failed' | 'disabled'

export type CompanyEmailSettings = {
  id: string
  company_id: string
  sender_name: string | null
  sender_email: string | null
  reply_to_email: string | null
  support_email: string | null
  domain: string | null
  provider: string
  provider_domain_id: string | null
  verification_status: CompanyEmailVerificationStatus
  verified_at: string | null
  is_active: boolean
  sender_mode?: 'verified_domain' | 'fallback_platform_sender' | 'disabled' | null
  fallback_allowed?: boolean | null
  block_legal_mail_when_unverified?: boolean | null
  dkim_status?: string | null
  spf_status?: string | null
  dmarc_status?: string | null
  last_verification_checked_at?: string | null
  readiness_status?: string | null
  readiness_notes?: unknown
  created_at: string
  updated_at: string
}

export type EffectiveSender = {
  from: string
  replyTo: string | undefined
  mode: 'verified_domain' | 'fallback'
  senderEmail: string
  fromName?: string
  domainVerifiedAt?: string | null
  sendReady?: boolean
  blocker?: string | null
}

type CompanyEmailSettingsInput = {
  senderName?: string | null
  senderEmail?: string | null
  replyToEmail?: string | null
  supportEmail?: string | null
  domain?: string | null
  providerDomainId?: string | null
  verificationStatus?: CompanyEmailVerificationStatus
  verifiedAt?: string | null
  isActive?: boolean
  senderMode?: 'verified_domain' | 'fallback_platform_sender' | 'disabled' | null
  fallbackAllowed?: boolean | null
  blockLegalMailWhenUnverified?: boolean | null
  dkimStatus?: string | null
  spfStatus?: string | null
  dmarcStatus?: string | null
  lastVerificationCheckedAt?: string | null
  readinessStatus?: string | null
  readinessNotes?: unknown
}

type CompanyRow = {
  id: string
  name: string
  support_email?: string | null
  primary_contact_email?: string | null
  billing_contact_email?: string | null
}

function envText(...names: string[]) {
  for (const name of names) {
    const value = String(process.env[name] ?? '').trim()
    if (value) return value
  }
  return ''
}

export const DEFAULT_FROM_EMAIL = envText('PLATFORM_FALLBACK_FROM_EMAIL', 'DEFAULT_FROM_EMAIL', 'RESEND_FROM_EMAIL').toLowerCase()
export const DEFAULT_FROM_NAME = envText('PLATFORM_FALLBACK_FROM_NAME', 'DEFAULT_FROM_NAME') || 'Plattformen'

function clean(value: string | null | undefined) {
  const trimmed = String(value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function cleanEmail(value: string | null | undefined) {
  return clean(value)?.toLowerCase() ?? null
}

function formatAddress(name: string, email: string) {
  return `${name.replace(/[<>"]/g, '').trim()} <${email}>`
}

function missingFallbackSenderMessage() {
  return 'Fallback-avsändare saknas. Sätt PLATFORM_FALLBACK_FROM_EMAIL eller verifiera bolagets egen domän innan utskick.'
}

async function getCompany(companyId: string): Promise<CompanyRow> {
  const { data, error } = await supabaseService
    .from('companies')
    .select('id, name, support_email, primary_contact_email, billing_contact_email')
    .eq('id', companyId)
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('Bolaget hittades inte.')
  return data as CompanyRow
}

export async function getCompanyEmailSettings(companyId: string): Promise<CompanyEmailSettings | null> {
  const { data, error } = await supabaseService
    .from('company_email_settings')
    .select('*')
    .eq('company_id', companyId)
    .maybeSingle()

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }

  return data as CompanyEmailSettings | null
}

export async function upsertCompanyEmailSettings(companyId: string, input: CompanyEmailSettingsInput) {
  const payload: Record<string, unknown> = {
    company_id: companyId,
    provider: 'resend',
    updated_at: new Date().toISOString(),
  }

  if ('senderName' in input) payload.sender_name = clean(input.senderName)
  if ('senderEmail' in input) payload.sender_email = cleanEmail(input.senderEmail)
  if ('replyToEmail' in input) payload.reply_to_email = cleanEmail(input.replyToEmail)
  if ('supportEmail' in input) payload.support_email = cleanEmail(input.supportEmail)
  if ('domain' in input) payload.domain = clean(input.domain)?.toLowerCase() ?? null
  if ('providerDomainId' in input) payload.provider_domain_id = clean(input.providerDomainId)
  if ('verificationStatus' in input && input.verificationStatus) payload.verification_status = input.verificationStatus
  if ('verifiedAt' in input) payload.verified_at = input.verifiedAt ?? null
  if ('isActive' in input && typeof input.isActive === 'boolean') payload.is_active = input.isActive
  if ('senderMode' in input) payload.sender_mode = input.senderMode ?? 'fallback_platform_sender'
  if ('fallbackAllowed' in input && typeof input.fallbackAllowed === 'boolean') payload.fallback_allowed = input.fallbackAllowed
  if ('blockLegalMailWhenUnverified' in input && typeof input.blockLegalMailWhenUnverified === 'boolean') payload.block_legal_mail_when_unverified = input.blockLegalMailWhenUnverified
  if ('dkimStatus' in input) payload.dkim_status = input.dkimStatus ?? null
  if ('spfStatus' in input) payload.spf_status = input.spfStatus ?? null
  if ('dmarcStatus' in input) payload.dmarc_status = input.dmarcStatus ?? null
  if ('lastVerificationCheckedAt' in input) payload.last_verification_checked_at = input.lastVerificationCheckedAt ?? null
  if ('readinessStatus' in input) payload.readiness_status = input.readinessStatus ?? null
  if ('readinessNotes' in input) payload.readiness_notes = input.readinessNotes ?? []

  const { data, error } = await supabaseService
    .from('company_email_settings')
    .upsert(payload, { onConflict: 'company_id' })
    .select('*')
    .single()

  if (error) throw error
  return data as CompanyEmailSettings
}

export async function disableCompanyEmailSettings(companyId: string) {
  return upsertCompanyEmailSettings(companyId, {
    isActive: false,
    verificationStatus: 'disabled',
  })
}

export async function seedDefaultCompanyEmailSettings(companyId: string) {
  const [company, existing] = await Promise.all([
    getCompany(companyId),
    getCompanyEmailSettings(companyId),
  ])

  if (existing) return existing

  return upsertCompanyEmailSettings(companyId, {
    senderName: company.name,
    supportEmail: company.support_email ?? company.primary_contact_email ?? company.billing_contact_email ?? null,
    replyToEmail: company.support_email ?? company.primary_contact_email ?? null,
    isActive: true,
    senderMode: 'fallback_platform_sender',
    fallbackAllowed: Boolean(DEFAULT_FROM_EMAIL),
    blockLegalMailWhenUnverified: true,
    readinessStatus: 'not_ready',
    readinessNotes: ['Bolagets domän är inte verifierad. Kundmail skickas från plattformens avsändare med bolagets svarsadress tills domänen verifieras.'],
  })
}

export type CompanyEmailSenderConfiguration = Pick<CompanyEmailSettings,
  'is_active' | 'sender_mode' | 'fallback_allowed' | 'verification_status' | 'sender_email' | 'sender_name' | 'domain'>

/**
 * Owner decision 2026-12-19 (QB7): legal and critical mail follows the same sender rule as other
 * customer mail. Without a verified company domain it goes from the platform sender with the
 * company's name and reply-to; it is never sent from an unverified or another company's address.
 * `legalOrCritical` is kept so callers still state the mail class; it no longer requires a
 * verified domain. Disabled senders, a company that turned the platform sender off and a missing
 * platform sender still stop every mail.
 */
type CompanyEmailSenderRequirement = { legalOrCritical?: boolean; requireSendReady?: boolean }

/** The domain part of an address, lower case; '' when it is not one address. */
export function emailAddressDomain(value: string | null | undefined) {
  const parts = String(value ?? '').trim().toLowerCase().split('@')
  return parts.length === 2 && parts[0] && parts[1] ? parts[1] : ''
}

/**
 * Owner decision B (2026-12-19): the company's own sender is used only when its domain is verified,
 * the settings are active and the sender address lies on exactly that verified domain. Anything
 * else falls back to the platform sender; an unverified address is never used.
 */
function hasVerifiedSenderIdentity<T extends CompanyEmailSenderConfiguration>(settings: T | null):
  settings is T & { sender_email: string; sender_name: string; domain: string } {
  return Boolean(settings?.verification_status === 'verified' && settings.is_active &&
    settings.sender_mode !== 'disabled' && settings.sender_email && settings.sender_name &&
    settings.domain && emailAddressDomain(settings.sender_email) === settings.domain.trim().toLowerCase())
}

function companyEmailSenderBlocker(settings: CompanyEmailSenderConfiguration | null, options: CompanyEmailSenderRequirement) {
  if (settings && (!settings.is_active || settings.sender_mode === 'disabled')) {
    return 'E-postavsändaren är avstängd för bolaget. Aktivera avsändaren på bolagskortet innan utskick.'
  }

  if (settings?.sender_mode === 'fallback_platform_sender' && settings.fallback_allowed === false) {
    return 'Fallback-avsändare är avstängd för bolaget. Verifiera domänen innan utskick.'
  }

  if (options.requireSendReady && !hasVerifiedSenderIdentity(settings) && !DEFAULT_FROM_EMAIL) {
    return missingFallbackSenderMessage()
  }

  return null
}

/** True when a legal or critical customer mail can be queued now (own verified sender or the platform sender). */
export function canQueueLegalCompanyEmail(settings: CompanyEmailSenderConfiguration | null) {
  return companyEmailSenderBlocker(settings, { legalOrCritical: true, requireSendReady: true }) === null
}

export async function getEffectiveSender(companyId: string, options: CompanyEmailSenderRequirement = {}): Promise<EffectiveSender> {
  const [company, settings] = await Promise.all([
    getCompany(companyId),
    getCompanyEmailSettings(companyId),
  ])

  const blocker = companyEmailSenderBlocker(settings, options)
  if (blocker) throw new Error(blocker)

  if (hasVerifiedSenderIdentity(settings)) {
    return {
      from: formatAddress(settings.sender_name, settings.sender_email),
      replyTo: settings.reply_to_email ?? settings.support_email ?? undefined,
      mode: 'verified_domain',
      senderEmail: settings.sender_email,
      fromName: settings.sender_name,
      domainVerifiedAt: settings.verified_at,
      sendReady: true,
      blocker: null,
    }
  }

  const fallbackEmail = DEFAULT_FROM_EMAIL || 'missing-platform-fallback@example.invalid'
  const fallbackName = `${company.name} via ${DEFAULT_FROM_NAME}`
  // E01/K15: the reply-to is always the tenant's own contact. A platform
  // contact address is never offered to the customer; without one, none is set.
  const replyTo =
    settings?.support_email ??
    settings?.reply_to_email ??
    company.support_email ??
    company.primary_contact_email ??
    null

  return {
    from: formatAddress(fallbackName, fallbackEmail),
    replyTo: replyTo ?? undefined,
    mode: 'fallback',
    senderEmail: fallbackEmail,
    fromName: fallbackName,
    domainVerifiedAt: null,
    sendReady: Boolean(DEFAULT_FROM_EMAIL),
    blocker: DEFAULT_FROM_EMAIL ? null : missingFallbackSenderMessage(),
  }
}

export class CompanySenderSettingsError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

type ScopedRows = PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
type ScopedFilter = ScopedRows & {
  eq(column: string, value: string): ScopedFilter
  neq(column: string, value: string): ScopedFilter
  in(column: string, values: string[]): ScopedFilter
  maybeSingle(): ScopedRows
}
type UntypedTable = { select(columns: string): ScopedFilter }

function legalRoot(row: { id: string; legal_company_id?: string | null }) {
  return row.legal_company_id ?? row.id
}

/**
 * Owner decision B: a domain is one company's (or one legal entity's) sender domain. While another
 * company outside this legal entity has it under verification or verified, this company cannot
 * start or complete a verification for it, so it can never adopt that company's verified provider
 * domain and send as its address. The database enforces the same rule
 * (20261219351000_company_email_sender_identity_guard.sql); this check gives the staff a message
 * before the provider is called.
 */
export async function assertCompanyEmailDomainAvailable(companyId: string, domain: string) {
  const db = tenantDb(companyId)
  const normalized = domain.trim().toLowerCase()
  const claims = await ((db.unscoped().from('company_email_settings') as unknown as UntypedTable)
    .select('company_id').eq('domain', normalized).neq('company_id', db.companyId).in('verification_status', ['pending_dns', 'verified']))
  if (claims.error) throw new CompanySenderSettingsError('sender_domain_check_failed', 'Domänen kunde inte kontrolleras. Försök igen.')
  const others = ((claims.data ?? []) as { company_id: string }[]).map((row) => row.company_id)
  if (others.length === 0) return
  const family = await ((db.unscoped().from('companies') as unknown as UntypedTable)
    .select('id,legal_company_id').in('id', [db.companyId, ...others]))
  if (family.error) throw new CompanySenderSettingsError('sender_domain_check_failed', 'Domänen kunde inte kontrolleras. Försök igen.')
  const rows = (family.data ?? []) as { id: string; legal_company_id: string | null }[]
  const mine = rows.find((row) => row.id === db.companyId)
  const conflict = !mine || others.some((other) => {
    const row = rows.find((candidate) => candidate.id === other)
    return !row || legalRoot(row) !== legalRoot(mine)
  })
  if (conflict) {
    throw new CompanySenderSettingsError('sender_domain_claimed',
      'Domänen används redan som avsändardomän av ett annat bolag. Kontakta Gridex om domänen ska flyttas.')
  }
}

function addressOf(from: string) {
  const trimmed = from.trim()
  const angle = /<([^<>\s]+)>\s*$/.exec(trimmed)
  return (angle ? angle[1] : trimmed).toLowerCase()
}

/**
 * Checked again when a queued e-mail is handed to the provider: the from address is either the
 * platform sender or this company's own sender on its still verified, active domain. A row that
 * names another company's address, or an address whose verification was withdrawn after the
 * e-mail was queued, is never sent.
 */
export async function assertOutboxSenderAllowed(companyId: string, from: string) {
  const address = addressOf(from)
  if (DEFAULT_FROM_EMAIL && address === DEFAULT_FROM_EMAIL) return
  const { data, error } = await ((tenantDb(companyId).from('company_email_settings').select('*') as unknown as ScopedFilter).maybeSingle())
  if (error) throw new CompanySenderSettingsError('sender_check_failed', 'Avsändaren kunde inte kontrolleras före utskick.')
  const settings = data as CompanyEmailSettings | null
  if (!hasVerifiedSenderIdentity(settings) || settings.company_id !== companyId || address !== settings.sender_email.trim().toLowerCase()) {
    throw new CompanySenderSettingsError('sender_not_verified_for_company',
      'Avsändaren är inte bolagets verifierade avsändare. Utskicket stoppades.')
  }
}

export type CompanySenderSettingsInput = {
  senderName: string
  senderEmail: string | null
  replyToEmail: string | null
  supportEmail: string | null
  domain: string | null
}

function validEmail(value: string) {
  return /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(value)
}

/** Parses the staff sender form (company settings page). */
export function parseCompanySenderForm(form: { get(name: string): unknown }): CompanySenderSettingsInput {
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const lower = (name: string) => text(name).toLowerCase() || null
  const senderName = text('sender_name').replace(/[<>"\r\n]/g, '').trim()
  const input = {
    senderName,
    senderEmail: lower('sender_email'),
    replyToEmail: lower('reply_to_email'),
    supportEmail: lower('support_email'),
    domain: lower('domain')?.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '') || null,
  }
  if (!input.senderName) throw new CompanySenderSettingsError('sender_name_missing', 'Avsändarnamn krävs.')
  if (input.senderName.length > 120) throw new CompanySenderSettingsError('sender_name_too_long', 'Avsändarnamnet får vara högst 120 tecken.')
  for (const [value, label] of [[input.senderEmail, 'Avsändaradressen'], [input.replyToEmail, 'Svarsadressen'], [input.supportEmail, 'Kundtjänstadressen']] as const) {
    if (value && !validEmail(value)) throw new CompanySenderSettingsError('sender_email_invalid', `${label} har ogiltigt format.`)
  }
  if (input.domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(input.domain)) {
    throw new CompanySenderSettingsError('sender_domain_invalid', 'Domänen har ogiltigt format.')
  }
  if (input.senderEmail && !input.domain) {
    throw new CompanySenderSettingsError('sender_domain_missing', 'Ange domänen som avsändaradressen ligger på, så att den kan verifieras.')
  }
  if (input.senderEmail && input.domain && emailAddressDomain(input.senderEmail) !== input.domain) {
    throw new CompanySenderSettingsError('sender_email_outside_domain', 'Avsändaradressen måste ligga på domänen som verifieras.')
  }
  return input
}

/**
 * Saves the company's own customer-service sender. The verification is kept only while the domain
 * is unchanged and the sender address still lies on it; otherwise it starts over and the platform
 * sender is used until the new domain is verified. Platform-only switches (fallback, legal-mail
 * block, active flag) are not changed here.
 */
export async function saveCompanySenderSettings(companyId: string, input: CompanySenderSettingsInput) {
  const scopedCompanyId = tenantDb(companyId).companyId
  const existing = await getCompanyEmailSettings(scopedCompanyId)
  if (existing && existing.company_id !== scopedCompanyId) {
    throw new CompanySenderSettingsError('sender_settings_scope', 'E-postinställningarna hör till ett annat bolag.')
  }
  if (input.domain && input.domain !== (existing?.domain ?? null)) {
    await assertCompanyEmailDomainAvailable(scopedCompanyId, input.domain)
  }
  const keepVerification = Boolean(existing && existing.domain && existing.domain === input.domain &&
    (!input.senderEmail || emailAddressDomain(input.senderEmail) === input.domain))
  const base = {
    senderName: input.senderName,
    senderEmail: input.senderEmail,
    replyToEmail: input.replyToEmail,
    supportEmail: input.supportEmail,
    domain: input.domain,
  }
  const saved = await upsertCompanyEmailSettings(scopedCompanyId, keepVerification ? base : {
    ...base,
    providerDomainId: null,
    verificationStatus: 'not_started',
    verifiedAt: null,
    senderMode: 'fallback_platform_sender',
    dkimStatus: null,
    spfStatus: null,
    dmarcStatus: null,
    readinessStatus: 'not_ready',
    readinessNotes: ['Domänen behöver verifieras innan bolagets avsändare används.'],
    lastVerificationCheckedAt: null,
    blockLegalMailWhenUnverified: true,
  })
  return { before: existing, after: saved, verificationReset: !keepVerification }
}
