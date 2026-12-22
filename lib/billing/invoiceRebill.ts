import 'server-only'

import { planBillingUnderlays } from '@/lib/billing/underlayEngine'
import { recheckMeterValues } from '@/lib/customer-contracts/supplyContractChangeStore'
import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

// "Fakturera om": a new invoice basis for a fully credited invoice, or for a finished basis that was never invoiced, with
// the price and the meter values that apply now. Staff decide it; the ordinary review and approval follow.
// The engine plans the underlays; public.gridex_rebill_underlays_v1 owns every guarantee and stores all or nothing.

export const INVOICE_REBILL_PERMISSION = 'billing_adjustment.full_credit_decide'

/** A refusal with a text for staff. */
export class InvoiceRebillError extends Error {}

type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export type RebilledUnderlay = { underlayId: string; originalUnderlayId: string; month: string; totalKwh: number }
export type RebillReceipt = { existing: boolean; underlays: RebilledUnderlay[] }

type RpcError = { code?: string; message?: string }

async function call(name: string, companyId: string, args: Row): Promise<unknown> {
  const db = tenantDb(companyId).unscoped()
  const { data, error } = await (db.rpc.bind(db) as unknown as (fn: string, args: Row) => PromiseLike<{ data: unknown; error: RpcError | null }>)(name, { p_company_id: companyId, ...args })
  if (!error) return data
  const refusal = databaseRefusal(error)
  if (refusal) throw new InvoiceRebillError(refusal.message, { cause: error })
  if (['55P03', '40P01', '40001'].includes(error.code ?? '')) throw new InvoiceRebillError('Underlaget bearbetas just nu. Försök igen om en stund.', { cause: error })
  throw error
}

/** Engine warnings are "code: text"; staff see the text. */
const plain = (warning: string) => warning.replace(/^[a-z0-9_]+: /, '')

type WithdrawnSupply = { chargePeriodId: string; deliveredTo: string }

/** The customer withdrew and pays only for the electricity before that day: only that part of the credited invoice is invoiced again. */
async function withdrawnSupply(companyId: string, actorUserId: string, underlayId: string): Promise<WithdrawnSupply | null> {
  const prepared = await call('gridex_prepare_withdrawn_rebill_v1', companyId, { p_actor_user_id: actorUserId, p_underlay_id: underlayId }).catch(error => {
    // Before the migration the database refuses every withdrawn contract, as it did before.
    if (isUndeployedSchemaError(error)) return null
    throw error
  })
  if (!isRow(prepared)) return null
  const chargePeriodId = text(prepared.chargePeriodId), deliveredTo = text(prepared.deliveredTo)
  if (!chargePeriodId || !deliveredTo || !Array.isArray(prepared.recheck)) throw new Error('withdrawn_rebill_receipt_invalid')
  await recheckMeterValues(companyId, prepared.recheck.map(String))
  return { chargePeriodId, deliveredTo }
}

async function plan(companyId: string, actorUserId: string, original: Row, withdrawn: WithdrawnSupply | null) {
  const payload = isRow(original.payload) ? original.payload : {}
  const start = text(payload.billing_period_start_instant), end = text(payload.billing_period_end_instant)
  const customerId = text(original.customer_id), meteringPointId = text(original.metering_point_id)
  if (!start || !end || !customerId || !meteringPointId || original.energy_direction !== 'consumption' || original.settlement_type !== 'invoice') {
    throw new InvoiceRebillError('Underlaget kan inte faktureras om här: det gäller inte en vanlig förbrukningsfaktura för en anläggning och period.')
  }
  const from = Date.parse(start), until = Date.parse(end)
  // The credited customer's own values and contract, also when the facility has a new customer.
  const planned = await planBillingUnderlays({ companyId, billingMonth: stockholmDateForInstant(start).slice(0, 7), customerId, meteringPointId, createdBy: actorUserId })
  const stores = planned.stores.filter(({ underlay }) => underlay.energy_direction === 'consumption' &&
    (!withdrawn || underlay.supply_period_id === withdrawn.chargePeriodId) &&
    Date.parse(String(underlay.billing_period_start)) < until && Date.parse(String(underlay.billing_period_end)) > from)
  const label = `${stockholmDateForInstant(start)} till ${stockholmDateForInstant(new Date(until - 1))}`
  if (withdrawn && stores.length === 0) {
    throw new InvoiceRebillError(`Perioden ${label} kan inte faktureras om: kunden har ångrat avtalet och betalar bara elen till och med ${withdrawn.deliveredTo}. Fakturan har inga sådana dagar med mätvärden.`)
  }
  const problems = [...new Set([...stores.flatMap(({ result }) => result.status === 'ready_for_pricing' ? [] : result.warnings), ...(stores.length === 0 ? planned.warnings : [])])].map(plain)
  if (problems.length > 0) throw new InvoiceRebillError(`Perioden ${label} kan inte faktureras om ännu. ${problems.join(' ')}`)
  if (stores.length === 0) throw new InvoiceRebillError(`Perioden ${label} kan inte faktureras om: det finns inga mätvärden för kunden, eller ingen leverans på avtalet, i perioden.`)
  if (stores.some(({ underlay }) => Date.parse(String(underlay.billing_period_start)) < from || Date.parse(String(underlay.billing_period_end)) > until)) {
    throw new InvoiceRebillError(`Perioden ${label} kan inte faktureras om: leveransens datum har ändrats så att perioden numera är en annan. Kontrollera leveransens start och slut på kundkortet.`)
  }
  return { originalUnderlayId: String(original.id), stores: stores.map(({ underlay, items }) => ({ underlay, items })) }
}

async function rebill(input: { companyId: string; actorUserId: string; requestKey: string; reason: string; invoiceId: string | null; underlayId: string | null }): Promise<RebillReceipt> {
  const { companyId, actorUserId, invoiceId, underlayId } = input
  const reason = input.reason.trim()
  if (!reason || Array.from(reason).length > 1000) throw new InvoiceRebillError('Ange ett skäl på högst 1 000 tecken.')
  const sources = await call('gridex_invoice_rebill_sources_v1', companyId, { p_invoice_id: invoiceId, p_underlay_id: underlayId })
  const ids = Array.isArray(sources) ? sources.map(String) : []
  if (ids.length === 0) throw new InvoiceRebillError(invoiceId ? 'Fakturan har inget underlag i systemet och kan inte faktureras om här.' : 'Underlaget hittades inte i bolaget.')
  const { data, error } = await tenantSelect(companyId, 'billing_underlays', 'id,customer_id,metering_point_id,energy_direction,settlement_type,payload').in('id', ids).order('id', { ascending: true })
  if (error) throw error
  const commands = []
  for (const original of (data ?? []) as unknown as Row[]) {
    commands.push(await plan(companyId, actorUserId, original, invoiceId ? await withdrawnSupply(companyId, actorUserId, String(original.id)) : null))
  }
  const receipt = await call('gridex_rebill_underlays_v1', companyId, {
    p_actor_user_id: actorUserId, p_request_key: input.requestKey, p_invoice_id: invoiceId, p_underlay_id: underlayId, p_reason: reason, p_commands: commands,
  })
  const rows = isRow(receipt) && Array.isArray(receipt.underlays) ? receipt.underlays.filter(isRow) : []
  if (rows.length === 0) throw new Error('invoice_rebill_receipt_invalid')
  return {
    existing: isRow(receipt) && receipt.existing === true,
    underlays: rows.map(row => ({ underlayId: String(row.underlayId), originalUnderlayId: String(row.originalUnderlayId), month: String(row.month), totalKwh: Number(row.totalKwh) })),
  }
}

type Request = { companyId: string; actorUserId: string; requestKey: string; reason: string }

/** New underlays for everything a fully credited invoice was made of (one per facility on a consolidated invoice). */
export const rebillCreditedInvoice = (input: Request & { invoiceId: string }) => rebill({ ...input, underlayId: null })

/** The finished underlay is replaced before it is invoiced, when the price or the meter values have changed. */
export const recalculateUninvoicedUnderlay = (input: Request & { underlayId: string }) => rebill({ ...input, invoiceId: null })
