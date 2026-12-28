import { z } from 'zod'
import type { EdielCertificateTrustAuthority, EdielCertificateTrustScope } from './certificateTrust'

const fingerprint = z.string().regex(/^[0-9a-f]{64}$/)
const ids = z.array(z.string().uuid()).min(1).max(16)
const platform = z.object({
  environment: z.literal('production'), platformShared: z.literal(true),
  recipientFingerprints: z.array(fingerprint).min(1).max(16),
  recipientBusinessCodes: z.record(z.string().uuid(), z.string().trim().min(1).nullable()),
  recipientCertificateIds: ids, revokedRecipientFingerprints: z.array(fingerprint).max(16),
  recipientRoutes: z.array(z.object({
    family: z.enum(['PRODAT', 'UTILTS']), address: z.string().trim().min(1),
    subaddress: z.string().trim().min(1).nullable(), recipientCertificateIds: ids,
  })).min(1),
})

export type PlatformRecipientScope = EdielCertificateTrustScope & {
  messageFamily?: string | null; businessCode?: string | null; receiverSubaddress?: string | null; smtpTo?: string | null
}

type Mapping = { ids: Map<string, string>; revoked: Set<string> }
const normalize = (s?: string | null) => s?.trim().toUpperCase() || null

/** null = ordinary company edition, false = unusable platform edition.
 * Never infer the recipient set from the order or availability of local rows. */
export function platformRecipientMapping(authority: EdielCertificateTrustAuthority, scope: PlatformRecipientScope): Mapping | null | false {
  if (!('platformShared' in authority || 'recipientCertificateIds' in authority || 'recipientBusinessCodes' in authority ||
      'revokedRecipientFingerprints' in authority || 'recipientRoutes' in authority)) return null
  const parsed = platform.safeParse(authority)
  if (!parsed.success || authority.environment !== scope.environment || authority.companyId !== scope.companyId ||
      authority.receiverEdielId !== scope.receiverEdielId) return false
  const { recipientFingerprints: fingerprints, recipientCertificateIds: keys, revokedRecipientFingerprints, recipientRoutes } = parsed.data
  const codes = parsed.data.recipientBusinessCodes
  const byId = new Map(keys.map((id, i) => [id, fingerprints[i]]))
  if (keys.length !== fingerprints.length || byId.size !== keys.length || new Set(fingerprints).size !== keys.length ||
      Object.keys(codes).length !== keys.length || keys.some(id => !Object.hasOwn(codes, id)) ||
      revokedRecipientFingerprints.some(fp => !fingerprints.includes(fp))) return false
  const routes = recipientRoutes.filter(route => route.family === scope.messageFamily?.trim().toUpperCase() &&
    route.address.toLowerCase() === scope.smtpTo?.trim().toLowerCase() && normalize(route.subaddress) === normalize(scope.receiverSubaddress))
  if (routes.length !== 1) return false
  const selected = new Set(routes[0].recipientCertificateIds)
  if (selected.size !== routes[0].recipientCertificateIds.length || [...selected].some(id => !byId.has(id))) return false
  const code = normalize(scope.businessCode)
  for (const id of selected) {
    if (codes[id] === null) continue
    if (!code) return false
    if (normalize(codes[id]) !== code) selected.delete(id)
  }
  if (!selected.size) return false
  return {
    ids: new Map(keys.flatMap((id, i) => selected.has(id) ? [[fingerprints[i], id] as const] : [])),
    revoked: new Set(revokedRecipientFingerprints),
  }
}
