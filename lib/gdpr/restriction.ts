// GDPR art. 18 restriction of processing (docs/gdpr/erasure-flow.md).
// Enforcement helpers for application entry points (send/claim/export) and
// the OPS command wrapper. The database decides through
// gridex_customer_processing_restricted_v1; a failed check throws, so a
// caller never processes on an unknown answer (fail closed).
// No 'server-only' import: the e-mail and automation workers also run outside Next.
import { supabaseService } from '@/lib/supabase/service'

export const RESTRICTION_OPERATIONS = [
  'communications', 'customer_export', 'partner_export', 'invoice_export', 'ediel_outbound', 'background_jobs',
] as const
export type RestrictionOperation = (typeof RESTRICTION_OPERATIONS)[number]

export const RESTRICTION_OPERATION_LABELS: Record<RestrictionOperation, { label: string; description: string }> = {
  communications: { label: 'Kommunikation', description: 'E-post till kunden och e-post till nätägare om kunden.' },
  customer_export: { label: 'Kundexporter', description: 'CSV- och rapportexporter med kundrader.' },
  partner_export: { label: 'Partnerexport', description: 'Export till partner- och faktureringssystem.' },
  invoice_export: { label: 'Fakturaexport', description: 'Fakturaposter och fakturafiler.' },
  ediel_outbound: { label: 'Ediel utgående', description: 'Utgående Ediel-meddelanden om kunden.' },
  background_jobs: { label: 'Bakgrundsjobb', description: 'Kundautomationens jobb.' },
}

export const RESTRICTION_REASON_LABELS: Record<string, string> = {
  accuracy_contested: 'Art. 18.1 a – kunden bestrider att uppgifterna är korrekta',
  unlawful_processing: 'Art. 18.1 b – behandlingen är olaglig och kunden vill begränsa i stället för radering',
  legal_claims_of_subject: 'Art. 18.1 c – kunden behöver uppgifterna för rättsliga anspråk',
  objection_pending: 'Art. 18.1 d – invändning (art. 21.1) prövas',
}

export const RESTRICTION_EXCEPTION_GROUNDS: Record<string, string> = {
  consent: 'Samtycke från den registrerade',
  legal_claims: 'Fastställa, göra gällande eller försvara rättsliga anspråk',
  protection_of_rights: 'Skydd av annan fysisk eller juridisk persons rättigheter',
  important_public_interest: 'Viktigt allmänintresse (unionen eller medlemsstat)',
}

export const RESTRICTION_STATUS_LABELS: Record<string, string> = {
  active: 'Gäller',
  lift_decided: 'Hävning beslutad – gäller tills den registrerade underrättats och hävningen registrerats',
  lifted: 'Hävd',
}

export const CUSTOMER_PROCESSING_RESTRICTED = 'customer_processing_restricted' as const

/** Own permission for art. 18 (owner decision 2026-12-02); customers.erasure.execute covers erasure only. */
export const CUSTOMER_RESTRICTION_PERMISSION = 'customers.restriction.execute' as const

export const RESTRICTION_LIFT_GROUNDS: Record<string, string> = {
  accuracy_verified: 'Uppgifternas riktighet är kontrollerad (art. 18.1 a)',
  processing_lawful: 'Behandlingen är laglig (art. 18.1 b)',
  legal_claims_concluded: 'Den registrerades rättsliga anspråk är avslutade (art. 18.1 c)',
  objection_rejected: 'Invändningen är prövad – berättigade skäl väger tyngre (art. 18.1 d)',
  subject_withdrew_request: 'Den registrerade har återkallat sin begäran',
  controller_instruction: 'Elbolagets instruktion att häva (personuppgiftsbiträde)',
}

type RestrictionRpcName =
  | 'gridex_customer_processing_restricted_v1'
  | 'gridex_customers_processing_restricted_v1'
  | 'gridex_apply_customer_processing_restriction_v1'
  | 'gridex_reassess_customer_processing_restriction_v1'
  | 'gridex_record_customer_restriction_exception_v1'
  | 'gridex_revoke_customer_restriction_exception_v1'
  | 'gridex_decide_customer_restriction_lift_v1'
  | 'gridex_record_customer_restriction_lift_notice_v1'
  | 'gridex_lift_customer_processing_restriction_v1'
  | 'gridex_outbound_item_processing_restricted_v1'

// Added by 20261203020040/020080; not yet in the generated Database types.
// Resolved per call so importing this module never touches the client.
const restrictionRpc = () => supabaseService as unknown as {
  rpc(name: RestrictionRpcName, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

export class RestrictionCheckError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RestrictionCheckError'
  }
}

export async function callRestrictionRpc<T>(name: RestrictionRpcName, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await restrictionRpc().rpc(name, args)
  if (error) throw new RestrictionCheckError(String(error.message ?? 'customer_restriction_check_failed'))
  return data as T
}

/** True when an art. 18 restriction stops the operation for the customer. Throws if the check fails. */
export async function isCustomerProcessingRestricted(input: {
  companyId: string
  customerId: string | null | undefined
  operation: RestrictionOperation
}): Promise<boolean> {
  if (!input.customerId) return false
  const data = await callRestrictionRpc<boolean>('gridex_customer_processing_restricted_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_operation: input.operation,
  })
  if (typeof data !== 'boolean') throw new RestrictionCheckError('customer_restriction_check_failed')
  return data
}

export type RestrictedOutboundChannel = 'ediel_outbox' | 'manual_email_outbox' | 'webhook_deliveries'

/**
 * Send-time check for one queued outbound row (20261203020080). The database
 * resolves the customer and operation of the row within the company; an
 * unknown row or a failed check throws (fail closed).
 */
export async function isOutboundItemProcessingRestricted(input: {
  companyId: string
  channel: RestrictedOutboundChannel
  itemId: string
}): Promise<boolean> {
  const data = await callRestrictionRpc<boolean>('gridex_outbound_item_processing_restricted_v1', {
    p_company_id: input.companyId, p_channel: input.channel, p_item_id: input.itemId,
  })
  if (typeof data !== 'boolean') throw new RestrictionCheckError('customer_restriction_check_failed')
  return data
}

/** Removes rows of restricted customers (row.customer_id) from an export. Throws if the check fails. */
export async function withoutRestrictedCustomers<T extends Record<string, unknown>>(
  companyId: string,
  rows: T[],
  operation: RestrictionOperation,
): Promise<{ rows: T[]; withheld: number }> {
  const ids = [...new Set(rows.map((row) => row.customer_id).filter((value): value is string => typeof value === 'string' && value.length > 0))]
  if (ids.length === 0) return { rows, withheld: 0 }
  const restricted = new Set<string>()
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const data = await callRestrictionRpc<string[] | null>('gridex_customers_processing_restricted_v1', {
      p_company_id: companyId, p_customer_ids: ids.slice(offset, offset + 1000), p_operation: operation,
    })
    if (data !== null && !Array.isArray(data)) throw new RestrictionCheckError('customer_restriction_check_failed')
    for (const id of data ?? []) restricted.add(id)
  }
  if (restricted.size === 0) return { rows, withheld: 0 }
  const kept = rows.filter((row) => !(typeof row.customer_id === 'string' && restricted.has(row.customer_id)))
  return { rows: kept, withheld: rows.length - kept.length }
}
