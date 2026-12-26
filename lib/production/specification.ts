import 'server-only'
// Specifikationen av elproduktionen till en kund som inte kan logga in på Mina sidor (NY.65, PF.18). Inget skickas utan att en person trycker på knappen.
import { AutomationAlreadyRunningError, withAutomationLock } from '@/lib/automation/locks'
import { isInvoiceEmailAddress } from '@/lib/billing/invoiceFileExport'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { createCommunicationLog, findCommunicationLogByIdempotencyKey } from '@/lib/email/communicationLogs'
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'
import { enqueueTenantEmail } from '@/lib/email/emailOutbox'
import { supabaseService } from '@/lib/supabase/service'
import { getCompanyById } from '@/lib/tenant/governance'
import { readProductionOffsets } from './invoiceOffset'
import { selfBillingRpc, type Document } from './selfBilling'
import { renderSpecification } from './specificationDocument'

export type Specification = {
  companyId: string; itemId: string; invoiceId: string | null; exportItemId: string | null; customerId: string; customerNumber: string | null; name: string | null; invoiceNumber: string | null; billingMonth: string
  done: boolean; closedBy: string | null; emailLogId: string | null; emailState: 'queued' | 'failed' | 'uncertain' | null; tries: number
  /** Utan kundens godkännande av elektronisk självfaktura går den bara på papper. */
  paperOnly: boolean; settled: boolean; documents: Document[]
  payouts: Array<{ amountOre: string; status: 'approved' | 'confirmed'; dueOn: string | null; accountLastDigits: string | null; completedAt: string | null }>
  method: string | null; email: string | null; recipient: string | null; street: string | null; postalCode: string | null; city: string | null
}
export type SpecificationList = { companyId: string; hiddenCustomers: number; total: number; rows: Specification[] }
type Scope = { companyId: string; actorUserId: string }

export async function readSpecifications(scope: Scope, itemId: string | null = null, write = false, page = 1): Promise<SpecificationList> {
  const value = await selfBillingRpc<SpecificationList>('ediel_production_specifications_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_item_id: itemId, p_write: write, p_page: page })
  if (value.companyId !== scope.companyId || !Array.isArray(value.rows) || value.rows.some(row => row.companyId !== scope.companyId || (itemId !== null && row.itemId !== itemId))) throw new Error('production_specification_scope_invalid')
  return value
}
/** En faktura. Skyddade uppgifter läses först när åtkomsten är prövad och loggad (R19). */
export async function openSpecification(scope: Scope, itemId: string, write = false): Promise<Specification | null> {
  const row = (await readSpecifications(scope, itemId, write)).rows[0]
  if (!row) return null
  const access = await protectedCustomerAccess({ ...scope, customerId: row.customerId, subject: 'invoice' })
  if (access === 'denied') return null
  return access === 'allowed' ? (await readSpecifications(scope, itemId, write)).rows[0] ?? null : row
}
/** Samma val som när fakturan skickas: kundens val, annars e-post när det finns en giltig faktura-e-post. */
export const specificationEmail = (row: Pick<Specification, 'paperOnly' | 'method' | 'email'>) => !row.paperOnly && row.method !== 'paper' && row.email && isInvoiceEmailAddress(row.email) ? row.email : null

export async function specificationDocument(row: Specification) {
  const [offsets, company] = await Promise.all([readProductionOffsets(row.companyId, row.invoiceId ? [row.invoiceId] : []), getCompanyById(row.companyId)])
  const offset = row.invoiceId ? offsets.get(row.invoiceId) : null
  const wrong = row.invoiceId ? !offset?.frozenAt || offset.customerId !== row.customerId : !row.documents.length
  if (wrong || row.documents.some(d => d.companyId !== row.companyId || d.customerId !== row.customerId) || !company?.name) throw new Error('production_specification_changed')
  return renderSpecification(row, offset ?? null, { name: company.legal_name?.trim() || company.name, email: company.support_email ?? null })
}

const ERRORS: Record<string, string> = {
  production_balance_forbidden: 'Du saknar behörighet till kundens faktura.',
  production_specification_not_found: 'Uppgiften hittades inte. Läs in sidan igen.',
  production_specification_paper_only: 'Kunden har inte godkänt elektronisk självfaktura. Skriv ut specifikationen och skicka den med post.',
  production_specification_email_waiting: 'Ett mejl är redan på väg. Vänta tills det är skickat.',
}
export function specificationErrorText(error: unknown): string {
  if (error instanceof AutomationAlreadyRunningError) return 'Utskicket pågår redan. Läs in sidan igen.'
  const message = (error as { message?: string } | null)?.message ?? ''
  return (Object.hasOwn(ERRORS, message) && ERRORS[message]) || 'Specifikationen kunde inte skickas. Läs in sidan igen och försök på nytt.'
}
const mark = (scope: Scope, itemId: string, method: 'email' | 'paper', logId: string | null) =>
  selfBillingRpc<{ existing: boolean }>('ediel_mark_production_specification_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_item_id: itemId, p_method: method, p_email_log_id: logId })

/** Utskicket med e-post och markeringen för post går aldrig samtidigt för samma uppgift. */
const alone = <T>(scope: Scope, itemId: string, run: () => Promise<T>) =>
  withAutomationLock({ lockKey: `production-specification:${scope.companyId}:${itemId}`, companyId: scope.companyId, ttlSeconds: 600, metadata: { domain: 'production_specification', itemId }, run })
/** Mejlet för det här försöket, om det redan ligger i bolagets utskick. */
async function queuedMail(scope: Scope, row: Specification) {
  const log = await findCommunicationLogByIdempotencyKey(scope.companyId, `production-specification:${row.itemId}:${row.tries}`)
  if (!log) return { log: null, queued: false }
  const { data, error } = await supabaseService.from('tenant_email_outbox').select('id').eq('company_id', scope.companyId).eq('communication_log_id', log.id).limit(1)
  if (error) throw error
  return { log, queued: Boolean(data?.length) }
}

export async function markSpecificationPosted(scope: Scope, itemId: string): Promise<string> {
  return alone(scope, itemId, async () => {
    const row = await openSpecification(scope, itemId, true)
    if (!row) throw new Error('production_specification_not_found')
    if (!row.done && !row.emailLogId) {
      // Ett avbrott kan ha lagt mejlet i kön utan att uppgiften fick veta det.
      const { log, queued } = await queuedMail(scope, row)
      if (log && queued) { await mark(scope, itemId, 'email', log.id); throw new Error('production_specification_email_waiting') }
    }
    return (await mark(scope, itemId, 'paper', null)).existing ? 'Uppgiften är redan klar.' : 'Uppgiften är klar. Specifikationen är markerad som skickad med post.'
  })
}

/** Ett mejl per försök. Den som trycker två gånger får samma svar och kunden ett mejl. */
export async function sendSpecification(scope: Scope, itemId: string): Promise<{ sent: boolean; message: string }> {
  return alone(scope, itemId, async () => {
    const row = await openSpecification(scope, itemId, true)
    if (!row) throw new Error('production_specification_not_found')
    if (row.done) return { sent: true, message: 'Uppgiften är redan klar.' }
    if (row.emailLogId) return { sent: row.emailState !== 'uncertain', message: row.emailState === 'uncertain' ? 'Det är osäkert om mejlet kom fram. Skriv ut specifikationen och skicka den med post.' : 'Mejlet är redan på väg.' }
    const email = specificationEmail(row)
    if (!email) return { sent: false, message: row.paperOnly ? ERRORS.production_specification_paper_only : 'Kunden har ingen giltig e-postadress för faktura, eller har valt papper. Skriv ut specifikationen och skicka den med post.' }
    const queued = async (id: string) => { await mark(scope, itemId, 'email', id); return { sent: true, message: 'Specifikationen är lagd för utskick med e-post. Uppgiften stängs när den är skickad.' } }
    const idempotencyKey = `production-specification:${itemId}:${row.tries}`
    const { log: existing, queued: inQueue } = await queuedMail(scope, row)
    if (existing && inQueue) return queued(existing.id)
    const { subject, html, text } = await specificationDocument(row)
    let sender: Awaited<ReturnType<typeof getEffectiveSender>> | null = null
    try { sender = await getEffectiveSender(scope.companyId, { requireSendReady: true }) } catch (error) {
      if (!(error instanceof Error) || !/avsändare|Fallback|domän/i.test(error.message)) throw error
    }
    // NY.57 och PB.11: bara bolagets egen avsändare, aldrig plattformens reservadress.
    if (sender?.mode !== 'verified_domain') return { sent: false, message: 'Bolaget har ingen egen godkänd avsändare för e-post. Skriv ut specifikationen och skicka den med post.' }
    const log = existing ?? await createCommunicationLog({ companyId: scope.companyId, customerId: row.customerId, eventKey: 'production_specification', templateKey: null, recipientEmail: email, senderEmail: sender.senderEmail,
      replyToEmail: sender.replyTo ?? null, subject, senderMode: sender.mode, fromName: sender.fromName ?? null, domainVerifiedAt: sender.domainVerifiedAt ?? null, status: 'queued', createdBy: scope.actorUserId, idempotencyKey,
      metadata: { invoice_id: row.invoiceId, item_id: itemId } })
    await enqueueTenantEmail({ companyId: scope.companyId, customerId: row.customerId, communicationLogId: log.id, to: email, from: sender.from, replyTo: sender.replyTo ?? null, subject, html, text,
      emailType: 'production_specification', brandingSnapshot: { sender_mode: sender.mode, sender_email: sender.senderEmail, from_name: sender.fromName ?? null } })
    return queued(log.id)
  })
}
