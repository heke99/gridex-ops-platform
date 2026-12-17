import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'
import { transportAgentAgreementGaps } from './transportAgentAgreement'
import { createIdentityEvaluation, identityRows, type IdentityEvaluation, type TenantIdentityEvidence } from './tenantEdielIdentityEvidence'

export const EDIEL_TRANSPORT_AGENT_RELATION_TYPE = 'ediel_transport_agent' as const

export type CanonicalTenantEdielIdentity = {
  companyId: string
  environment: 'test' | 'production'
  legalActorId: string
  legalEdielId: string
  transportActorId: string
  transportEdielId: string
  roleCodes: string[]
  representedByTransportAgent: boolean
  transportRelationId: string | null
}

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

function unique(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.map(clean).filter((value): value is string => Boolean(value))))
}

function activeAtNow<T extends { valid_from?: string | null; valid_to?: string | null }>(row: T, now = Date.now()): boolean {
  const from = row.valid_from ? new Date(row.valid_from).getTime() : Number.NEGATIVE_INFINITY
  const to = row.valid_to ? new Date(row.valid_to).getTime() : Number.POSITIVE_INFINITY
  return !Number.isNaN(from) && !Number.isNaN(to) && from <= now && to > now
}

async function activeTenantEdielProfile(companyId: string, environment: 'test' | 'production', evaluation: IdentityEvaluation): Promise<boolean> {
  let query = supabaseService
    .from('tenant_ediel_profiles')
    .select('id,company_id,environment,market,is_enabled,valid_from,valid_to', evaluation.exactCounts ? {count:'exact'} : undefined)
    .eq('company_id', companyId)
    .eq('environment', environment)
    .eq('market', 'electricity')
    .eq('is_enabled', true)

  if (evaluation.exactCounts) query = query.limit(8193).abortSignal(AbortSignal.timeout(2000))
  const {data, error, count} = await query
  if (error) throw error
  const rows = identityRows(data, evaluation, 'profiles', {company_id:companyId,environment,market:'electricity',is_enabled:true}, count)
  // Evidence must validate every observed interval, regardless of row order.
  // Keep the legacy short-circuit behavior for existing plain callers.
  return evaluation.collect || evaluation.explicit
    ? rows.filter(row => evaluation.active(row)).length > 0
    : rows.some(row => evaluation.active(row))
}

async function legalActorIdentifiers(companyId: string, environment: 'test' | 'production', evaluation: IdentityEvaluation) {
  let query = supabaseService
    .from('tenant_actor_identifiers')
    .select('id,company_id,environment,actor_id,identifier_type,identifier_value,qualifier,subaddress,valid_from,valid_to', evaluation.exactCounts ? {count:'exact'} : undefined)
    .eq('company_id', companyId)
    .eq('environment', environment)
    .eq('identifier_type', 'EdielId')

  if (evaluation.exactCounts) query = query.limit(8193).abortSignal(AbortSignal.timeout(2000))
  const {data, error, count} = await query
  if (error) throw error
  return identityRows(data, evaluation, 'identifiers', {company_id:companyId,environment,identifier_type:'EdielId'}, count).filter((row) => evaluation.active(row))
}

async function actorRoles(companyId: string, environment: 'test' | 'production', actorId: string, evaluation: IdentityEvaluation): Promise<string[]> {
  let query = supabaseService
    .from('tenant_actor_roles')
    .select('id,company_id,environment,actor_id,role_code,valid_from,valid_to', evaluation.exactCounts ? {count:'exact'} : undefined)
    .eq('company_id', companyId)
    .eq('environment', environment)
    .eq('actor_id', actorId)

  if (evaluation.exactCounts) query = query.limit(8193).abortSignal(AbortSignal.timeout(2000))
  const {data, error, count} = await query
  if (error) throw error
  return unique(
    identityRows(data, evaluation, 'roles', {company_id:companyId,environment,actor_id:actorId}, count)
      .filter((row) => evaluation.active(row))
      .map((row) => clean(row.role_code)),
  )
}

async function transportAgentRelation(companyId: string, environment: 'test' | 'production', evaluation: IdentityEvaluation) {
  let query = supabaseService
    .from('tenant_counterparty_relations')
    .select('id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,valid_to', evaluation.exactCounts ? {count:'exact'} : undefined)
    .eq('company_id', companyId)
    .eq('environment', environment)
    .eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION_TYPE)
    .eq('is_enabled', true)

  if (evaluation.exactCounts) query = query.limit(8193).abortSignal(AbortSignal.timeout(2000))
  const {data, error, count} = await query
  if (error) throw error
  const rows = identityRows(data, evaluation, 'relations', {company_id:companyId,environment,relation_type:EDIEL_TRANSPORT_AGENT_RELATION_TYPE,is_enabled:true}, count).filter((row) => evaluation.active(row))
  if (rows.length > 1) throw new Error(`tenant_ediel_transport_agent_ambiguous:${companyId}:${environment}`)
  return rows[0] ?? null
}

/**
 * The agreement of the one enabled transport agent relation, read only when
 * such a relation exists. A company without an agent never selects the
 * agreement columns; with an agent a failed or empty read stops the resolution.
 */
async function transportAgentAgreement(companyId: string, environment: 'test' | 'production', relationId: string) {
  const {data, error} = await supabaseService
    .from('tenant_counterparty_relations')
    .select('id,company_id,environment,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on')
    .eq('company_id', companyId)
    .eq('environment', environment)
    .eq('relation_type', EDIEL_TRANSPORT_AGENT_RELATION_TYPE)
    .eq('is_enabled', true)
    .eq('id', relationId)
  if (error) throw error
  const row = ((data ?? []) as Array<Record<string, unknown>>).find((candidate) => candidate.id === relationId && candidate.company_id === companyId)
  if (!row) throw new Error(`tenant_ediel_transport_agent_agreement_unreadable:${companyId}:${environment}`)
  return row
}

async function platformActorEdielId(actorId: string, evaluation: IdentityEvaluation, requireVerified = false): Promise<string> {
  let query = supabaseService
    .from('platform_actor_identifiers')
    .select('id,actor_id,identifier_type,identifier_value,id_code_qualifier,id_code_responsible,source,is_verified,valid_from,valid_to,created_at,updated_at', evaluation.exactCounts ? {count:'exact'} : undefined)
    .eq('actor_id', actorId)
    .eq('identifier_type', 'EdielId')

  if (evaluation.exactCounts) query = query.limit(8193).abortSignal(AbortSignal.timeout(2000))
  const {data, error, count} = await query
  if (error) throw error
  const rows = identityRows(data, evaluation, 'transportIdentifiers', {actor_id:actorId,identifier_type:'EdielId'}, count)
  // Plain routing must not revive expired directory identifiers.
  const active = rows.filter(row => evaluation.active(row, true))
  if (requireVerified && (active.length !== 1 || active[0].is_verified !== true)) {
    throw new Error(`transport_actor_ediel_identity_unverified:${actorId}`)
  }
  const values = unique(active.map(row => clean(row.identifier_value)))
  if (values.length !== 1) throw new Error(`transport_actor_ediel_identity_not_unique:${actorId}:${values.length}`)
  return values[0]
}

/**
 * Resolve the tenant's legal market actor separately from the UNB transport
 * actor. If no explicit transport-agent relation exists, the legal actor is
 * also the transport actor. If a relation exists, the relation is mandatory
 * evidence; shared mailbox/route configuration never grants representation.
 */
type TenantIdentityInput = { companyId: string; environment: 'test' | 'production'; asOf?: string; requireVerifiedTransport?: boolean }

export async function resolveCanonicalTenantEdielIdentity(input: TenantIdentityInput): Promise<CanonicalTenantEdielIdentity> {
  const strict = input.requireVerifiedTransport === true
  return resolveIdentity({ ...input }, createIdentityEvaluation(input.asOf, strict, strict, strict ? 'E73' : undefined))
}

/** Current database records evaluated at an instant, never proof that the rows
 * were known then. This adds provenance, not inbound source approval. */
export async function resolveCanonicalTenantEdielIdentityWithEvidence(input: TenantIdentityInput & {requireExactCounts?: boolean; transportCalendar?: 'E73'}): Promise<{identity: CanonicalTenantEdielIdentity; evidence: TenantIdentityEvidence}> {
  const evaluation = createIdentityEvaluation(input.asOf, true, input.requireExactCounts === true || input.requireVerifiedTransport === true, input.requireVerifiedTransport ? 'E73' : input.transportCalendar)
  const identity = await resolveIdentity({ ...input }, evaluation)
  if (evaluation.exactCounts) {
    evaluation.evidence.completeness = 'exact_count'
    evaluation.evidence.completedAt = new Date().toISOString()
  }
  return {identity, evidence: evaluation.evidence}
}

async function resolveIdentity(input: TenantIdentityInput, evaluation: IdentityEvaluation): Promise<CanonicalTenantEdielIdentity> {
  const enabled = await activeTenantEdielProfile(input.companyId, input.environment, evaluation)
  if (!enabled) throw new Error(`tenant_ediel_profile_not_enabled:${input.companyId}:${input.environment}`)

  const identifiers = await legalActorIdentifiers(input.companyId, input.environment, evaluation)
  const legalActorIds = unique(identifiers.map((row) => clean(row.actor_id)))
  const legalEdielIds = unique(identifiers.map((row) => clean(row.identifier_value)))
  if (legalActorIds.length !== 1 || legalEdielIds.length !== 1) {
    throw new Error(`tenant_legal_ediel_identity_not_unique:${input.companyId}:${input.environment}:${legalActorIds.length}:${legalEdielIds.length}`)
  }

  const legalActorId = legalActorIds[0]
  const legalEdielId = legalEdielIds[0]
  const roleCodes = await actorRoles(input.companyId, input.environment, legalActorId, evaluation)
  if (roleCodes.length === 0) throw new Error(`tenant_market_roles_missing:${input.companyId}:${input.environment}`)

  const relation = await transportAgentRelation(input.companyId, input.environment, evaluation)
  if (!relation) {
    return {
      companyId: input.companyId,
      environment: input.environment,
      legalActorId,
      legalEdielId,
      transportActorId: legalActorId,
      transportEdielId: legalEdielId,
      roleCodes,
      representedByTransportAgent: false,
      transportRelationId: null,
    }
  }

  // Ombudsavtalet kontrolleras även i drift (rättningsplanen steg 4,
  // G2-D-OMBUD-AVTAL): ett aktivt ombud utan EDI-avtal, mandat per roll eller
  // Svk-godkännande löses aldrig som bolagets transportidentitet.
  const relationId = clean(relation.id)
  if (!relationId) throw new Error(`tenant_ediel_transport_agent_agreement_unreadable:${input.companyId}:${input.environment}`)
  const agreement = await transportAgentAgreement(input.companyId, input.environment, relationId)
  const today = stockholmDateForInstant(evaluation.evidence.evaluatedAt)
  const effectiveDate = (value: unknown) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value <= today &&
    parseSourceReceiptInstant(value + 'T00:00:00Z') !== null ? value : null
  const agreementGaps = transportAgentAgreementGaps({
    edi_agreement_reference: clean(agreement.edi_agreement_reference),
    edi_agreement_signed_on: effectiveDate(agreement.edi_agreement_signed_on),
    mandate_roles: Array.isArray(agreement.mandate_roles) ? agreement.mandate_roles.filter((role): role is string => typeof role === 'string' && role.trim().length > 0) : [],
    svk_approved_on: effectiveDate(agreement.svk_approved_on),
  })
  if (agreementGaps.length > 0) {
    throw new Error(`tenant_ediel_transport_agent_agreement_incomplete:${input.companyId}:${input.environment}:${agreementGaps.join(',')}`)
  }

  // Mandatet ska avse roller som bolaget har just nu (tenant_actor_roles).
  const heldRoles = new Set(roleCodes.map((role) => role.toUpperCase()))
  const mandateRoles = (Array.isArray(agreement.mandate_roles) ? agreement.mandate_roles : []).map((role) => String(role).trim().toUpperCase())
  const unheld = mandateRoles.filter((role) => !heldRoles.has(role))
  if (unheld.length > 0) {
    throw new Error(`tenant_ediel_transport_agent_mandate_role_not_held:${input.companyId}:${input.environment}:${unheld.join(',')}`)
  }

  const transportActorId = clean(relation.counterparty_actor_id)
  if (!transportActorId) throw new Error(`tenant_ediel_transport_agent_actor_missing:${input.companyId}:${input.environment}`)
  const transportEdielId = await platformActorEdielId(transportActorId, evaluation, input.requireVerifiedTransport)
  if (transportActorId === legalActorId || transportEdielId === legalEdielId) {
    throw new Error(`tenant_ediel_transport_agent_not_distinct:${input.companyId}:${input.environment}`)
  }

  return {
    companyId: input.companyId,
    environment: input.environment,
    legalActorId,
    legalEdielId,
    transportActorId,
    transportEdielId,
    // P6: the registry evidence retains all held roles. Only a role covered
    // by this mandate can authorize a transaction through the agent.
    roleCodes: roleCodes.filter(role => mandateRoles.includes(role.toUpperCase())),
    representedByTransportAgent: true,
    transportRelationId: clean(relation.id),
  }
}

export async function findCanonicalTenantCandidatesByLegalEdielId(input: {
  legalEdielId: string
  environment: 'test' | 'production'
}): Promise<string[]> {
  const { data, error } = await supabaseService
    .from('tenant_actor_identifiers')
    .select('company_id,valid_from,valid_to')
    .eq('environment', input.environment)
    .eq('identifier_type', 'EdielId')
    .eq('identifier_value', input.legalEdielId)

  if (error) throw error
  return unique(
    ((data ?? []) as Array<Record<string, unknown> & { valid_from?: string | null; valid_to?: string | null }>)
      .filter((row) => activeAtNow(row))
      .map((row) => clean(row.company_id)),
  )
}

export function assertInboundTransportMatchesTenantIdentity(input: {
  identity: CanonicalTenantEdielIdentity
  unbReceiverEdielId: string | null | undefined
}): void {
  const receiver = clean(input.unbReceiverEdielId)
  if (!receiver) throw new Error('inbound_unb_receiver_missing')
  if (receiver !== input.identity.transportEdielId) {
    throw new Error(`inbound_transport_identity_mismatch:${receiver}:${input.identity.transportEdielId}`)
  }
}

export function tenantHasMarketRole(identity: CanonicalTenantEdielIdentity, role: 'electricity_supplier' | 'energy_service_company'): boolean {
  return identity.roleCodes.includes(role)
}
