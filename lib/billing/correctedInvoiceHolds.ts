import { listSelfBillingInvoiceHolds } from '@/lib/billing/selfBillingInvoiceHolds'
import { supabaseService } from '@/lib/supabase/service'

/** En godkänd faktura som hålls utanför nästa fakturafil: mätvärdena är rättade, eller så är den en självfaktura. */
export type CorrectedInvoiceHold = { invoiceExportItemId: string | null; groupInvoiceId: string | null; invoiceReference: string | null; customerId: string | null; customerNumber: string | null; reason?: 'self_billing' }
/** Vad som måste makuleras eller avbrytas innan månaden kan räknas om. */
export type CorrectedUnderlayExit = { drafts: number; exports: number; uncertainExports: number; lockedPrices: number }

const rpc = (name: string, args: Record<string, unknown>) => (supabaseService.rpc.bind(supabaseService) as unknown as (
  name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>)(name, args)

export async function listCorrectedInvoiceHolds(input: {
  companyId: string; billingMonth: string; provider: string; environment: string; actorUserId: string
}): Promise<CorrectedInvoiceHold[]> {
  const { data, error } = await rpc('gridex_list_corrected_invoice_holds_v1', { p_company_id: input.companyId, p_billing_month: input.billingMonth,
    p_provider: input.provider, p_environment: input.environment, p_actor_user_id: input.actorUserId })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('corrected_invoice_holds_unavailable')
  const corrected = data as CorrectedInvoiceHold[]
  const listed = new Set(corrected.map((hold) => hold.invoiceExportItemId))
  const selfBilled = await listSelfBillingInvoiceHolds(input)
  return [...corrected, ...selfBilled.filter((hold) => !listed.has(hold.invoiceExportItemId)).map((hold) => ({
    invoiceExportItemId: hold.invoiceExportItemId, groupInvoiceId: null, invoiceReference: hold.invoiceNumber,
    customerId: hold.customerId, customerNumber: hold.customerNumber, reason: 'self_billing' as const }))]
}

type CorrectionTask = { id: string; company_id?: string | null; metadata?: Record<string, unknown> | null }

/** Läses per bolag: uppgiftens pekare kan ändras av personal, men databasen svarar bara för bolagets egna underlag. */
export async function readCorrectedUnderlayExits(tasks: CorrectionTask[]): Promise<Map<string, CorrectedUnderlayExit>> {
  const companies = new Map<string, Map<string, string[]>>()
  for (const task of tasks) {
    const underlayId = task.metadata?.billingUnderlayId
    if (!task.company_id || typeof underlayId !== 'string') continue
    const underlays = companies.get(task.company_id) ?? new Map<string, string[]>()
    companies.set(task.company_id, underlays.set(underlayId, [...(underlays.get(underlayId) ?? []), task.id]))
  }
  const exits = new Map<string, CorrectedUnderlayExit>()
  for (const [companyId, underlays] of companies) {
    const ids = [...underlays.keys()]
    for (let offset = 0; offset < ids.length; offset += 1000) {
      const { data, error } = await rpc('gridex_corrected_underlay_exits_v1', { p_company_id: companyId, p_underlay_ids: ids.slice(offset, offset + 1000) })
      if (error) throw error
      for (const [underlayId, exit] of Object.entries((data ?? {}) as Record<string, CorrectedUnderlayExit>)) {
        for (const taskId of underlays.get(underlayId) ?? []) exits.set(taskId, exit)
      }
    }
  }
  return exits
}
