import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'

export const REQUIRED_PRODUCTION_EVIDENCE = ['TGT', 'AGT', 'SHADOW_PRODUCTION', 'LIMITED_PILOT', 'LIVE_TENANT_INTEGRITY', 'RESTORE_REPLAY'] as const
export type EdielCertificationEvidenceType = typeof REQUIRED_PRODUCTION_EVIDENCE[number]
export const CANONICAL_ENGINE_SCHEMA_VERSION = '20260713100000-ediel-completion-and-platform-contract'

export type EdielCertificationEvidenceRecord = {
  id: string
  company_id: string
  environment: string
  evidence_type: string
  status: string
  engine_schema_version: string
  external_reference: string | null
  evidence_document_reference: string | null
  tested_at: string | null
  approved_at: string | null
  approved_by: string | null
  valid_until: string | null
  metadata: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export type EdielCertificationEvidenceSnapshot = {
  records: EdielCertificationEvidenceRecord[]
  verifiedAt: number
  pilotRequired: boolean
}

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

async function isLimitedPilotRequired(companyId: string): Promise<boolean> {
  const { count, error } = await supabaseService
    .from('ediel_messages')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('environment', 'production')
    .eq('direction', 'outbound')
    .eq('status', 'sent')
  if (error) throw error
  return (count ?? 0) > 0
}

function requiredProductionEvidence(pilotRequired: boolean) {
  return pilotRequired
    ? [...REQUIRED_PRODUCTION_EVIDENCE]
    : REQUIRED_PRODUCTION_EVIDENCE.filter((type) => type !== 'LIMITED_PILOT')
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

export async function listEdielCertificationEvidence(companyId: string): Promise<EdielCertificationEvidenceRecord[]> {
  const normalizedCompanyId = text(companyId)
  if (!normalizedCompanyId) throw new Error('certification_evidence_company_required')
  const { data, error } = await supabaseService
    .from('ediel_certification_evidence')
    .select('id,company_id,environment,evidence_type,status,engine_schema_version,external_reference,evidence_document_reference,tested_at,approved_at,approved_by,valid_until,metadata,created_at,updated_at')
    .eq('company_id', normalizedCompanyId)
    .eq('environment', 'production')
    .eq('engine_schema_version', CANONICAL_ENGINE_SCHEMA_VERSION)
    .order('evidence_type', { ascending: true })
  if (error) throw error
  return (data ?? []) as EdielCertificationEvidenceRecord[]
}

export async function getEdielCertificationEvidenceSnapshot(
  companyId: string,
): Promise<EdielCertificationEvidenceSnapshot> {
  const normalizedCompanyId = text(companyId)
  if (!normalizedCompanyId) throw new Error('certification_evidence_company_required')
  const [records, pilotRequired] = await Promise.all([
    listEdielCertificationEvidence(normalizedCompanyId),
    isLimitedPilotRequired(normalizedCompanyId),
  ])
  return { records, verifiedAt: Date.now(), pilotRequired }
}

export async function getEdielCertificationEvidenceReadiness(companyId: string) {
  const normalizedCompanyId = text(companyId)
  if (!normalizedCompanyId) throw new Error('certification_evidence_company_required')
  const { data, error } = await supabaseService
    .from('ediel_certification_evidence')
    .select('evidence_type,status,external_reference,evidence_document_reference,tested_at,approved_at,approved_by,valid_until')
    .eq('company_id', normalizedCompanyId)
    .eq('environment', 'production')
    .eq('engine_schema_version', CANONICAL_ENGINE_SCHEMA_VERSION)
  if (error) throw error
  const pilotRequired = await isLimitedPilotRequired(normalizedCompanyId)
  const now = Date.now()
  const rows = (data ?? []) as EvidenceRow[]
  const passed = new Set(
    rows
      .filter((row) => isEdielCertificationEvidenceApproved(row, now))
      .map((row) => text(row.evidence_type))
      .filter((value): value is string => Boolean(value)),
  )
  const required = requiredProductionEvidence(pilotRequired)
  const missing = required.filter((type) => !passed.has(type))
  return { ready: missing.length === 0, passed: [...passed], missing, pilotRequired }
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
