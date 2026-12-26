import 'server-only'
import { AutomationAlreadyRunningError, withAutomationLock } from '@/lib/automation/locks'
import { LOCKED_INVOICE_FEE_MESSAGE } from '@/lib/customer-contracts/invoiceFeeRule'
import { loadItemContext, readInvoiceOffset } from '@/lib/billing/invoiceApprovedDispatch'
import { readApprovedInvoiceSnapshot } from '@/lib/billing/invoiceApprovalSnapshot'
import { buildInvoiceFileRow, isInvoiceEmailAddress } from '@/lib/billing/invoiceFileExport'
import { leaveBillingReview } from '@/lib/billing/monthlyReview'
import { renderSettledInvoice, type SettledInvoiceIssuer } from '@/lib/billing/settledInvoiceDocument'
import { createCommunicationLog, findCommunicationLogByIdempotencyKey } from '@/lib/email/communicationLogs'
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'
import { enqueueTenantEmail } from '@/lib/email/emailOutbox'
import { selfBillingRpc } from '@/lib/production/selfBilling'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

type Row = Record<string, unknown>
export type SettledInvoice = {
  company_id: string; invoice_id: string; customer_id: string; invoice_export_item_id: string; invoice_number: string
  environment: 'test' | 'production'; issued_on: string; settled_at: string; delivery_method: 'email' | 'paper' | null
  delivery_status: 'waiting' | 'queued' | 'task' | 'test'; delivery_reference: string | null
}
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

function issuer(company: Row | null): SettledInvoiceIssuer {
  const name = text(company?.legal_name) ?? text(company?.name)
  if (!name) throw new Error('settled_invoice_company_missing')
  const billing = text(company?.billing_address_line_1) ? 'billing_' : ''
  const field = (key: string) => text(company?.[`${billing}${key}`])
  return { name, orgNumber: text(company?.org_number) ?? text(company?.organization_number), vatNumber: text(company?.vat_number),
    address: [field('address_line_1'), field('address_line_2'), [field('postal_code'), field('city')].filter(Boolean).join(' ')].filter((v): v is string => Boolean(v)),
    email: text(company?.billing_contact_email) ?? text(company?.support_email), phone: text(company?.billing_contact_phone) ?? text(company?.phone) }
}

export async function readSettledInvoice(companyId: string, invoiceId: string): Promise<SettledInvoice | null> {
  const [row] = await selfBillingRpc<SettledInvoice[]>('ediel_settled_invoice_deliveries_v1', { p_company_id: companyId, p_invoice_id: invoiceId })
  if (!row) return null
  if (row.company_id !== companyId || row.invoice_id !== invoiceId) throw new Error('settled_invoice_invalid')
  return row
}

/** Fakturan ur det godkända och frysta underlaget, inte ur dagens kunduppgifter. */
export async function settledInvoiceDocument(settled: SettledInvoice) {
  const context = await loadItemContext(settled.company_id, settled.invoice_export_item_id)
  const snapshot = readApprovedInvoiceSnapshot(context.item, context.invoice)
  const productionOffset = await readInvoiceOffset(settled.company_id, context.invoice)
  const billingMonth = text(context.run.billing_month)
  if (context.invoice.id !== settled.invoice_id || context.invoice.customer_id !== settled.customer_id || context.invoice.invoice_number !== settled.invoice_number ||
    !snapshot || !productionOffset || !billingMonth) throw new Error('settled_invoice_invalid')
  const row = buildInvoiceFileRow({ item: context.item, invoice: context.invoice, underlay: context.underlay, lines: context.lines, billingMonth, now: new Date(settled.settled_at),
    site: snapshot.site, meteringPoint: snapshot.metering_point, contract: snapshot.contract, legacyItem: snapshot.distribution, customer: snapshot.customer, productionOffset })
  // En självfaktura utan kundens godkännande av elektronisk form får inte mejlas.
  const paperOnly = productionOffset.section.parts.some(part => part.documents.some(document => !document.electronic))
  return { row, paperOnly, ...renderSettledInvoice(row, issuer(context.company), settled.issued_on) }
}

async function deliver(settled: SettledInvoice, actorUserId: string | null): Promise<SettledInvoice['delivery_status']> {
  const save = async (method: 'email' | 'paper' | null, status: 'queued' | 'task', reference: string) => {
    const { error } = await supabaseService.rpc('ediel_save_settled_invoice_delivery_v1' as never, {
      p_company_id: settled.company_id, p_invoice_id: settled.invoice_id, p_method: method, p_status: status, p_reference: reference } as never)
    if (error) throw error
    return status
  }
  const { row, paperOnly, subject, html, text: body } = await settledInvoiceDocument(settled)
  const email = row.email && isInvoiceEmailAddress(row.email) ? row.email : null
  // Utan val gäller e-post när en faktura-e-post finns, som i fakturafilen.
  const method = paperOnly ? 'paper' : row.delivery_method ?? (email ? 'email' : 'paper')
  if (method === 'paper') {
    const complete = row.street && row.postal_code && row.city
    return save('paper', 'task', complete ? 'Skriv ut fakturan och skicka den med post.' : 'Fakturaadressen är inte fullständig. Komplettera den, skriv ut fakturan och skicka den med post.')
  }
  if (!email) return save('email', 'task', 'Kundens e-postadress för faktura saknas eller är felaktig.')
  const idempotencyKey = `settled-invoice:${settled.invoice_id}`
  const existing = await findCommunicationLogByIdempotencyKey(settled.company_id, idempotencyKey)
  if (existing) {
    const queued = await tenantSelect(settled.company_id, 'tenant_email_outbox', 'id').eq('communication_log_id', existing.id).limit(1)
    if (queued.error) throw queued.error
    if (queued.data?.length) return save('email', 'queued', existing.id)
  }
  let sender: Awaited<ReturnType<typeof getEffectiveSender>>
  try {
    sender = await getEffectiveSender(settled.company_id, { requireSendReady: true })
  } catch (error) {
    // Ett tillfälligt läsfel väntar till nästa försök. En avstängd eller saknad avsändare behöver en person.
    if (!(error instanceof Error) || !/avsändare|Fallback|domän/i.test(error.message)) throw error
    return save('email', 'task', 'Bolaget har ingen avsändare för e-post. Skicka fakturan på annat sätt.')
  }
  // NY.57 och PB.11: bara bolagets egen avsändare, aldrig plattformens reservadress.
  if (sender.mode !== 'verified_domain') return save('email', 'task', 'Bolaget har ingen egen godkänd avsändare för e-post. Skicka fakturan på annat sätt.')
  const log = existing ?? await createCommunicationLog({ companyId: settled.company_id, customerId: settled.customer_id, eventKey: 'invoice_settled_by_production', templateKey: null, recipientEmail: email,
    senderEmail: sender.senderEmail, replyToEmail: sender.replyTo ?? null, subject, senderMode: sender.mode, fromName: sender.fromName ?? null, domainVerifiedAt: sender.domainVerifiedAt ?? null,
    status: 'queued', createdBy: actorUserId, idempotencyKey, metadata: { invoice_id: settled.invoice_id, invoice_number: settled.invoice_number } })
  await enqueueTenantEmail({ companyId: settled.company_id, customerId: settled.customer_id, communicationLogId: log.id, to: email, from: sender.from, replyTo: sender.replyTo ?? null, subject, html, text: body,
    emailType: 'invoice_settled_by_production', brandingSnapshot: { sender_mode: sender.mode, sender_email: sender.senderEmail, from_name: sender.fromName ?? null } })
  return save('email', 'queued', log.id)
}

/** Levererar en gång. Den som redan är köad eller har ett ärende rörs inte. */
export async function deliverSettledInvoice(companyId: string, invoiceId: string, actorUserId: string | null) {
  return withAutomationLock({ lockKey: `settled-invoice:${companyId}:${invoiceId}`, companyId, ttlSeconds: 600, metadata: { domain: 'settled_invoice_delivery', invoiceId }, run: async () => {
    const settled = await readSettledInvoice(companyId, invoiceId)
    if (!settled || settled.delivery_status !== 'waiting') return settled?.delivery_status ?? null
    return deliver(settled, actorUserId)
  } })
}

export async function settleInvoiceWithNothingToPay(input: { companyId: string; itemId: string; actorUserId: string }) {
  await requireCompanyOperationalForWrites(input.companyId)
  const { data, error } = await supabaseService.rpc('ediel_settle_zero_invoice_v1' as never, {
    p_company_id: input.companyId, p_export_item_id: input.itemId, p_actor_user_id: input.actorUserId } as never)
  if (error?.message === 'production_zero_invoice_series_missing') {
    const message = 'Fakturan har inget att betala och skickas av bolaget själv. Lägg in bolagets nummerserie för fakturor under Fakturering och försök igen.'
    const item = await tenantSelect(input.companyId, 'invoice_export_items', 'customer_id').eq('id', input.itemId).single<{ customer_id: string | null }>()
    if (item.error) throw item.error
    await leaveBillingReview(input.companyId, { customerId: String(item.data.customer_id), meteringPointId: null }, message, input.actorUserId)
    throw new Error(message)
  }
  if (error?.message === 'invoice_fee_locked') throw new Error(LOCKED_INVOICE_FEE_MESSAGE)
  if (error) throw error
  const settled = data as unknown as { invoice_id?: string; delivery_status?: string } | null
  if (!settled?.invoice_id) throw new Error('settled_invoice_receipt_invalid')
  if (settled.delivery_status !== 'waiting') return
  // Fakturan är reglerad även om leveransen får vänta.
  try { await deliverSettledInvoice(input.companyId, settled.invoice_id, input.actorUserId) }
  catch { console.warn('[settled-invoice] delivery deferred') }
}

export async function deliverWaitingSettledInvoices(companyId: string | null) {
  const rows = await selfBillingRpc<SettledInvoice[]>('ediel_settled_invoice_deliveries_v1', { p_company_id: companyId, p_invoice_id: null })
  let delivered = 0, waiting = 0
  for (const row of rows) {
    let operational = false
    try {
      await requireCompanyOperationalForWrites(row.company_id)
      operational = true
      await deliverSettledInvoice(row.company_id, row.invoice_id, null)
      delivered += 1
    } catch (error) {
      // Raden hamnar sist i sitt bolag. Ett pausat bolag eller ett pågående försök räknas inte som ett fel.
      const counted = operational && !(error instanceof AutomationAlreadyRunningError)
      waiting += 1
      await supabaseService.rpc('ediel_save_settled_invoice_delivery_v1' as never, { p_company_id: row.company_id, p_invoice_id: row.invoice_id, p_method: null, p_status: 'waiting',
        p_reference: counted ? 'Leveransen misslyckades flera gånger. Skicka fakturan på annat sätt.' : null } as never)
    }
  }
  return { delivered, waiting }
}
