import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'

export type EdielCertificationEvidenceType = 'TGT' | 'AGT' | 'SHADOW_PRODUCTION' | 'LIMITED_PILOT' | 'LIVE_TENANT_INTEGRITY' | 'RESTORE_REPLAY'

/** Bevisen för produktion och var de kommer ifrån. Databasen avgör dem (20261231884000), samma svar för kontrollen och sändningen. */
export const REQUIRED_PRODUCTION_EVIDENCE = ['TGT', 'RESTORE_REPLAY', 'AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY'] as const
export const PLATFORM_EVIDENCE = ['TGT', 'RESTORE_REPLAY'] as const
export type PlatformEvidenceType = typeof PLATFORM_EVIDENCE[number]
export type ProductionEvidenceItem = {
  type: typeof REQUIRED_PRODUCTION_EVIDENCE[number]
  status: 'met' | 'missing' | 'expired' | 'failed' | 'revoked'
  source: 'platform' | 'actor_test' | 'dry_run' | 'measured'
  reference?: string | null; document?: string | null; testedAt?: string | null; approvedAt?: string | null; validUntil?: string | null
  tests?: Array<{ actorRole: string; messageFamily: string; basis?: 'attested' }>
  /** Intygat av superadmin utan bilaga. Då finns inget testdatum om det inte har angetts. */
  basis?: 'attested'
  faults: string[]
}
/** missing: det som stoppar kontrollen. Provkörningen görs efter kontrollen och räknas därför inte här. */
export type ProductionEvidence = { ready: boolean; missing: string[]; items: ProductionEvidenceItem[] }
export const CANONICAL_ENGINE_SCHEMA_VERSION = '20260713100000-ediel-completion-and-platform-contract'

type EvidenceRow = {
  evidence_type?: unknown
  status?: unknown
  external_reference?: unknown
  evidence_document_reference?: unknown
  tested_at?: unknown
  approved_at?: unknown
  approved_by?: unknown
  valid_until?: unknown
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function isEdielCertificationEvidenceApproved(
  row: EvidenceRow,
  now: number = Date.now(),
): boolean {
  if (text(row.status) !== 'passed') return false
  if (!text(row.external_reference) || !text(row.evidence_document_reference)) return false
  if (!text(row.approved_by) || !Number.isSafeInteger(now)) return false

  // PostgreSQL preserves microseconds at the approval and expiry boundaries.
  const checkedAt = BigInt(now) * BigInt(1000)
  const testedAt = parseSourceReceiptInstant(row.tested_at)
  const approvedAt = parseSourceReceiptInstant(row.approved_at)
  if (testedAt === null || approvedAt === null || testedAt > approvedAt || approvedAt > checkedAt) return false

  if (row.valid_until === null) return true
  const validUntil = parseSourceReceiptInstant(row.valid_until)
  return validUntil !== null && validUntil > checkedAt
}

export async function getEdielCertificationEvidenceReadiness(companyId: string): Promise<ProductionEvidence> {
  const normalizedCompanyId = text(companyId)
  if (!normalizedCompanyId) throw new Error('certification_evidence_company_required')
  const { data, error } = await supabaseService.rpc('canonical_ediel_production_evidence_readiness', { p_company_id: normalizedCompanyId })
  if (error) throw error
  const items = (data as { items?: unknown } | null)?.items
  const types = Array.isArray(items) ? items.map((item) => (item as { type?: unknown } | null)?.type) : []
  if (types.length !== REQUIRED_PRODUCTION_EVIDENCE.length || REQUIRED_PRODUCTION_EVIDENCE.some((type) => !types.includes(type))) throw new Error('Bevisen kunde inte läsas')
  const list = items as ProductionEvidenceItem[]
  const missing = list.filter((item) => item.status !== 'met').map((item) => item.type as string)
  return { ready: missing.length === 0, missing: missing.filter((type) => type !== 'SHADOW_PRODUCTION'), items: list }
}

/** Registrerar eller återkallar ett bevis som gäller hela plattformen. Databasen kräver en superadmin. */
export async function registerPlatformEvidence(input: {
  actorUserId: string; type: PlatformEvidenceType; decision: 'approved' | 'revoked'
  externalReference: string | null; documentReference: string | null; testedAt: string | null; validUntil: string | null; reason: string | null
}): Promise<string> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('ediel_register_platform_evidence_v1', {
    p_actor_user_id: input.actorUserId, p_evidence_type: input.type, p_decision: input.decision, p_external_reference: input.externalReference,
    p_document_reference: input.documentReference, p_tested_at: input.testedAt, p_valid_until: input.validUntil, p_reason: input.reason,
  })
  if (error) throw error
  if (typeof data !== 'string' || !data) throw new Error('platform_evidence_id_missing')
  return data
}

export async function recordEdielCertificationEvidence(input: {
  companyId: string
  evidenceType: EdielCertificationEvidenceType
  status: 'pending' | 'passed' | 'failed' | 'expired' | 'revoked'
  externalReference?: string | null
  evidenceDocumentReference?: string | null
  testedAt?: string | null
  validUntil?: string | null
  approvedBy?: string | null
  metadata?: Record<string, unknown>
}) {
  const companyId = text(input.companyId)
  if (!companyId) throw new Error('certification_evidence_company_required')
  // Pilotbeviset har en skrivare (rättningsplanen steg 4):
  // recordLimitedPilotEvidence i lib/ediel/capabilityGates.ts. Databasen
  // avvisar dessutom alla andra skrivningar av LIMITED_PILOT.
  if (input.evidenceType === 'LIMITED_PILOT') throw new Error('limited_pilot_single_writer')

  const externalReference = text(input.externalReference)
  const evidenceDocumentReference = text(input.evidenceDocumentReference)
  const testedAt = text(input.testedAt)
  const approvedBy = text(input.approvedBy)
  const validUntil = text(input.validUntil)
  const nowMs = Date.now()

  if (input.status === 'passed') {
    if (!approvedBy) throw new Error('certification_evidence_approver_required')
    if (!externalReference) throw new Error('certification_evidence_external_reference_required')
    if (!evidenceDocumentReference) throw new Error('certification_evidence_document_reference_required')
    const approvedInstant = BigInt(nowMs) * BigInt(1000)
    const testedInstant = parseSourceReceiptInstant(testedAt)
    const expiry = parseSourceReceiptInstant(validUntil)
    if (testedInstant === null) throw new Error('certification_evidence_tested_at_required')
    if (testedInstant > approvedInstant) throw new Error('certification_evidence_tested_at_future')
    if (input.validUntil != null && expiry === null) throw new Error('certification_evidence_valid_until_invalid')
    if (expiry !== null && expiry <= approvedInstant) throw new Error('certification_evidence_already_expired')
  }

  const now = new Date(nowMs).toISOString()
  const { data, error } = await supabaseService.from('ediel_certification_evidence').upsert({
    company_id: companyId,
    environment: 'production',
    evidence_type: input.evidenceType,
    status: input.status,
    engine_schema_version: CANONICAL_ENGINE_SCHEMA_VERSION,
    external_reference: externalReference,
    evidence_document_reference: evidenceDocumentReference,
    tested_at: testedAt,
    valid_until: validUntil,
    approved_by: approvedBy,
    approved_at: input.status === 'passed' ? now : null,
    metadata: input.metadata ?? {},
    updated_at: now,
  }, { onConflict: 'company_id,environment,evidence_type,engine_schema_version' }).select('*').single()
  if (error) throw error
  return data
}
