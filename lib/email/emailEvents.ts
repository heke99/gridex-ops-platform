import { supabaseService } from '@/lib/supabase/service'
import { sendCompanyEmail } from './sendCompanyEmail'
import type { EmailAttachment } from './providers/types'
import { CREDIT_NOTE_DEFAULT_EMAIL_EVENT_RULES, CREDIT_NOTE_EMAIL_EVENT_LABELS } from './creditNoteEmails'
import { CONTRACT_RENEWAL_DEFAULT_EMAIL_EVENT_RULES, CONTRACT_RENEWAL_EMAIL_EVENT_LABELS } from './contractRenewalEmails'

export type EmailEventDispatchResult =
  | Awaited<ReturnType<typeof sendCompanyEmail>>
  | { ok: false; skipped: true; eventKey: string; reason: string }

export type EmailEventRule = {
  id: string
  company_id: string
  event_key: string
  template_key: string
  enabled: boolean
  delay_minutes: number
  send_to_customer: boolean
  send_to_admin: boolean
  created_at: string
  updated_at: string
  is_active?: boolean | null
}

export const CANONICAL_EMAIL_EVENT_LABELS: Record<string, string> = {
  'contract.application_received': 'Ansökan mottagen',
  'contract.summary_sent': 'Avtalssammanfattning',
  'contract.package_sent': 'Fullständigt avtal och villkor',
  'contract.copy_sent': 'Kopia av signerat avtal',
  'contract.confirmation_sent': 'Avtalsbekräftelse',
  'contract.cooling_off_sent': 'Ångerrätt',
  'contract.power_of_attorney_required': 'Begäran om fullmakt',
  'contract.facility_id_required': 'Begäran om anläggnings-ID',
  'contract.customer_information_required': 'Begäran om kunduppgifter',
  'contract.completion_reminder': 'Påminnelse om komplettering',
  'contract.rejected': 'Avtal avslaget',
  'contract.manual_review': 'Manuell granskning',
  'switch.started': 'Leverantörsbyte startat',
  'switch.confirmed': 'Leverantörsbyte bekräftat',
  'switch.action_required': 'Komplettering behövs',
  'switch.cancellation_failed': 'Annullering inte genomförd',
  'switch.current_supplier_information': 'Information om nuvarande avtal',
  'customer.welcome_active': 'Välkommen som kund',
  'portal.access_closure_notice': 'Avisering om stängd kundportal',
  'supply.assigned_information': 'Information om anvisat elavtal',
  'supply.assigned_quarterly_information': 'Kvartalsinformation vid anvisat elavtal',
  'contract.end_information': 'Information inför avtalets slut',
  'withdrawal.portal_late_notice': 'Ångerfristen har gått ut',
  // QB23: information inför bindningstidens slut, påminnelse och bekräftelse.
  ...CONTRACT_RENEWAL_EMAIL_EVENT_LABELS,
  ...CREDIT_NOTE_EMAIL_EVENT_LABELS,
}

export type EmailEventRuleRepairReport = {
  checked: number
  created: number
  repaired: number
  preserved: number
  legacyDisabled: number
}

export const DEFAULT_EMAIL_EVENT_RULES = [
  { event_key: 'contract.application_received', template_key: 'contract.application_received' },
  // AVT-021: sammanfattning, fullständigt paket och bekräftelse är tre egna utskick.
  { event_key: 'contract.summary_sent', template_key: 'contract.summary_sent' },
  { event_key: 'contract.package_sent', template_key: 'contract.package_sent' },
  // QB23: en kopia av det arkiverade signerade avtalet, skickad av personal eller efter en uppladdad signerad PDF.
  { event_key: 'contract.copy_sent', template_key: 'contract.copy_sent' },
  { event_key: 'contract.confirmation_sent', template_key: 'contract.confirmation_sent' },
  { event_key: 'contract.cooling_off_sent', template_key: 'contract.cooling_off_sent' },
  { event_key: 'contract.power_of_attorney_required', template_key: 'contract.power_of_attorney_required' },
  { event_key: 'contract.facility_id_required', template_key: 'contract.facility_id_required' },
  { event_key: 'contract.customer_information_required', template_key: 'contract.customer_information_required' },
  { event_key: 'contract.completion_reminder', template_key: 'contract.completion_reminder' },
  { event_key: 'contract.rejected', template_key: 'contract.rejected' },
  { event_key: 'contract.manual_review', template_key: 'contract.manual_review' },
  { event_key: 'switch.started', template_key: 'switch.started' },
  { event_key: 'switch.confirmed', template_key: 'switch.confirmed' },
  { event_key: 'switch.action_required', template_key: 'switch.action_required' },
  { event_key: 'switch.cancellation_failed', template_key: 'switch.cancellation_failed' },
  { event_key: 'switch.current_supplier_information', template_key: 'switch.current_supplier_information' },
  { event_key: 'customer.welcome_active', template_key: 'customer.welcome_active' },
  { event_key: 'portal.access_closure_notice', template_key: 'portal.access_closure_notice' },
  { event_key: 'supply.assigned_information', template_key: 'supply.assigned_information' },
  { event_key: 'supply.assigned_quarterly_information', template_key: 'supply.assigned_quarterly_information' },
  // G2-AVTALSSLUT-INFO (SFS 2026:1281 12 kap. 11 §): 90-60 dagar före ett tidsbestämt avtals slut.
  { event_key: 'contract.end_information', template_key: 'contract.end_information' },
  // Ägarbeslut 2026-12-19: sen ånger i portalen nekas och kunden hänvisas till kundtjänst.
  { event_key: 'withdrawal.portal_late_notice', template_key: 'withdrawal.portal_late_notice' },
  // QB23 (SFS 2026:1281 12 kap. 11 och 15 §§): förnyelsebara avtal före och efter bindningstidens slut.
  ...CONTRACT_RENEWAL_DEFAULT_EMAIL_EVENT_RULES,
  ...CREDIT_NOTE_DEFAULT_EMAIL_EVENT_RULES,
]

const DEFAULT_TEMPLATE_BY_EVENT = new Map(DEFAULT_EMAIL_EVENT_RULES.map((rule) => [rule.event_key, rule.template_key]))

const LEGACY_TEMPLATE_KEYS = new Set([
  'contract_confirmation',
  'cancellation_right',
  'cancellation_right_started',
])

const EVENT_ALIASES: Record<string, string> = {
  contract_signed: 'contract.confirmation_sent',
  'contract.signed': 'contract.confirmation_sent',
  customer_created: 'customer.welcome_active',
  'customer.created': 'customer.welcome_active',
  delivery_start_confirmed: 'customer.welcome_active',
  supplier_switch_started: 'switch.started',
  supplier_switch_confirmed: 'switch.confirmed',
  supplier_switch_failed: 'switch.action_required',
  missing_customer_information: 'contract.customer_information_required',
  missing_facility_id: 'contract.facility_id_required',
  missing_power_of_attorney: 'contract.power_of_attorney_required',
  contract_rejected: 'contract.rejected',
  contract_manual_review: 'contract.manual_review',
  cancellation_right_started: 'contract.cooling_off_sent',
  'contract.cancellation_right_started': 'contract.cooling_off_sent',
}

export function normalizeEmailEventKey(eventKey: string) {
  return EVENT_ALIASES[eventKey] ?? eventKey
}

export function isEmailEventRuleActive(
  rule: Pick<EmailEventRule, 'enabled' | 'is_active'>,
): boolean {
  return rule.enabled === true && rule.is_active !== false
}

function isAllowedRuleForEvent(rule: Pick<EmailEventRule, 'template_key'>, normalizedEventKey: string) {
  const expectedTemplateKey = DEFAULT_TEMPLATE_BY_EVENT.get(normalizedEventKey)
  if (!expectedTemplateKey) return false
  return rule.template_key === expectedTemplateKey && !LEGACY_TEMPLATE_KEYS.has(rule.template_key)
}

export async function getEmailEventRules(companyId: string): Promise<EmailEventRule[]> {
  const { data, error } = await supabaseService
    .from('email_event_rules')
    .select('*')
    .eq('company_id', companyId)
    .order('event_key', { ascending: true })

  if (error) {
    if (['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return []
    throw error
  }

  return (data ?? []) as EmailEventRule[]
}

export async function updateEmailEventRule(
  companyId: string,
  eventKey: string,
  input: { enabled?: boolean; delayMinutes?: number; sendToCustomer?: boolean; sendToAdmin?: boolean }
) {
  const normalizedEventKey = normalizeEmailEventKey(eventKey)
  const fallback = DEFAULT_EMAIL_EVENT_RULES.find((rule) => rule.event_key === normalizedEventKey)
  if (!fallback) throw new Error('Okänd automatisk utskicksregel.')

  const enabled = input.enabled ?? true
  const { data, error } = await supabaseService
    .from('email_event_rules')
    .upsert({
      company_id: companyId,
      event_key: normalizedEventKey,
      template_key: fallback.template_key,
      enabled,
      is_active: enabled,
      delay_minutes: input.delayMinutes ?? 0,
      send_to_customer: input.sendToCustomer ?? true,
      send_to_admin: input.sendToAdmin ?? false,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'company_id,event_key,template_key' })
    .select('*')
    .single()

  if (error) throw error
  return data as EmailEventRule
}

export async function seedDefaultEmailEventRules(companyId: string): Promise<EmailEventRuleRepairReport> {
  const now = new Date().toISOString()
  const { data: existingRows, error: existingError } = await supabaseService
    .from('email_event_rules')
    .select('id,company_id,event_key,template_key,enabled,is_active,delay_minutes,send_to_customer,send_to_admin,created_at,updated_at')
    .eq('company_id', companyId)

  if (existingError && !['42P01', '42703', 'PGRST205'].includes(existingError.code ?? '')) throw existingError

  const existing = (existingRows ?? []) as EmailEventRule[]
  const exactByPair = new Map(existing.map((row) => [`${row.event_key}:${row.template_key}`, row]))
  const missingRows = DEFAULT_EMAIL_EVENT_RULES
    .filter((rule) => !exactByPair.has(`${rule.event_key}:${rule.template_key}`))
    .map((rule) => ({
      company_id: companyId,
      event_key: rule.event_key,
      template_key: rule.template_key,
      enabled: true,
      is_active: true,
      delay_minutes: 0,
      send_to_customer: true,
      send_to_admin: false,
      updated_at: now,
    }))

  if (missingRows.length > 0) {
    const { error } = await supabaseService
      .from('email_event_rules')
      .insert(missingRows)
    if (error && error.code !== '23505') throw error
  }

  // Legacy/competing mappings are disabled, but an existing canonical rule is
  // never re-enabled or overwritten. Tenant choices therefore survive future
  // provisioning and repair runs.
  const canonicalByEvent = new Map(DEFAULT_EMAIL_EVENT_RULES.map((rule) => [rule.event_key, rule.template_key]))
  const legacyIds = existing
    .filter((row) => LEGACY_TEMPLATE_KEYS.has(row.template_key) || (canonicalByEvent.has(row.event_key) && canonicalByEvent.get(row.event_key) !== row.template_key))
    .map((row) => row.id)

  if (legacyIds.length > 0) {
    const { error: legacyError } = await supabaseService
      .from('email_event_rules')
      .update({ enabled: false, is_active: false, updated_at: now })
      .eq('company_id', companyId)
      .in('id', legacyIds)
    if (legacyError && !['42P01', '42703', 'PGRST205'].includes(legacyError.code ?? '')) throw legacyError
  }

  return {
    checked: DEFAULT_EMAIL_EVENT_RULES.length,
    created: missingRows.length,
    repaired: 0,
    preserved: DEFAULT_EMAIL_EVENT_RULES.length - missingRows.length,
    legacyDisabled: legacyIds.length,
  }
}

export async function triggerEmailEvent(input: {
  companyId: string
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  eventKey: string
  to: string
  adminTo?: string | null
  variables?: Record<string, string | number | null | undefined>
  createdBy?: string | null
  idempotencyKey?: string | null
  metadata?: Record<string, unknown>
  attachments?: EmailAttachment[]
}) {
  const normalizedEventKey = normalizeEmailEventKey(input.eventKey)
  const fallbackTemplateKey = DEFAULT_TEMPLATE_BY_EVENT.get(normalizedEventKey)
  if (!fallbackTemplateKey) return []

  const rules = await getEmailEventRules(input.companyId)
  const matchingRules = rules.filter((rule) => rule.event_key === normalizedEventKey && isAllowedRuleForEvent(rule, normalizedEventKey))
  const dispatchRules: Array<Pick<EmailEventRule, 'event_key' | 'template_key' | 'enabled' | 'is_active' | 'delay_minutes' | 'send_to_customer' | 'send_to_admin'>> =
    matchingRules.length > 0
      ? matchingRules
      : [{
          event_key: normalizedEventKey,
          template_key: fallbackTemplateKey,
          enabled: true,
          is_active: true,
          delay_minutes: 0,
          send_to_customer: true,
          send_to_admin: false,
        }]

  const results: EmailEventDispatchResult[] = []
  for (const rule of dispatchRules) {
    if (!isEmailEventRuleActive(rule)) {
      results.push({
        ok: false,
        skipped: true,
        eventKey: normalizedEventKey,
        reason: 'event_rule_disabled',
      })
      continue
    }

    const recipients = [
      ...(rule.send_to_customer ? [{ role: 'customer', email: input.to }] : []),
      ...(rule.send_to_admin && input.adminTo ? [{ role: 'admin', email: input.adminTo }] : []),
    ].filter((recipient, index, all) => all.findIndex((candidate) => candidate.email.toLowerCase() === recipient.email.toLowerCase()) === index)

    if (recipients.length === 0) {
      results.push({
        ok: false,
        skipped: true,
        eventKey: normalizedEventKey,
        reason: rule.send_to_admin && !input.adminTo ? 'admin_recipient_missing' : 'no_enabled_recipient',
      })
      continue
    }

    for (const recipient of recipients) {
      results.push(await sendCompanyEmail({
        companyId: input.companyId,
        customerId: input.customerId ?? null,
        siteId: input.siteId ?? null,
        meteringPointId: input.meteringPointId ?? null,
        eventKey: normalizedEventKey,
        templateKey: rule.template_key,
        to: recipient.email,
        variables: input.variables ?? {},
        createdBy: input.createdBy ?? null,
        idempotencyKey: `${input.idempotencyKey ?? 'default'}:${recipient.role}`,
        // Owner decision 2026-12-20: the company's own admin copy is internal mail; the customer copy is customer mail.
        audience: recipient.role === 'admin' ? 'internal' : 'customer',
        delayMinutes: rule.delay_minutes,
        attachments: input.attachments ?? [],
        metadata: {
          ...(input.metadata ?? {}),
          requested_event_key: input.eventKey,
          normalized_event_key: normalizedEventKey,
          fallback_rule_used: matchingRules.length === 0,
          recipient_role: recipient.role,
          configured_delay_minutes: rule.delay_minutes,
          configured_send_to_customer: rule.send_to_customer,
          configured_send_to_admin: rule.send_to_admin,
        },
      }))
    }
  }

  return results
}
