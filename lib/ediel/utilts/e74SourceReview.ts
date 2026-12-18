import { isEvidenceUuid } from './durableSourceDiscovery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { parseSourceReceiptInstant } from './receivedSourceInventory'
import { e74Format203, buildE74Request, parseE74, type E74RequestInput, type E74TransactionInput } from './e74Request'
import { e74ProductFacts } from './e74ProductCombinations'

const decisionKeys = [
  'legalEdielId', 'networkEdielId', 'mandateId', 'agreementId', 'routeId', 'certificateId',
  'seriesId', 'documentId', 'transactionId',
] as const

type Scope = Readonly<Record<typeof decisionKeys[number], string> & {
  companyId: string
  environment: E74RequestInput['environment']
  now: Date
}>

/**
 * One independently resolved snapshot. Its validity is the intersection of the
 * mandate, address, certificate and agreement decision windows. Rights refer
 * to exactly this network, product, period, area and set of market parties.
 * These are comparison inputs, never credentials or client authorizations.
 */
export type E74Source = Readonly<Omit<Scope, 'now'> & Pick<E74RequestInput,
  'transportSender' | 'transportReceiver' | 'interchangeReference' | 'messageReference' |
  'createdAt' | 'requestedType' | 'phase'> & {
  senderSubAddress: string | null
  receiverSubAddress: string | null
  networkRole: string
  mandateRole: string
  series: Omit<E74TransactionInput, 'transactionId'>
  validFrom: Date
  validUntil: Date
  queryRight: boolean
  receiveRight: boolean
  uniqueDocument: boolean
  uniqueTransaction: boolean
  routeVerified: boolean
  seriesVerified: boolean
}>

const result = (matches: boolean) => ({ matches, canSend: false, grantsAccess: false } as const)
const normalized = (s: unknown) => typeof s === 'string' && s.length > 0 && s.trim() === s
const instant = (d: Date) => d instanceof Date && Number.isFinite(d.getTime())

/**
 * Offline comparison of a single canonical DDQ share draft. Includes the full
 * envelope because parseE74 alone does not establish message cardinality.
 * No general EDIFACT acceptance decision, allocation of IDs or AV08 activation.
 */
export function reviewE74Source(scope: Scope, source: E74Source | null, payload: string) {
  if (!source || !source.series || !normalized(scope.companyId) || source.companyId !== scope.companyId ||
    !['test', 'production'].includes(scope.environment) || source.environment !== scope.environment ||
    !decisionKeys.every(key => normalized(scope[key]) && scope[key] === source[key]) ||
    source.networkRole !== 'DEA' || source.mandateRole !== 'DDQ' ||
    source.queryRight !== true || source.receiveRight !== true || source.routeVerified !== true ||
    source.seriesVerified !== true || source.uniqueDocument !== true || source.uniqueTransaction !== true) return result(false)

  const { series, validFrom, validUntil, createdAt } = source
  const product = e74ProductFacts(series.product)
  if (![validFrom, validUntil, createdAt, scope.now, series.periodStart, series.periodEnd].every(instant) ||
    !(validFrom <= createdAt && createdAt <= scope.now && scope.now < validUntil) ||
    series.periodStart.getTime() % 60000 !== 0 || series.periodEnd.getTime() % 60000 !== 0 ||
    product?.kind !== 'S' || !product.identityFields.includes('510') ||
    (product.identityFields.includes('262') ? !normalized(series.balanceResponsible) : series.balanceResponsible != null) ||
    series.supplier !== source.legalEdielId || series.gridAreaOut != null || series.gridAreaIn != null ||
    !['E17', 'E18'].includes(series.installationType)) return result(false)

  if (![series.gridArea, source.transportSender, source.transportReceiver,
    source.interchangeReference, source.messageReference].every(normalized) ||
    ![source.senderSubAddress, source.receiverSubAddress].every(s => s === null || normalized(s))) {
    return result(false)
  }
  try {
    const expected = buildE74Request({
      senderRole: 'DDQ', receiverRole: 'DEA', requestedType: source.requestedType, phase: source.phase,
      bilateralBasis: { verified: true, agreementId: source.agreementId },
      legalSenderEdielId: source.legalEdielId, legalReceiverEdielId: source.networkEdielId,
      transportSender: source.transportSender, transportReceiver: source.transportReceiver,
      senderSubAddress: source.senderSubAddress, receiverSubAddress: source.receiverSubAddress,
      interchangeReference: source.interchangeReference, messageReference: source.messageReference,
      documentId: source.documentId, createdAt, now: scope.now, environment: scope.environment,
      transactions: [{ ...series, transactionId: source.transactionId }],
    })
    if (payload !== expected.payload) return result(false)
    const parsed = parseE74(payload)
    return result(parsed.transactions.length === 1 && parsed.transactions[0].transactionId === source.transactionId &&
      parsed.documentId === source.documentId && parsed.subordinateRole === 'DDQ')
  } catch {
    return result(false)
  }
}

type SenderSelection = Omit<Scope, 'now'> & Readonly<{
  actorUserId: string
  legalActorId: string
  transportActorId: string
  transportRelationId: string | null
}>

/** Server-side F207 comparison for the selected DDQ account. The transport
 * relationship has its own identifier, independent of the series mandate.
 * Current registry reads do not qualify historical facts, DEA, series rights,
 * ID allocation or AV08. No send, persistence or access grant. */
export async function reviewE74TenantSender(selection: SenderSelection, source: E74Source | null, payload: string) {
  return result(await senderValidity(selection, source, payload) !== null)
}

async function senderValidity(selection: SenderSelection, source: E74Source | null, payload: string) {
  try {
    const scope = { ...selection, now: new Date() }
    const candidate = structuredClone(source)
    if (!candidate || !reviewE74Source(scope, candidate, payload).matches) return null
    const { companyId, environment, actorUserId } = scope
    const { assertEdielTenantActor } = await import('@/lib/ediel/services/authorization')
    await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
    const { resolveCanonicalTenantEdielIdentityWithEvidence, EDIEL_TRANSPORT_AGENT_RELATION_TYPE } = await import('@/lib/ediel/tenant/tenantEdielIdentity')
    const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence({
      companyId, environment, asOf: scope.now.toISOString(), requireExactCounts: true,
    })
    if (evidence.completeness !== 'exact_count' || identity.companyId !== companyId || identity.environment !== environment ||
      identity.legalActorId !== scope.legalActorId || identity.legalEdielId !== scope.legalEdielId ||
      !identity.roleCodes.includes('electricity_supplier') || identity.transportActorId !== scope.transportActorId ||
      identity.transportEdielId !== candidate.transportSender || identity.transportRelationId !== scope.transportRelationId) {
      return null
    }
    const { createIdentityEvaluation } = await import('@/lib/ediel/tenant/tenantEdielIdentityEvidence')
    const at = createIdentityEvaluation(evidence.evaluatedAt, true, true)
    let mandate: Record<string, unknown> | null = null
    if (identity.representedByTransportAgent) {
      // Identity evidence omits the agreement dates. Check the selected relation
      // explicitly before accepting it as current sender evidence.
      if (!identity.transportRelationId) return null
      const { supabaseService } = await import('@/lib/supabase/service')
      const { data: relation, error } = await supabaseService.from('tenant_counterparty_relations')
        .select('valid_from,valid_to,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on,mandate_roles')
        .eq('company_id', companyId).eq('environment', environment).eq('id', identity.transportRelationId)
        .eq('counterparty_actor_id', identity.transportActorId).eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION_TYPE)
        .eq('is_enabled', true).maybeSingle()
      const today = stockholmDateForInstant(scope.now)
      if (error || !relation || !at.active(relation) || !normalized(relation.edi_agreement_reference) ||
        !Array.isArray(relation.mandate_roles) || !relation.mandate_roles.some((role: unknown) =>
          typeof role === 'string' && role.toLowerCase() === 'electricity_supplier') ||
        ![relation.edi_agreement_signed_on, relation.svk_approved_on].every(day =>
          typeof day === 'string' && day <= today && parseSourceReceiptInstant(day + 'T00:00:00Z') !== null)) return null
      mandate = structuredClone(relation)
      const active = evidence.records.transportIdentifiers.filter(row => at.active(row, true))
      if (active.length !== 1 || active[0].is_verified !== true ||
        active[0].identifier_value !== identity.transportEdielId) return null
    }
    // These are independent reads. Reject a validity transition in either
    // direction, including a second identifier becoming active during I/O.
    const stillCurrent = (now: Date) => {
      const current = createIdentityEvaluation(now.toISOString(), true, true)
      return now >= scope.now && reviewE74Source({ ...scope, now }, candidate, payload).matches
        && (!mandate || current.active(mandate))
        && Object.entries(evidence.records).every(([key, rows]) => {
          const dates = key === 'transportIdentifiers'
          return rows.every(row => at.active(row, dates) === current.active(row, dates))
        })
    }
    return stillCurrent(new Date()) ? stillCurrent : null
  } catch {
    return null
  }
}

// Compare F208 against the independently selected network registry artifact.
// The grid owner identity alone cannot establish DEA for an aggregate or enable AV08.
export async function reviewE74RegisteredParties(selection: SenderSelection & Readonly<{
  artifactId: string, networkActorId: string, sourceHash: string, claimsHash: string
}>, source: E74Source | null, payload: string) {
  return result(await registryExpiry(selection, source, payload) !== null)
}

async function registryExpiry(selection: SenderSelection & Readonly<{
  artifactId: string, networkActorId: string, sourceHash: string, claimsHash: string
}>, source: E74Source | null, payload: string) {
  try {
    const scope = { ...selection }
    const candidate = structuredClone(source)
    const { companyId, actorUserId, artifactId, networkActorId, sourceHash, claimsHash } = scope
    if (!candidate || !isEvidenceUuid(artifactId) || !isEvidenceUuid(networkActorId) ||
      ![sourceHash, claimsHash].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) return null
    const senderCurrent = await senderValidity(scope, candidate, payload)
    if (!senderCurrent) return null

    const { readNetworkRegistrySourceArtifact } = await import('@/lib/ediel/production/networkRegistrySource')
    const row = await readNetworkRegistrySourceArtifact({ companyId, actorUserId, artifactId })
    const from = parseSourceReceiptInstant(row.validFrom)
    const until = parseSourceReceiptInstant(row.validUntil)
    const created = parseSourceReceiptInstant(candidate.createdAt.toISOString())
    const now = new Date()
    const checked = parseSourceReceiptInstant(now.toISOString())
    return row.status === 'authorized' && row.missing.length === 0 && row.environment === scope.environment &&
      row.networkActorId === networkActorId && row.networkEdielId === scope.networkEdielId &&
      row.sourceHash === sourceHash && row.claimsHash === claimsHash &&
      from !== null && until !== null && created !== null && checked !== null && from <= created && checked < until &&
      senderCurrent(now) ? { until, senderCurrent } : null
  } catch {
    return null
  }
}

// Current platform catalog only. Never infer past ownership from an undated
// start or a tenant owner_code. This does not establish DEA or series rights.
export async function reviewE74AreaOwner(selection: Parameters<typeof reviewE74RegisteredParties>[0],
  source: E74Source | null, payload: string) {
  return result(await ownerRegistryExpiry(selection, source, payload) !== null)
}

async function ownerRegistryExpiry(selection: Parameters<typeof reviewE74RegisteredParties>[0],
  source: E74Source | null, payload: string) {
  try {
    const scope = { ...selection }
    const candidate = structuredClone(source)
    if (!candidate) return null
    const registry = await registryExpiry(scope, candidate, payload)
    if (registry === null) return null
    const { gridArea, periodStart, periodEnd } = candidate.series
    if (!gridArea) return null
    // E74 uses UTC+1 throughout. Registry dates are inclusive, the series end is exclusive.
    const first = e74Format203(periodStart).slice(0, 8)
    const last = e74Format203(new Date(periodEnd.getTime() - 60000)).slice(0, 8)
    const { tenantDb } = await import('@/lib/supabase/tenantDb')
    // Only these two platform_shared catalogs lack company_id. The tenant's
    // authorized registry evidence above binds the actor and Ediel ID checked below.
    const db = tenantDb(scope.companyId)
    const { data: area, error } = await db.unscoped().from('platform_grid_areas')
      .select('grid_owner_id,valid_from,valid_to').eq('grid_area_code', gridArea).eq('is_active', true).maybeSingle()
    const day = (value: unknown): value is string => typeof value === 'string' &&
      parseSourceReceiptInstant(value + 'T00:00:00Z') !== null
    if (error || !area || !isEvidenceUuid(area.grid_owner_id) || !day(area.valid_from) ||
      area.valid_from.replaceAll('-', '') > first || (area.valid_to !== null &&
        (!day(area.valid_to) || area.valid_to.replaceAll('-', '') < last))) return null
    const owner = await db.unscoped().from('platform_grid_owners')
      .select('market_actor_id,ediel_id').eq('id', area.grid_owner_id).eq('is_active', true).maybeSingle()
    const now = new Date()
    const checked = parseSourceReceiptInstant(now.toISOString())
    return checked !== null && checked < registry.until && !owner.error && owner.data?.market_actor_id === scope.networkActorId &&
      owner.data.ediel_id === scope.networkEdielId && registry.senderCurrent(now) ? registry : null
  } catch {
    return null
  }
}

// AV08 remains inactive. Compare one explicit internal terms shape only.
// A capability label, ordinary receipt right or arbitrary JSON is insufficient.
// This does not verify signatures, establish historical rights or permit dispatch.
export async function reviewE74AgreementTerms(selection: Parameters<typeof reviewE74AreaOwner>[0] &
  Readonly<{ agreementRowId: string, sourceReference: string }>, source: E74Source | null, payload: string) {
  try {
    const scope = { ...selection }
    const candidate = structuredClone(source)
    if (!candidate || !isEvidenceUuid(scope.agreementRowId) || !normalized(scope.sourceReference)) return result(false)
    const registry = await ownerRegistryExpiry(scope, candidate, payload)
    if (registry === null) return result(false)

    const { supabaseService } = await import('@/lib/supabase/service')
    const { utiltsBilateralKapabilitet } = await import('./bilateralaAvtal')
    const { isDeepStrictEqual } = await import('node:util')
    const { data, error } = await supabaseService.from('tenant_bilateral_agreements')
      .select('source_reference,valid_from,valid_to,terms')
      .eq('company_id', scope.companyId).eq('environment', scope.environment)
      .eq('counterparty_actor_id', scope.networkActorId).eq('id', scope.agreementRowId)
      .eq('capability_code', utiltsBilateralKapabilitet('E74')).eq('is_enabled', true).maybeSingle()
    if (error || !data || data.source_reference !== scope.sourceReference) return result(false)
    const now = new Date()
    const from = parseSourceReceiptInstant(data.valid_from)
    const until = parseSourceReceiptInstant(data.valid_to)
    const created = parseSourceReceiptInstant(candidate.createdAt.toISOString())
    const checked = parseSourceReceiptInstant(now.toISOString())
    if (from === null || created === null || checked === null || checked >= registry.until || !registry.senderCurrent(now) || from > created ||
      (data.valid_to !== null && (until === null || checked >= until))) return result(false)
    const { agreementId, mandateId, seriesId, legalEdielId, networkEdielId } = scope
    const { requestedType, phase, series } = candidate
    if (Object.keys(series).some(key => !['product', 'reason', 'gridArea', 'balanceResponsible', 'supplier',
      'installationType', 'periodStart', 'periodEnd'].includes(key))) return result(false)
    return result(isDeepStrictEqual(data.terms, {
      agreementId, mandateId, seriesId, legalEdielId, networkEdielId, senderRole: 'DDQ', receiverRole: 'DEA',
      requestedType, phase, queryRight: true, receiveRight: true,
      series: { ...series, periodStart: series.periodStart.toISOString(), periodEnd: series.periodEnd.toISOString() },
    }))
  } catch {
    return result(false)
  }
}
