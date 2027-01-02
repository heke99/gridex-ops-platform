import 'server-only'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { deliveryOutcome, type SignatureRequestDelivery, type TransportStatus } from '@/lib/customer-contracts/signatureDelivery'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { readAllRows, readByIds } from '@/lib/db/completeRead'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'

type Contract = {
  id: string; company_id: string; customer_id: string; status: string; signed_at: string | null
  created_at: string; updated_at: string
}
type Request = {
  id: string; customer_contract_id: string; customer_id: string; expires_at: string; created_at: string
}
type Log = TransportStatus & { id: string; customer_id: string; contract_id: string; signature_request_id: string }
type Letter = TransportStatus & { customer_id: string; communication_log_id: string }

export const canReadSignatureCases = (scope: CaseSourceScope) => scope.isPlatformAdmin || Boolean(scope.companyId
  && canOpenCustomerDetail([...scope.permissions]) && scope.permissions.some(p => p === 'contracts.read' || p === 'contracts.write'))

function signingStep(status: string, request: Request | undefined, delivery: SignatureRequestDelivery | undefined):
  Pick<CaseSourceRow, 'tab' | 'status' | 'who' | 'step'> {
  const check = (status: string, step: string) => ({ tab: 'atgard' as const, status, step, who: 'Handläggare' as const })
  if (status === 'signature_failed') return check('Underskriften misslyckades', 'Kontrollera avtalet och det senaste utskicket innan du går vidare.')
  if (!request) return status === 'draft'
    ? check('Avtalsutkast', 'Kontrollera villkoren, anläggningen och kundens e-postadress inför underskrift.')
    : check('Giltig länk saknas', 'Kontrollera signeringshistoriken innan du skickar en ny länk.')
  if (Date.parse(request.expires_at) <= Date.now()) {
    return check('Signeringslänken har gått ut', 'Kontrollera signeringshistoriken och att erbjudandet fortfarande gäller. Skicka ingen ny länk vid oklart utskick.')
  }
  if (delivery === 'awaiting_approval') return {
    tab: 'atgard', status: 'Första mejlet väntar på godkännande', who: 'Bolagsägaren',
    step: 'Granska mottagaren och godkänn det första mejlet under Byten och flyttar.',
  }
  if (delivery === 'sent' || delivery === 'delivered') return {
    tab: 'vantar', status: delivery === 'sent' ? 'Signeringslänken är skickad' : 'Signeringslänken är levererad',
    who: 'Kunden', step: 'Kunden ska läsa och skriva under avtalet innan länken går ut.',
  }
  if (delivery === 'queued' || delivery === 'processing') return {
    tab: 'pagar', status: 'Signeringslänken ligger i kön', who: 'Systemet', step: 'Systemet hanterar utskicket. Invänta besked.',
  }
  if (delivery === 'failed' || delivery === 'cancelled' || delivery === 'blocked') {
    return check('Utskicket stoppades', 'Kontrollera mottagaren och orsaken i signeringshistoriken innan du går vidare.')
  }
  return check('Utskicket är obekräftat', 'Kontrollera signeringshistoriken med driftansvarig. Skicka ingen ny länk under tiden.')
}

// Börja med handläggarens egna radregler. Läs enbart kvitton för dessa avtal,
// i grupper per bolag. Länkar, mottagare och meddelandetexter läses aldrig.
export async function signatureCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  if (!canReadSignatureCases(scope)) return []
  const client = await createSupabaseServerClient()
  const contracts = await readAllRows<Contract>((from, to) => {
    let q = client.from('customer_contracts').select('id,company_id,customer_id,status,signed_at,created_at,updated_at')
      // Ett sparat utkast utan utskick hör till den valda kunden, precis som fakturautkast.
      .in('status', scope.customerId ? ['draft', 'pending_signature', 'signature_failed'] : ['pending_signature', 'signature_failed']).is('signed_at', null)
    if (scope.companyId) q = q.eq('company_id', scope.companyId)
    if (scope.customerId) q = q.eq('customer_id', scope.customerId)
    return q.order('id').range(from, to)
  })
  if (!contracts.length) return []
  const hidden = await protectedCustomerIds(scope.companyId)
  const visible = contracts.filter(c => !c.signed_at && c.customer_id && !hidden.has(c.customer_id)
    && (!scope.companyId || c.company_id === scope.companyId) && (!scope.customerId || c.customer_id === scope.customerId))
  const rows: CaseSourceRow[] = []
  for (const [companyId, own] of Map.groupBy(visible, c => c.company_id)) {
    const requests = await readByIds<Request>(own.map(c => c.id), (ids, from, to) =>
      tenantSelect(companyId, 'customer_contract_signature_requests', 'id,customer_id,customer_contract_id,expires_at,created_at')
        .in('customer_contract_id', ids).is('used_at', null).is('revoked_at', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to))
    const grouped = Map.groupBy(requests, r => r.customer_contract_id)
    const current = own.map(c => ({ c, request: grouped.get(c.id)?.find(r => r.customer_id === c.customer_id) }))
    const logs = await readByIds<Log>(current.flatMap(({ request }) => request ? [request.id] : []), (ids, from, to) =>
      tenantSelect(companyId, 'communication_logs', 'id,customer_id,contract_id,status,provider_message_id,sent_at,delivered_at,bounced_at,failed_at,complained_at,signature_request_id:metadata->>signature_request_id')
        .eq('event_key', 'contract.signature_requested').in('metadata->>signature_request_id', ids).order('id').range(from, to))
    const letters = await readByIds<Letter>(logs.map(l => l.id), (ids, from, to) =>
      tenantSelect(companyId, 'tenant_email_outbox', 'id,customer_id,communication_log_id,status,provider_message_id,sent_at,blocked_reason')
        .eq('email_type', 'contract.signature_requested').in('communication_log_id', ids).order('id').range(from, to))
    const byRequest = Map.groupBy(logs, l => l.signature_request_id)
    const byLog = Map.groupBy(letters, l => l.communication_log_id)
    for (const { c, request } of current) {
      const matches = request && byRequest.get(request.id)
      const log = matches?.length === 1 ? matches[0] : undefined
      const queue = log && byLog.get(log.id)
      const delivery = log && log.customer_id === c.customer_id && log.contract_id === c.id &&
        (!queue || (queue.length === 1 && queue[0].customer_id === c.customer_id)) ? deliveryOutcome(log, queue?.[0]) : undefined
      rows.push({
        id: c.id, type: 'kundkontakt', companyId, customerId: c.customer_id, gridOwnerId: null, title: 'Underskrift av avtal',
        ...signingStep(c.status, request, delivery), dueAt: request?.expires_at ?? null, reason: null,
        createdAt: c.created_at, updatedAt: request && Date.parse(request.created_at) > Date.parse(c.updated_at) ? request.created_at : c.updated_at,
        resolvedAt: null, href: `/admin/customers/${c.customer_id}/contracts/${c.id}/signature`,
      })
    }
  }
  return rows
}
