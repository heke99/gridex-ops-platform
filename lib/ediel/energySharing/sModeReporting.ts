// D43.1, V.D18: rapporteringens slut (fält 321) och syfte (fält 323) i en egen Z13S avgörs av samma granskade
// underlag som för Z13V. Underlaget läses ur databasen både när meddelandet byggs och när det sänds.
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { copyReportingExpected, copyReportingSelection, type ExpectedContext } from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import { buildServiceReportingContext } from '@/lib/ediel/services/reporting'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { defaultSModeOutboxDeps, type SModeRpc } from './sMode'

export type SModeRoute = Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
export type SModeRequestRecord = { id: string, case_id: string, customer_id: string, status: string, prepared_by: string, reference: string, agreement: string, outbox_message_id: string | null }
export type SModeRequestSource = { status: 'authorized', basis: Omit<ServicePermissionOriginBasis, 'permissionId' | 'permissionStateVersion'>, fields: Record<string, string>, request: SModeRequestRecord }

export const sModeRouteProfileId = (route: SModeRoute): string => {
  const id = (route.routeRuntime as { route_profile_id?: unknown } | null | undefined)?.route_profile_id
  if (typeof id !== 'string' || !id) throw new Error('energy_sharing_route_required')
  return id
}

/** Begäran har inget eget tillstånd förrän nätföretaget har svarat. Begärans id håller därför ihop underlaget. */
export function buildSModeReportingContext(source: SModeRequestSource, route: SModeRoute, evaluationUtcMs: number): ExpectedContext {
  const { request } = source
  const basis: ServicePermissionOriginBasis = { ...source.basis, permissionId: request.id, permissionStateVersion: 1 }
  const built = buildServiceReportingContext(basis, { id: request.id, transactionReference: request.reference,
    payload: { authorizationReference: request.agreement }, routeProfileId: sModeRouteProfileId(route) } as Parameters<typeof buildServiceReportingContext>[1], route, request.prepared_by, evaluationUtcMs)
  return copyReportingExpected({ ...built, objects: built.objects.map(object => ({ ...object, expectedReason: 'S19' })) })
}

/** Vid sändning: underlaget ska fortfarande gälla och vara exakt det som meddelandet byggdes med. */
export async function loadSModeReportingContext(message: EdielMessageRow, rpc?: SModeRpc): Promise<ExpectedContext> {
  if (!message.company_id || message.direction !== 'outbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z13') throw new Error('energy_sharing_request_changed')
  const { data, error } = await (rpc ?? (await defaultSModeOutboxDeps()).rpc)('gridex_energy_sharing_z13s_message_source_v1', { p_company_id: message.company_id, p_message_id: message.id })
  if (error) throw new Error(error.message)
  const source = data as SModeRequestSource | { status: 'held', missing: string[] }
  if (source.status !== 'authorized') throw new Error(`energy_sharing_request_held:${source.missing.join(',')}`)
  if (source.request.id !== message.parsed_payload?.sModeRequestId || source.basis.environment !== message.environment) throw new Error('energy_sharing_request_changed')
  const route = await resolveCanonicalOutboundContext({ requestType: 'metering_access', companyId: message.company_id, environment: source.basis.environment,
    preferredRouteId: message.communication_route_id, receiverEdielId: source.basis.legalReceiverId, applicationReference: message.application_reference })
  const expected = buildSModeReportingContext(source, route, Date.now())
  const stored = copyReportingSelection((message.parsed_payload?.prodatEngine as { registerEvidence?: { facts?: { reportingPermission?: unknown } } } | undefined)?.registerEvidence?.facts?.reportingPermission)
  if (JSON.stringify(stored.source) !== JSON.stringify(expected.source) || JSON.stringify(stored.objects) !== JSON.stringify(expected.objects)) throw new Error('energy_sharing_request_changed')
  return expected
}
