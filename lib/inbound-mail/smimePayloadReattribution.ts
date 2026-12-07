// S1-G (follow-up to G2-D-TENANT-ACK-OMBUD): typed contract for the
// platform-admin RPC public.gridex_ediel_smime_payload_reattribution_v1. The
// RPC re-checks the platform admin and the session from auth.uid(), so it is
// called with the signed-in user's client, never the service role.

export const SMIME_REATTRIBUTION_RPC = 'gridex_ediel_smime_payload_reattribution_v1'
export const SMIME_REATTRIBUTION_BATCH = 500

export const SMIME_REATTRIBUTION_REASONS = ['verified_link', 'no_verified_link', 'technical_custody',
  'linked_companies_ambiguous', 'ack_unb_attributed', 'mail_company_unverified'] as const
export type SmimeReattributionReason = typeof SMIME_REATTRIBUTION_REASONS[number]

export type SmimeReattributionRow = {
  payloadId: string
  inboundEmailMessageId: string | null
  currentCompanyId: string
  targetCompanyId: string | null
  reason: SmimeReattributionReason
  change: boolean
}

export type SmimeReattributionDryRun = {
  totals: {
    candidates: number
    toChange: number
    toVerifiedCompany: number
    toNull: number
    alreadyCorrect: number
    inboundSmimeWithCompany: number
    notCandidates: number
  }
  rows: SmimeReattributionRow[]
  related: {
    aiBiPayloadsTotal: number
    aiBiPayloads: Array<{ payloadId: string; inboundEmailMessageId: string | null; companyId: string }>
    dsnObservationsTotal: number
    dsnObservations: Array<{ observationId: string; inboundEmailMessageId: string; companyId: string }>
    aiBiDecisionsTotal: number
    aiBiDecisions: Array<{ inboundEmailMessageId: string; decisionId: string; companyId: string }>
  }
}

export type SmimeReattributionApply = { changed: number; remaining: number }

export type SmimeReattributionActionState =
  | { status: 'idle' }
  | { status: 'applied'; changed: number; remaining: number }
  | { status: 'error'; message: string }

const ERROR_TEXTS: Record<string, string> = {
  smime_payload_reattribution_session_required: 'Sessionen är inte giltig. Logga in igen och försök på nytt.',
  smime_payload_reattribution_platform_admin_required: 'Endast plattformsadmin får rätta S/MIME-råmeddelanden.',
  smime_payload_reattribution_arguments_invalid: 'Ogiltig omgångsstorlek.',
  smime_payload_reattribution_concurrent_change: 'Raderna ändrades samtidigt av en annan körning. Läs om torrkörningen och försök igen.',
  smime_payload_reattribution_result_invalid: 'Databasen svarade med ett oväntat resultat. Inget har visats som verkställt.',
}

/** Swedish text for a known RPC error code; unknown errors keep their code visible. */
export function smimeReattributionErrorText(message: string | null | undefined): string {
  const known = Object.keys(ERROR_TEXTS).find(code => String(message ?? '').includes(code))
  return known ? ERROR_TEXTS[known] : `Åtgärden misslyckades (${String(message ?? 'okänt fel')}).`
}

/** "1 rad" / "2 rader". */
export function smimeRowCount(count: number): string {
  return `${count} ${count === 1 ? 'rad' : 'rader'}`
}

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
      toNull: count(totals.toNull), alreadyCorrect: count(totals.alreadyCorrect),
      inboundSmimeWithCompany: count(totals.inboundSmimeWithCompany), notCandidates: count(totals.notCandidates) },
    rows: list(result.rows, row => ({
      payloadId: id(row.payloadId),
      inboundEmailMessageId: optionalId(row.inboundEmailMessageId),
      currentCompanyId: id(row.currentCompanyId),
      targetCompanyId: optionalId(row.targetCompanyId),
      reason: (SMIME_REATTRIBUTION_REASONS as readonly string[]).includes(String(row.reason)) ? row.reason as SmimeReattributionReason : invalid(),
      change: typeof row.change === 'boolean' ? row.change : invalid(),
    })),
    related: {
      aiBiPayloadsTotal: count(related.aiBiPayloadsTotal),
      aiBiPayloads: list(related.aiBiPayloads, row => ({ payloadId: id(row.payloadId),
        inboundEmailMessageId: optionalId(row.inboundEmailMessageId), companyId: id(row.companyId) })),
      dsnObservationsTotal: count(related.dsnObservationsTotal),
      dsnObservations: list(related.dsnObservations, row => ({ observationId: id(row.observationId),
        inboundEmailMessageId: id(row.inboundEmailMessageId), companyId: id(row.companyId) })),
      aiBiDecisionsTotal: count(related.aiBiDecisionsTotal),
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
