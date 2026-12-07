// S1-G (follow-up to G2-D-TENANT-ACK-OMBUD): typed contract for the
// platform-admin RPC public.gridex_ediel_smime_payload_reattribution_v1. The
// RPC re-checks the platform admin and the session from auth.uid(), so it is
// called with the signed-in user's client, never the service role.

export const SMIME_REATTRIBUTION_RPC = 'gridex_ediel_smime_payload_reattribution_v1'
export const SMIME_REATTRIBUTION_BATCH = 500

export type SmimeReattributionReason = 'verified_link' | 'no_verified_link' | 'linked_companies_ambiguous' | 'mail_company_unverified'

export type SmimeReattributionRow = {
  payloadId: string
  inboundEmailMessageId: string | null
  currentCompanyId: string
  targetCompanyId: string | null
  reason: SmimeReattributionReason
  change: boolean
}

export type SmimeReattributionDryRun = {
  totals: { candidates: number; toChange: number; toVerifiedCompany: number; toNull: number; alreadyCorrect: number }
  rows: SmimeReattributionRow[]
  related: {
    aiBiPayloads: Array<{ payloadId: string; inboundEmailMessageId: string | null; companyId: string }>
    dsnObservations: Array<{ observationId: string; inboundEmailMessageId: string; companyId: string }>
    aiBiDecisions: Array<{ inboundEmailMessageId: string; decisionId: string; companyId: string }>
  }
}

export type SmimeReattributionApply = { changed: number; remaining: number }

const REASONS: readonly string[] = ['verified_link', 'no_verified_link', 'linked_companies_ambiguous', 'mail_company_unverified']

function invalid(): never {
  throw new Error('smime_payload_reattribution_result_invalid')
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid()
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}

function id(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : invalid()
}

function optionalId(value: unknown): string | null {
  return value === null ? null : id(value)
}

function list<T>(value: unknown, item: (entry: Record<string, unknown>) => T): T[] {
  return Array.isArray(value) ? value.map(entry => item(record(entry))) : invalid()
}

export function parseSmimeReattributionDryRun(data: unknown): SmimeReattributionDryRun {
  const result = record(data)
  if (result.mode !== 'dry_run') invalid()
  const totals = record(result.totals)
  const related = record(result.related)
  return {
    totals: { candidates: count(totals.candidates), toChange: count(totals.toChange), toVerifiedCompany: count(totals.toVerifiedCompany),
      toNull: count(totals.toNull), alreadyCorrect: count(totals.alreadyCorrect) },
    rows: list(result.rows, row => ({
      payloadId: id(row.payloadId),
      inboundEmailMessageId: optionalId(row.inboundEmailMessageId),
      currentCompanyId: id(row.currentCompanyId),
      targetCompanyId: optionalId(row.targetCompanyId),
      reason: REASONS.includes(String(row.reason)) ? row.reason as SmimeReattributionReason : invalid(),
      change: typeof row.change === 'boolean' ? row.change : invalid(),
    })),
    related: {
      aiBiPayloads: list(related.aiBiPayloads, row => ({ payloadId: id(row.payloadId),
        inboundEmailMessageId: optionalId(row.inboundEmailMessageId), companyId: id(row.companyId) })),
      dsnObservations: list(related.dsnObservations, row => ({ observationId: id(row.observationId),
        inboundEmailMessageId: id(row.inboundEmailMessageId), companyId: id(row.companyId) })),
      aiBiDecisions: list(related.aiBiDecisions, row => ({ inboundEmailMessageId: id(row.inboundEmailMessageId),
        decisionId: id(row.decisionId), companyId: id(row.companyId) })),
    },
  }
}

export function parseSmimeReattributionApply(data: unknown): SmimeReattributionApply {
  const result = record(data)
  if (result.mode !== 'apply') invalid()
  return { changed: count(result.changed), remaining: count(result.remaining) }
}
