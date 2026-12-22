'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { approveEstimatedInvoice, proposeEstimatedInvoice, type EstimateOutcome } from '@/lib/billing/estimatedInvoicing'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { parseBillingMonth } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

export type EstimateSummary = { sha256: string; start: string; end: string; estimatedKwh: number; method: string; annualKwh: number | null; referenceStart: string | null; referenceEnd: string | null }
export type EstimateFormState = { kind: 'idle' } | { kind: 'proposal'; estimates: EstimateSummary[] } | { kind: 'ready' } | { kind: 'unavailable'; reason: string }

const present = (outcome: EstimateOutcome): EstimateFormState => outcome.kind === 'proposal'
  ? { kind: 'proposal', estimates: outcome.estimates.map(({ sha256, start, end, estimatedKwh, method, annualKwh, referenceStart, referenceEnd }) => ({ sha256, start, end, estimatedKwh, method, annualKwh, referenceStart, referenceEnd })) }
  : outcome.kind === 'ready' ? { kind: 'ready' } : outcome

/** One form, two steps: "propose" shows the estimate; "approve" stores exactly what was shown. */
export async function estimatedInvoiceAction(_previous: EstimateFormState, formData: FormData): Promise<EstimateFormState> {
  const actor = await requireAdminActionAccess(['billing_underlay.export'])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId || formData.get('expected_company_id') !== companyId) return { kind: 'unavailable', reason: 'Valt bolag har ändrats. Ladda om sidan.' }
  await requireCompanyOperationalForWrites(companyId)
  const meteringPointId = String(formData.get('metering_point_id') ?? '')
  const customerId = String(formData.get('customer_id') ?? '')
  let month: string
  try { month = parseBillingMonth(String(formData.get('month') ?? '')).value } catch { return { kind: 'unavailable', reason: 'Månaden är ogiltig.' } }
  if (!isUuid(meteringPointId) || !isUuid(customerId)) return { kind: 'unavailable', reason: 'Anläggningen är ogiltig.' }
  const scope = { companyId, actorUserId: actor.userId, customerId, meteringPointId, month }
  if (formData.get('step') !== 'approve') return present(await proposeEstimatedInvoice(scope))
  const outcome = await approveEstimatedInvoice({ ...scope, shown: formData.getAll('shown').map(String), reason: String(formData.get('reason') ?? '') })
  revalidatePath('/admin/billing')
  return present(outcome)
}
