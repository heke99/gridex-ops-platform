import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

// Manual invoice lines (20261224965000): an extra fee, compensation or deduction on the customer's next invoice for one
// contract. One person adds the line, another attests it. The database functions are the authority: service role
// only, the actor's right in the company, four eyes, one invoice per line, audited. lib/pricing/manualInvoiceLines.ts
// puts attested lines into the ordinary price calculation.

/** Add and withdraw a line. */
export const MANUAL_LINE_WRITE_PERMISSION = 'billing_underlay.write'
/** Attest or reject a line that somebody else added. */
export const MANUAL_LINE_ATTEST_PERMISSION = 'billing_adjustment.full_credit_decide'

export const MANUAL_LINE_KINDS = { fee: 'Avgift', compensation: 'Ersättning', deduction: 'Avdrag' } as const
export type ManualLineKind = keyof typeof MANUAL_LINE_KINDS
export const MANUAL_LINE_VAT_RATES = ['0.25', '0.12', '0.06', '0'] as const

/** The only fees that can be added, each with its legal ground. Twin: manual_line_fee_basis_v1 (20261224996100). */
export const MANUAL_FEE_TYPES = {
  payment_reminder: 'Skriftlig betalningspåminnelse (högst 60 kr, kräver avtal)',
  collection_demand: 'Inkassokrav (högst 180 kr, enligt lag)',
  payment_plan: 'Amorteringsplan (högst 170 kr, enligt lag)',
  disconnection: 'Uppmaning, avisering om avbrott och avstängning vid avtalsbrott (konsument: enligt lag, andra: kräver avtal)',
  early_termination: 'Förtida uppsägning av fast pris (kräver avtal)',
  agreed_service: 'Tjänst enligt avtalet (kräver avtal)',
} as const
export type ManualFeeType = keyof typeof MANUAL_FEE_TYPES

/** What the form tells staff about a fee, before anything is sent. */
export const MANUAL_FEE_REQUIREMENT_TEXT =
  'En avgift måste vara av en typ i listan. Bygger den på avtalet anger du var i avtalet den står, annars fyller systemet i lagen. Avgift för faktura, avi, porto eller betalsätt får aldrig läggas till.'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Row = Record<string, unknown>

export class ManualInvoiceLineError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'ManualInvoiceLineError'
  }
}

const FAULTS: Record<string, string> = {
  manual_invoice_line_forbidden: 'Du saknar behörighet till manuella fakturarader i bolaget.',
  manual_invoice_line_input_invalid: 'Fyll i slag, beskrivning (högst 120 tecken), belopp större än 0 kr med högst två decimaler och momssats.',
  manual_invoice_line_reason_required: 'Ange ett skäl (högst 1 000 tecken).',
  manual_invoice_line_contract_missing: 'Avtalet hittades inte för kunden.',
  manual_invoice_line_invoice_fee_forbidden: 'Avgift för faktura, avi, porto eller betalsätt får aldrig tas ut. Raden sparades inte. Gäller avgiften något annat, beskriv den utan de orden, till exempel "Betalningspåminnelse".',
  manual_invoice_line_fee_type_required: 'Välj vilken typ av avgift det är. Finns den inte i listan får avgiften inte läggas till.',
  manual_invoice_line_fee_above_highest: 'Beloppet är högre än lagens högsta belopp: 60 kr för betalningspåminnelse, 180 kr för inkassokrav och 170 kr för amorteringsplan, inklusive moms.',
  manual_invoice_line_support_required: 'Avgiften kräver stöd i det signerade avtalet. Ange var i avtalet den står, till exempel avtalspunkten.',
  manual_invoice_line_contract_unsigned: 'Avtalet är inte signerat och kan inte ge stöd för avgiften. Vänta tills avtalet är signerat.',
  manual_invoice_line_no_upcoming_invoice: 'Avtalet får ingen fler faktura, så raden sparades inte. Välj kundens nuvarande avtal. Finns inget sådant betalar du ut ersättningen, eller tar ut avgiften på annat sätt.',
  manual_invoice_line_request_reused: 'Formuläret har redan skickats med andra uppgifter. Läs om sidan och försök igen.',
  manual_invoice_line_missing: 'Raden hittades inte för kunden.',
  manual_invoice_line_four_eyes_required: 'Du har själv lagt till raden. En annan person måste attestera den.',
  manual_invoice_line_state_changed: 'Raden har ändrats sedan sidan visades. Läs om sidan.',
  manual_invoice_line_invoice_locked: 'Fakturan är redan godkänd eller skickad och ändras inte. Rätta den med en kreditnota.',
  manual_invoice_line_group_invoice: 'Raden ingår i en förberedd samlingsfaktura och kan inte ändras där. Rätta med en kreditnota när fakturan är utfärdad.',
  manual_invoice_line_draft_missing: 'Det finns inget fakturautkast som väntar på godkännande för avtalet. Raden följer med på nästa faktura.',
}

async function call(name: string, companyId: string, args: Row): Promise<unknown> {
  // Company-bound by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (fn: string, args: Row) =>
    PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc(name, { p_company_id: companyId, ...args })
  if (!error) return data
  const message = Object.hasOwn(FAULTS, error.message ?? '') ? FAULTS[error.message!] : null
  if (message) throw new ManualInvoiceLineError(error.message!, message)
  if (error.code === '55P03' || error.code === '40P01') {
    throw new ManualInvoiceLineError('busy', 'Fakturan bearbetas just nu. Försök igen om en stund.')
  }
  throw error
}

export type ManualLineReceipt = { lineId: string; status: string; existing: boolean; draftReopened: boolean }

function receipt(data: unknown): ManualLineReceipt {
  const row = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Row
  if (typeof row.lineId !== 'string' || typeof row.status !== 'string' || typeof row.existing !== 'boolean') {
    throw new Error('manual_invoice_line_receipt_invalid')
  }
  return { lineId: row.lineId, status: row.status, existing: row.existing, draftReopened: row.draftReopened === true }
}

function ids(...values: string[]) {
  if (!values.every(value => UUID.test(value))) throw new ManualInvoiceLineError('manual_invoice_line_input_invalid', FAULTS.manual_invoice_line_input_invalid)
}

/** "1 250,50" as the exact decimal text "1250.50"; null when it is not a positive amount with at most two decimals. */
export function manualLineAmount(value: unknown): string | null {
  const plain = typeof value === 'string' ? value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.') : ''
  return /^\d{1,7}(\.\d{1,2})?$/.test(plain) && Number(plain) > 0 ? plain : null
}

type Target = { companyId: string; customerId: string; actorUserId: string }

export async function createManualInvoiceLine(input: Target & {
  contractId: string; requestKey: string; kind: string; description: string; amountExVat: unknown; vatRate: string
  reason: string; feeType: string | null; supportReference: string | null
}): Promise<ManualLineReceipt> {
  ids(input.companyId, input.customerId, input.actorUserId, input.contractId, input.requestKey)
  const amount = manualLineAmount(input.amountExVat)
  if (!amount || !Object.hasOwn(MANUAL_LINE_KINDS, input.kind) || !(MANUAL_LINE_VAT_RATES as readonly string[]).includes(input.vatRate)) {
    throw new ManualInvoiceLineError('manual_invoice_line_input_invalid', FAULTS.manual_invoice_line_input_invalid)
  }
  return receipt(await call('gridex_create_manual_invoice_line_v2', input.companyId, {
    p_customer_id: input.customerId, p_contract_id: input.contractId, p_actor_user_id: input.actorUserId,
    p_request_key: input.requestKey, p_kind: input.kind, p_description: input.description, p_amount_ex_vat: amount,
    p_vat_rate: input.vatRate, p_reason: input.reason, p_fee_type: input.feeType || null,
    p_support_reference: input.supportReference || null,
  }))
}

export async function decideManualInvoiceLine(input: Target & { lineId: string; decision: 'approved' | 'rejected'; reason: string | null }) {
  ids(input.companyId, input.customerId, input.actorUserId, input.lineId)
  return receipt(await call('gridex_decide_manual_invoice_line_v1', input.companyId, {
    p_customer_id: input.customerId, p_line_id: input.lineId, p_actor_user_id: input.actorUserId,
    p_decision: input.decision, p_reason: input.reason || null,
  }))
}

export async function withdrawManualInvoiceLine(input: Target & { lineId: string; reason: string }) {
  ids(input.companyId, input.customerId, input.actorUserId, input.lineId)
  return receipt(await call('gridex_withdraw_manual_invoice_line_v1', input.companyId, {
    p_customer_id: input.customerId, p_line_id: input.lineId, p_actor_user_id: input.actorUserId, p_reason: input.reason,
  }))
}

/** Takes back the draft that waits for approval, so that it is prepared again with the attested line. */
export async function includeManualInvoiceLineInDraft(input: Target & { lineId: string }) {
  ids(input.companyId, input.customerId, input.actorUserId, input.lineId)
  return receipt(await call('gridex_include_manual_invoice_line_v1', input.companyId, {
    p_customer_id: input.customerId, p_line_id: input.lineId, p_actor_user_id: input.actorUserId,
  }))
}

/**
 * Daily, per company: attested lines on a finished contract that no ordinary invoice can take. A compensation or
 * deduction becomes a refund task and can no longer be invoiced; a fee becomes a task for staff.
 */
export async function settleLeftManualInvoiceLines(companyId: string, now = new Date()): Promise<number> {
  const handled = await call('gridex_settle_left_manual_invoice_lines_v1', companyId, { p_today: stockholmDateForInstant(now.toISOString()) })
  if (!Number.isSafeInteger(handled)) throw new Error('manual_invoice_line_settlement_invalid')
  return Number(handled)
}

export type ManualInvoiceLine = {
  lineId: string; contractNumber: string | null; kind: ManualLineKind; feeType: ManualFeeType | null; description: string; amountExVat: number; vatRate: number
  reason: string; supportKind: 'contract' | 'law' | null; supportReference: string | null
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'applied' | 'refunded'
  createdBy: string; createdByLabel: string; createdAt: string; decidedByLabel: string | null; decidedAt: string | null
  decisionReason: string | null; withdrawalReason: string | null; invoiceNumber: string | null
  draftAvailable: boolean; withdrawable: boolean
}

export async function readManualInvoiceLines(companyId: string, customerId: string): Promise<ManualInvoiceLine[]> {
  const data = await call('gridex_list_manual_invoice_lines_v1', companyId, { p_customer_id: customerId })
  if (!Array.isArray(data)) throw new Error('manual_invoice_line_list_invalid')
  return data.map((row: Row) => ({ ...row, amountExVat: Number(row.amountExVat), vatRate: Number(row.vatRate) }) as ManualInvoiceLine)
}

export type ManualLineContract = { id: string; label: string }

/** The customer's consumption contracts that can get another invoice. */
export async function readManualLineContracts(companyId: string, customerId: string): Promise<ManualLineContract[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_contracts', 'id,contract_number,contract_name,status,energy_direction')
    .eq('customer_id', customerId).in('status', ['signed', 'active', 'terminated']).order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as Row[]).filter(row => (row.energy_direction ?? 'consumption') === 'consumption')
    .map(row => ({ id: String(row.id), label: [row.contract_number, row.contract_name].filter(Boolean).join(' – ') || 'Elavtal' }))
}
