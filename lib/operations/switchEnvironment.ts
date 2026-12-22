import { resolveOutboundRuntimeEnvironment } from '@/lib/ediel/flows/shared'
import { getProductionSendApprovalBlocker } from '@/lib/ediel/productionSendApproval'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'

export type SwitchEnvironmentBlocker = { code: string; message: string; source: 'route_readiness' }
export type SwitchEnvironmentDecision =
  | { ok: true; environment: EdielEnvironment }
  | { ok: false; blockers: SwitchEnvironmentBlocker[] }

const NOT_SENT = 'Inget har skickats till nätägaren.'

function blocked(code: string, message: string): SwitchEnvironmentDecision {
  return { ok: false, blockers: [{ code, message: `${message} ${NOT_SENT}`, source: 'route_readiness' }] }
}

function activationBlocker(reason: string): SwitchEnvironmentDecision {
  if (reason === 'first_live_send_approval_required') {
    return blocked('production_send_locked', 'Den första skarpa sändningen är inte godkänd för bolaget. Godkänn den under Starta bolag i drift.')
  }
  if (reason === 'canonical_production_not_live:paused' || reason === 'canonical_production_not_live:blocked') {
    return blocked('production_not_activated', 'Bolagets skarpa Ediel-trafik är pausad eller spärrad. Åtgärda det under Starta bolag i drift.')
  }
  return blocked('production_not_activated', 'Bolaget är inte aktiverat för skarp Ediel-trafik. Slutför aktiveringen under Starta bolag i drift.')
}

/**
 * The one place that decides in which Ediel environment a customer's switch is
 * checked and sent. A customer's switch is sent in production, and only when the
 * company is live, its first live send is approved, the canonical go-live
 * decision allows it and a selected route is a production route. Otherwise it
 * stops: it never falls back to a test message. The test environment is used
 * only when the server-side caller asks for it by name.
 */
export async function resolveSwitchEnvironment(input: {
  companyId: string
  communicationRouteId?: string | null
  requested?: EdielEnvironment | null
}): Promise<SwitchEnvironmentDecision> {
  if (input.communicationRouteId) {
    const wanted = input.requested ?? 'production'
    let route: EdielEnvironment
    try {
      route = await resolveOutboundRuntimeEnvironment({ companyId: input.companyId, preferredRouteId: input.communicationRouteId })
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('environment_not_resolved')) throw error
      return blocked('environment_not_resolved', 'Den valda Ediel-vägen är inte aktiv eller har motstridiga uppgifter. Välj en annan väg eller rätta den under Ediel-vägar.')
    }
    if (route !== wanted) {
      return blocked('environment_mismatch', wanted === 'production'
        ? 'Den valda Ediel-vägen är en testväg. Kundens byte kan bara skickas på en skarp väg.'
        : 'Den valda Ediel-vägen är en skarp väg, men meddelandet gäller testmiljön.')
    }
  }
  if (input.requested === 'test') return { ok: true, environment: 'test' }

  const approval = await getProductionSendApprovalBlocker({ companyId: input.companyId, environment: 'production' })
  if (approval) return activationBlocker(approval)
  const decision = await getTenantOperationDecision(input.companyId, 'ediel.production.send')
  if (!decision.allowed) {
    return blocked('production_not_activated', 'Bolaget uppfyller inte alla krav för skarp Ediel-trafik. Se vad som återstår under Starta bolag i drift.')
  }
  return { ok: true, environment: 'production' }
}
