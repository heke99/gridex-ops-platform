import { AutomationAlreadyRunningError, withAutomationLock } from '@/lib/automation/locks'
import { findOpenOutboundBySource } from '@/lib/cis/db'
import { heldBasisMessage, heldBasisText } from '@/lib/ediel/production/registeredBasisText'
import { supabaseService } from '@/lib/supabase/service'
import { readSupplierSwitchDispatchReceipt } from './businessActions/supplierSwitchDispatchReceipt'
import { reviseExpiredSwitchStart } from './retrySwitchStart'
import { isNormalSwitchRequest, switchPreparation } from './switchRequestReadiness'
import type { SupplierSwitchRequestRow } from './types'

const leaseSeconds = 300

export function isQueuedNormalSwitch(request: SupplierSwitchRequestRow) {
  return isNormalSwitchRequest(request) && (request.status === 'queued' || request.status === 'prepared')
}

function review(code: string, message: string, originalContractId?: string, sourceReasonCode?: string) {
  return { kind: 'review' as const, code, message, originalContractId, sourceReasonCode }
}

/**
 * Serialize initial preparation across workers and customer actions. The lease
 * is only a single-writer guard. The original intent, unique indexes, durable
 * dispatch receipt and transactional enqueue remain the delivery authority.
 */
export async function prepareQueuedSwitch<T>(
  selected: SupplierSwitchRequestRow,
  actorUserId: string,
  run: (request: SupplierSwitchRequestRow) => Promise<T>,
) {
  const companyId = selected.company_id
  const contractId = selected.contract_id ?? selected.customer_contract_id
  const changed = () => review('supplier_switch_reconcile_changed', 'Bytets uppgifter har ändrats. Öppna ärendet och kontrollera uppgifterna på nytt.')
  if (!companyId || !contractId || !isQueuedNormalSwitch(selected)) return changed()

  async function current() {
    const { data, error } = await supabaseService.from('supplier_switch_requests')
      .select('*').eq('company_id', companyId).eq('id', selected.id).eq('customer_id', selected.customer_id)
      .eq('site_id', selected.site_id).eq('metering_point_id', selected.metering_point_id).maybeSingle()
    if (error) throw error
    const row = data as SupplierSwitchRequestRow | null
    if (!row || !isNormalSwitchRequest(row) || (row.customer_site_id != null && row.customer_site_id !== selected.site_id)
      || (row.contract_id ?? row.customer_contract_id) !== contractId
      || (row.customer_contract_id != null && row.customer_contract_id !== contractId)) return null
    return row
  }

  try {
    return await withAutomationLock({
      companyId, lockKey: `supplier-switch:${companyId}:${selected.id}`, ttlSeconds: leaseSeconds,
      async run() {
        let request = await current()
        if (!request) return changed()
        const outbound = await findOpenOutboundBySource({
          sourceType: 'supplier_switch_request', sourceId: selected.id, requestType: 'supplier_switch',
        })
        const linked = await supabaseService.from('ediel_messages').select('id')
          .eq('company_id', companyId).eq('switch_request_id', selected.id)
          .eq('direction', 'outbound').eq('message_family', 'PRODAT').eq('message_code', 'Z03').limit(1)
        if (linked.error) throw linked.error
        const state = switchPreparation(request, outbound, Boolean(linked.data?.length))
        if (state.hasMessage) {
          const receipt = await readSupplierSwitchDispatchReceipt({
            companyId, actorUserId, switchRequestId: selected.id,
            customerId: selected.customer_id, siteId: selected.site_id, meteringPointId: selected.metering_point_id,
          })
          if (!receipt) return unconfirmedPreparation()
          return { kind: 'confirmed' as const, receipt, outboundRequestId: outbound?.id ?? null }
        }
        if (!state.initial) return changed()
        if (outbound && (outbound.operation_id !== request.id ||
          !['test', 'production'].includes(String(outbound.payload?.environment)))) {
          return review('switch_outbound_owned_operation_required',
            'Befintlig köpost saknar verifierad koppling till bytet eller miljön. Be plattformsansvarig kontrollera köposten.')
        }
        // 14.4 locks the signed contract and request, preserves a specific
        // date, and refuses revisions when a message or submission exists.
        if (await reviseExpiredSwitchStart(supabaseService, request)) {
          request = await current()
          if (!request || !switchPreparation(request, outbound).initial) return changed()
        }
        return { kind: 'prepared' as const, value: await run(request) }
      },
    })
  } catch (error) {
    if (error instanceof AutomationAlreadyRunningError) {
      // Each claim consumes one attempt. Reclaim after the lease rather
      // than exhausting a job's attempts while a lost lease is still live.
      return { kind: 'busy' as const, code: error.code,
        retryAfter: new Date(Date.now() + (leaseSeconds + 1) * 1000).toISOString(),
        message: 'Bytet förbereds redan. Uppdatera ärendet om en stund.' }
    }
    if (error instanceof Error && error.message === 'supplier_switch_queue_commit_unconfirmed') {
      return unconfirmedPreparation()
    }
    if (error instanceof Error && !('code' in error)) {
      // The invoicee is corrected on the switch. Leave the archived contract intact.
      // Only accept the exact local preflight diagnostic, never a transport error.
      const invoicee = /^prodat_invoicee_held:(contract_billing_address_incomplete|contract_billing_address_too_long|contract_invoicee_identity_missing|invoicee_id_is_customers|invoicee_name_too_long|invoicee_not_sendable) /.exec(error.message)
      if (invoicee && error.message === heldBasisMessage('prodat_invoicee_held', [invoicee[1]])) {
        const reason = heldBasisText(error.message)
        if (reason) return review('prodat_invoicee_held', reason)
      }
      // Only a single, exact company-register diagnostic belongs in this review.
      // Contract scope, point identity and unknown source failures must still throw.
      if (error.message.startsWith('prodat_new_agreement_brp_held:')) {
        const source = [
          'registered_brp_missing', 'registered_brp_conflict', 'registered_brp_not_approved',
          'registered_brp_revoked', 'registered_brp_outside_period', 'registered_brp_wrong_grid_area',
          'registered_brp_wrong_direction', 'registered_brp_wrong_grid_owner', 'registered_brp_market_registry_changed',
        ].find(code => error.message === heldBasisMessage('prodat_new_agreement_brp_held', [code]))
        const reason = source && heldBasisText(error.message)
        if (reason) return review('prodat_new_agreement_brp_held', reason, undefined, source)
      }
      const match = /^(customer_masterdata_source_held|prodat_new_agreement_requested_method_held):/.exec(error.message)
      const message = match && heldBasisText(error.message)
      if (match && message) return review(match[1], message, contractId)
    }
    throw error
  }
}

function unconfirmedPreparation() {
  return review('supplier_switch_queue_commit_unconfirmed',
    'Tidigare förberedelse saknar bekräftad köpost. Be plattformsansvarig kontrollera bytet och meddelandet innan du fortsätter.')
}
