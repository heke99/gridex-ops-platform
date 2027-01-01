import { tenantInsert } from '@/lib/supabase/tenantQuery'

const invoices = ['paid', 'unpaid', 'overdue', 'reminder_sent', 'collection', 'credited', 'registered', 'partially_paid', 'disputed', 'sent', 'cancelled']
const finance = ['purchased_without_recourse', 'purchased_with_recourse', 'recoursed', 'pledged', 'service', 'own_ledger', 'requested']
// Only exact codes used by the status feed may substantiate a comparison.
const feedStates = ['own_ledger', 'service', 'purchased_without_recourse', 'purchased_with_recourse', 'recoursed', 'pledged']
export function receiptFinanceStatus(raw: unknown) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return 'unknown'
  const value = String(raw).trim().toLowerCase()
  if (/^[0-5]$/.test(value)) return feedStates[Number(value)]
  return finance.find(key => key === value || key.replaceAll('_', '') === value) ?? 'unknown'
}

function known(value: unknown, states: string[]) {
  return typeof value === 'string' && states.includes(value) ? value : 'unknown'
}

// Record the comparison with the snapshot read before contacting the partner.
// Never advance the signed event clock or persist raw provider responses.
export async function saveCapwayStatusReceipt(input: {
  companyId: string; actorUserId: string; itemId: string; environment: 'test' | 'production'
  storedInvoice: unknown; storedFinance: unknown; observedInvoice: string; observedFinance: string
  unavailable: ('invoice' | 'financial' | 'purchase' | 'recourse')[]
}) {
  const storedInvoice = known(input.storedInvoice, invoices)
  const storedFinance = known(input.storedFinance, finance)
  const observedInvoice = known(input.observedInvoice, invoices)
  const observedFinance = known(input.observedFinance, finance)
  const outcome = input.unavailable.includes('invoice') ? 'unavailable'
    : input.unavailable.length ? 'incomplete'
    : [storedInvoice, storedFinance, observedInvoice, observedFinance].includes('unknown') ? 'unknown'
    : storedInvoice === observedInvoice && storedFinance === observedFinance ? 'matched' : 'different'
  const metadata = { environment: input.environment, outcome, unavailable: input.unavailable,
    storedInvoice, storedFinance, observedInvoice, observedFinance }
  const { error } = await tenantInsert(input.companyId, 'audit_logs', {
    actor_user_id: input.actorUserId, actor_type: 'user', entity_type: 'invoice_export_item',
    entity_id: input.itemId, action: 'capway_status_reconciled', metadata,
  })
  if (error) throw error
  return { outcome, unavailable: input.unavailable }
}
