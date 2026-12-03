import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/**
 * Owner decision 2026-12-03 (Elhandel 2025 K point 4.1): documented deviations from the consumer 28th main rule.
 * Written only by gridex_document/revoke_invoice_due_day_deviation_v1 (20261203100600), which re-check
 * billing.settings.manage in the company, validate, and audit. The 20-day minimum is never affected.
 */
export type DueDayDeviationView = {
  id: string
  customerId: string
  customerName: string | null
  basis: string
  documentReference: string
  documentedBy: string
  documentedAt: string
  validFrom: string
  validTo: string
  revokedAt: string | null
  revokeReason: string | null
}

export type DueDayDeviationErrorCode =
  | 'invoice_due_day_deviation_permission_denied'
  | 'invoice_due_day_deviation_invalid'
  | 'invoice_due_day_deviation_customer_missing'
  | 'invoice_due_day_deviation_overlap'
  | 'invoice_due_day_deviation_missing'
  | 'invoice_due_day_deviation_failed'

export class DueDayDeviationError extends Error {
  constructor(readonly code: DueDayDeviationErrorCode) {
    super(code)
  }
}

const KNOWN: ReadonlySet<string> = new Set<DueDayDeviationErrorCode>([
  'invoice_due_day_deviation_permission_denied', 'invoice_due_day_deviation_invalid',
  'invoice_due_day_deviation_customer_missing', 'invoice_due_day_deviation_overlap', 'invoice_due_day_deviation_missing',
])

function toError(error: { message?: string } | null): DueDayDeviationError {
  const code = error?.message && KNOWN.has(error.message) ? error.message as DueDayDeviationErrorCode : 'invoice_due_day_deviation_failed'
  return new DueDayDeviationError(code)
}

type Row = Record<string, unknown>
const str = (value: unknown) => (typeof value === 'string' ? value : null)

export async function listDueDayDeviations(companyId: string): Promise<DueDayDeviationView[]> {
  const { data, error } = await (tenantDb(companyId).from('invoice_due_day_deviations')
    .select('id,customer_id,basis,document_reference,documented_by,documented_at,valid_from,valid_to,revoked_at,revoke_reason') as ScopedSelect)
    .order('valid_from', { ascending: false }).limit(200)
  if (error) throw error
  const rows = (data ?? []) as Row[]
  const customerIds = [...new Set(rows.map(row => str(row.customer_id)).filter((id): id is string => Boolean(id)))]
  const names = new Map<string, string>()
  if (customerIds.length) {
    const customers = await (tenantDb(companyId).from('customers').select('id,full_name,company_name') as ScopedSelect)
      .in('id', customerIds)
    if (customers.error) throw customers.error
    for (const customer of (customers.data ?? []) as Row[]) {
      const name = str(customer.company_name) ?? str(customer.full_name)
      if (str(customer.id) && name) names.set(String(customer.id), name)
    }
  }
  return rows.map(row => ({
    id: String(row.id),
    customerId: String(row.customer_id),
    customerName: names.get(String(row.customer_id)) ?? null,
    basis: String(row.basis),
    documentReference: String(row.document_reference),
    documentedBy: String(row.documented_by),
    documentedAt: String(row.documented_at),
    validFrom: String(row.valid_from),
    validTo: String(row.valid_to),
    revokedAt: str(row.revoked_at),
    revokeReason: str(row.revoke_reason),
  }))
}

export async function documentDueDayDeviation(input: {
  companyId: string
  actorUserId: string
  customerId: string
  basis: string
  documentReference: string
  documentedAt: string
  validFrom: string
  validTo: string
}) {
  const { data, error } = await supabaseService.rpc('gridex_document_invoice_due_day_deviation_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_customer_id: input.customerId,
    p_basis: input.basis,
    p_document_reference: input.documentReference,
    p_documented_at: input.documentedAt,
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo,
  })
  if (error) throw toError(error)
  return data as Row
}

export async function revokeDueDayDeviation(input: { companyId: string; actorUserId: string; deviationId: string; reason: string }) {
  const { data, error } = await supabaseService.rpc('gridex_revoke_invoice_due_day_deviation_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_deviation_id: input.deviationId,
    p_reason: input.reason,
  })
  if (error) throw toError(error)
  return data as Row
}
