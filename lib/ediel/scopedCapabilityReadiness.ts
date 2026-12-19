import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { legalParty, singleMessage } from '@/lib/ediel/utilts/receivedStructuralSources'
import { isEvidenceRecord, isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { e73RequestCodes } from '@/lib/ediel/utilts/e73RequestCodes'
import { canonicalVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { supabaseService } from '@/lib/supabase/service'
import { AI_LIST_SOURCE_PROFILE, assertAiListOutboundMessage, parseAiBiTechnicalFile } from '@/lib/ediel/aiListFormat'
import { parseRulebookMessage } from '@/lib/ediel/rulebook/messageParser'
import { canonicalBusinessSemanticsProjection } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { resolveCanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { requireTenantOperationAllowed } from '@/lib/tenant/operationPolicy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'

const HELD = 'ediel_scoped_capability_evidence_required'
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
export type ScopedEdielReadiness = {
  authorityVersion: 1
  scope: { companyId: string; actorId: string; actorRole: string; market: 'electricity'; environment: 'production'; family: string; code: string; subtype: string | null; assignmentId: string | null }
  dependencyHash: string
  dependencies: Record<string, unknown>
  ready: boolean
  evidenceId: string | null
  expiresAt: string | null
}

// Grindbeviset binds till förmågefingeravtrycket, inte till release-SHA
// (rättningsplanen steg 4). RPC-parametern heter fortfarande p_release_sha
// eftersom databasens signatur är oförändrad; den bär deployfingeravtrycket.
function capabilityFingerprint(): string {
  try {
    return currentEdielCapabilityFingerprint()
  } catch (error) {
    throw new Error(HELD, { cause: error })
  }
}

// Only role spelling is projected here. Message meaning/allowed roles comes
// from the canonical authority; this module never selects a guide or rulepack.
function semanticRole(role: string): string {
  return role === 'electricity_supplier' ? 'supplier' : role === 'energy_service_company' ? 'esco' : role
}

export { isPrescribedEdielResponse }

// E73 is shared by two markets. Scope a readiness lookup to the actual
// request, never to the first role a company happens to hold. The RPC and
// sealed agreement checks still own assignment validity and send authority.
function e73Scope(message: EdielMessageRow, legalSender: string, senderRoles: readonly string[]) {
  try {
    const raw = message.raw_payload
    if (!raw || message.environment !== 'production' || message.message_standard !== 'edifact') throw new Error(HELD)
    const ast = singleMessage(raw, 'UTILTS')
    if (!ast || legalParty(ast, 'MS', 'IDE', ['SVK', '260']) !== legalSender) throw new Error(HELD)
    const receiver = legalParty(ast, 'MR', 'IDE', ['SVK', '260'])
    const { segments, una } = tokenizeEdifact(raw)
    const addressMatches = (position: number, stored: unknown) => {
      const parts = segmentComposite(segments[0], position, una)
      return typeof stored === 'string' && /^[0-9]{5}$/.test(stored) &&
        parts.length === 2 && parts[0] === stored && parts[1] === 'ZZ'
    }
    if (!addressMatches(2, message.sender_ediel_id) || !addressMatches(3, message.receiver_ediel_id)) throw new Error(HELD)
    const app = segmentComposite(segments[0], 7, una)
    const role = app[0]?.split('-')[1]
    if (!receiver || app.length !== 1 || app[0] !== message.application_reference ||
      (role !== 'DDQ' && role !== 'DGI')) throw new Error(HELD)
    const all = (tag: string) => segments.filter(segment => segment.tag === tag)
    const [ide] = all('IDE')
    const [reference] = all('RFF')
    const markets = all('MKS')
    const statuses = all('STS')
    if (all('BGM').length !== 1 || all('IDE').length !== 1 || all('RFF').length !== 1 ||
      markets.length !== 1 || statuses.length !== 1 ||
      statuses[0].index <= ide.index || reference.index <= statuses[0].index) throw new Error(HELD)
    const requested = segmentComposite(reference, 1, una)[0]
    const codes = e73RequestCodes(requested, role)
    const parties = all('NAD')
    if (canonicalVerifiedUtiltsApplicationReference({ messageCode: 'E73', requestedMessageCode: requested,
      applicationReference: app[0] }) !== app[0] || segmentUntrimmedRaw(reference) !== 'RFF+' + requested ||
      parties.length !== 3 || markets[0].index >= parties[0].index || parties[2].index >= ide.index ||
      segmentUntrimmedRaw(parties[0]) !== 'NAD+MS+' + legalSender + ':SVK:260' ||
      segmentUntrimmedRaw(parties[1]) !== 'NAD+MR+' + receiver + ':SVK:260' ||
      segmentUntrimmedRaw(parties[2]) !== 'NAD+' + codes.subordinateRole ||
      segmentUntrimmedRaw(markets[0]) !== 'MKS+23+' + codes.phase + '::260' ||
      segmentUntrimmedRaw(statuses[0]) !== 'STS+7++' + codes.reasonComposite) throw new Error(HELD)

    const source = message.parsed_payload?.structuralSource
    const assignment = message.parsed_payload?.serviceAssignmentId
    if (role === 'DDQ') {
      if (!senderRoles.includes('supplier') || assignment != null || (isEvidenceRecord(source) &&
        (source.kind === 'z14' || source.assignmentId != null))) throw new Error(HELD)
      return { role: 'electricity_supplier', assignment: null }
    }
    if (!senderRoles.includes('energy_service_company') || app[0] !== '23-DGI-E66-T' ||
      !isEvidenceRecord(source) || source.kind !== 'z14' || !isEvidenceUuid(source.assignmentId) ||
      (assignment != null && assignment !== source.assignmentId)) throw new Error(HELD)
    return { role: 'energy_service_company', assignment: source.assignmentId }
  } catch {
    throw new Error(HELD)
  }
}

function validHash(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

function currentExpiry(value: unknown): boolean {
  return typeof value === 'string' && parseSourceReceiptInstant(value) !== null && Date.parse(value) > Date.now()
}

async function requestScope(message: EdielMessageRow) {
  if (!message.company_id || message.direction !== 'outbound' || !message.raw_payload) throw new Error(HELD)
  if (message.message_family === 'AI_LIST') {
    assertAiListOutboundMessage(message)
    const ai = parseAiBiTechnicalFile(message.raw_payload, 'AI')
    const identity = await resolveCanonicalTenantEdielIdentity({ companyId: message.company_id, environment: 'production' })
    if (identity.legalEdielId !== ai.header.supplierEdielId || !identity.roleCodes.includes('electricity_supplier') || message.message_code !== 'AI') throw new Error(HELD)
    return { p_company_id: message.company_id, p_message_id: message.id, p_legal_actor_id: identity.legalActorId,
      p_actor_role: 'electricity_supplier', p_family: 'AI_LIST', p_code: 'AI', p_subtype: null,
      p_assignment_id: null, p_release_sha: capabilityFingerprint(), p_rulepack_hash: AI_LIST_SOURCE_PROFILE.sourceSha256 }
  }
  if (!validHash(message.rule_pack_checksum)) throw new Error(HELD)
  const parsed = parseRulebookMessage(message.raw_payload)
  if (parsed.family !== message.message_family || parsed.code !== message.message_code) throw new Error(HELD)
  const semantics = canonicalBusinessSemanticsProjection({ family: parsed.family, code: parsed.code!, subtype: parsed.subtype })
  if (!semantics) throw new Error(HELD)
  const isE73 = parsed.family === 'UTILTS' && parsed.code === 'E73'
  const identity = await resolveCanonicalTenantEdielIdentity({
    companyId: message.company_id, environment: 'production', ...(isE73 ? { requireVerifiedTransport: true } : {}),
  })
  if (parsed.sender !== identity.transportEdielId) throw new Error(HELD)
  const e73 = isE73
    ? e73Scope(message, identity.legalEdielId, semantics.senderRoles) : null
  const roles = identity.roleCodes.filter(role => e73 ? role === e73.role : semantics.senderRoles.includes(semanticRole(role)))
  if (roles.length !== 1) throw new Error(HELD)
  const assignment = e73 ? e73.assignment : message.parsed_payload?.serviceAssignmentId
  if (assignment != null && !isEvidenceUuid(assignment)) throw new Error(HELD)
  if (semanticRole(roles[0]) === 'esco' && !assignment) throw new Error(HELD)
  return { p_company_id: message.company_id, p_message_id: message.id, p_legal_actor_id: identity.legalActorId,
    p_actor_role: roles[0], p_family: parsed.family, p_code: parsed.code, p_subtype: semantics.subtype,
    p_assignment_id: assignment ?? null, p_release_sha: capabilityFingerprint(), p_rulepack_hash: message.rule_pack_checksum }
}

/** Read-only operational projection. A company summary is never this authority. */
export async function getScopedEdielProductionReadiness(message: EdielMessageRow): Promise<ScopedEdielReadiness> {
  return readinessForSnapshot(structuredClone(message))
}

// Hold the wire, tenant and nested Z14 source together across all async reads.
async function readinessForSnapshot(message: EdielMessageRow): Promise<ScopedEdielReadiness> {
  const args = await requestScope(message)
  // Generated signatures follow authentic native replay, never handwritten types.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc('ediel_scoped_capability_readiness_v1', args)
  if (error) throw new Error(HELD, { cause: error })
  const result = data as ScopedEdielReadiness | null
  if (!result || !result.scope || result.authorityVersion !== 1 || result.scope.companyId !== args.p_company_id || result.scope.actorId !== args.p_legal_actor_id ||
      result.scope.actorRole !== args.p_actor_role || result.scope.family !== args.p_family || result.scope.code !== args.p_code ||
      result.scope.subtype !== args.p_subtype || result.scope.assignmentId !== args.p_assignment_id ||
      !isEvidenceRecord(result.dependencies) || result.dependencies.deploymentCapabilityFingerprint !== args.p_release_sha ||
      result.dependencies.rulepackHash !== args.p_rulepack_hash ||
      result.scope.environment !== 'production' || result.scope.market !== 'electricity' || !validHash(result.dependencyHash)) throw new Error(HELD)
  if (result.ready === true) {
    if (!isEvidenceUuid(result.evidenceId) || !currentExpiry(result.expiresAt)) throw new Error(HELD)
  } else if (result.ready !== false || result.evidenceId !== null || result.expiresAt !== null) {
    throw new Error(HELD)
  }
  return result
}

export async function assertScopedEdielProductionCapability(message: EdielMessageRow): Promise<void> {
  if (message.environment !== 'production' || isPrescribedEdielResponse(message)) return
  const snapshot = structuredClone(message)
  if (!snapshot.company_id) throw new Error(HELD)
  await requireTenantOperationAllowed(snapshot.company_id, 'ediel.production.send')
  const result = await readinessForSnapshot(snapshot)
  if (result.ready !== true || !currentExpiry(result.expiresAt)) throw new Error(HELD)
}

/** Future test-phase publication requires real approved, scope-bound evidence.
 * No migration seeds evidence and callers cannot supply an approved flag. */
export async function recordScopedEdielProductionEvidence(input: { message: EdielMessageRow; expectedDependencyHash: string; certificationEvidenceIds: string[]; expiresAt: string }) {
  input = structuredClone(input)
  const ids = input.certificationEvidenceIds
  if (!validHash(input.expectedDependencyHash) || !Array.isArray(ids) || !ids.length ||
      !Array.from(ids).every(isEvidenceUuid) || new Set(ids).size !== ids.length) throw new Error(HELD)
  const args = await requestScope(input.message)
  if (!currentExpiry(input.expiresAt)) throw new Error(HELD)
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc('ediel_record_scoped_capability_evidence_v1', { ...args,
    p_expected_dependency_hash: input.expectedDependencyHash, p_certification_evidence_ids: input.certificationEvidenceIds, p_expires_at: input.expiresAt })
  if (error) throw new Error(HELD, { cause: error })
  if (!isEvidenceUuid(data)) throw new Error(HELD)
  return data
}
