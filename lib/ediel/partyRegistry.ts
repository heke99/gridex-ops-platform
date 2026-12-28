
export type EdielPartyRole =
  | 'grid_owner'
  | 'electricity_supplier'
  | 'energy_service_company'
  | 'brp'
  | 'ediel_portal'
  | 'test_counterparty'
  | 'grid_owner_in_agt_context'
  | 'system_supplier'
  | 'other'

export type EdielPartyStatus = 'draft' | 'verified' | 'inactive' | 'blocked' | 'needs_verification'

export type EdielTransportSecurityMode =
  | 'required_encrypted'
  | 'encrypted'
  | 'unencrypted'
  | 'needs_verification'

export type EdielPartyRow = {
  id: string
  name: string
  organization_number: string | null
  ediel_id: string
  roles: EdielPartyRole[] | string[] | null
  status: EdielPartyStatus | string
  visible_to_customer_flow: boolean
  source: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

function clean(value?: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function upper(value?: string | null): string | null {
  return clean(value)?.toUpperCase() ?? null
}

export function normalizeTransportSecurityMode(value?: string | null): EdielTransportSecurityMode {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'required_encrypted' || normalized === 'required-encrypted') return 'required_encrypted'
  if (normalized === 'encrypted' || normalized === 'smime' || normalized === 's/mime') return 'encrypted'
  if (normalized === 'unencrypted' || normalized === 'none' || normalized === 'plain') return 'unencrypted'
  return 'needs_verification'
}

export function resolveRouteTransportSecurityMode(params: {
  transportSecurityMode?: unknown
  encryptionMode?: unknown
}): EdielTransportSecurityMode {
  const explicit = String(params.transportSecurityMode ?? '').trim()
  if (explicit) return normalizeTransportSecurityMode(explicit)

  // transport_mode is a protocol (for example smtp_imap), never a security policy.
  // Legacy/materialized routes persist the effective security decision in encryption_mode.
  const encryption = String(params.encryptionMode ?? '').trim().toLowerCase()
  if (encryption === 'encrypted' || encryption === 'smime' || encryption === 's/mime') return 'encrypted'
  if (encryption === 'unencrypted' || encryption === 'none' || encryption === 'plain') return 'unencrypted'
  return 'needs_verification'
}

export function transportSecurityModeToEncryptionMode(mode?: string | null): 'smime' | 'none' | null {
  const normalized = normalizeTransportSecurityMode(mode)
  if (normalized === 'required_encrypted' || normalized === 'encrypted') return 'smime'
  if (normalized === 'unencrypted') return 'none'
  return null
}

// TR-09 (owner decision 2026-12-28; T 24.A r7 §3.1 pp. 20–21): receipts are sent
// without S/MIME but always over TLS. Only PRODAT is encrypted by the standard;
// grid-owner UTILTS requires TLS and adds S/MIME only by bilateral agreement.
// The single receipt-family list; SQL stage_v1 (20261208580000) mirrors it.
export const EDIEL_ACK_PLAINTEXT_TLS_FAMILIES = ['CONTRL', 'APERAK', 'UTILTS_ERR'] as const
const ACK_PLAINTEXT_TLS_FAMILY_SET: ReadonlySet<string> = new Set(EDIEL_ACK_PLAINTEXT_TLS_FAMILIES)

export function isEdielAckPlaintextTlsFamily(messageFamily?: string | null): boolean {
  return ACK_PLAINTEXT_TLS_FAMILY_SET.has(upper(messageFamily) ?? '')
}

/**
 * Production plaintext is admitted only for a receipt family on a route that
 * requires TLS and whose agreed profile resolves to unencrypted. A route that
 * requires or offers S/MIME, or still needs verification, keeps its profile.
 */
export function edielAckPlaintextOverTlsAllowed(input: {
  messageFamily?: string | null
  tlsRequired?: boolean | null
  transportSecurityMode?: string | null
  encryptionMode?: string | null
}): boolean {
  return isEdielAckPlaintextTlsFamily(input.messageFamily) && input.tlsRequired === true &&
    resolveRouteTransportSecurityMode({
      transportSecurityMode: input.transportSecurityMode,
      encryptionMode: input.encryptionMode,
    }) === 'unencrypted'
}

export function isAgtPortalProdatAddress(input: {
  receiverEdielId?: string | null
  receiverSubaddress?: string | null
  messageFamily?: string | null
  environment?: string | null
}): boolean {
  return (
    upper(input.receiverEdielId) === '91100' &&
    upper(input.receiverSubaddress) === 'PRODAT' &&
    upper(input.messageFamily) === 'PRODAT' &&
    (upper(input.environment) === 'TEST' || upper(input.environment) === 'AGT')
  )
}
