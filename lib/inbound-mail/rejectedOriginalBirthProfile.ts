import { stockholmBusinessDate } from '@/lib/ediel/core/executionContext'
import { resolveCanonicalRulePack } from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import type { PermissionReportingBirthProfile } from '@/lib/inbound-mail/permissionReportingBirthProfile'
import { rejectedOriginalSubtype } from '@/lib/inbound-mail/rejectedOriginalSubtype'

/** Rule edition of an original that the ordinary rules will judge as wrong in a named field (rejectedOriginalSubtype). */
export async function resolveRejectedOriginalBirthProfile(input: {
  rawPayload: string | null | undefined; receivedAt: string
}): Promise<PermissionReportingBirthProfile | null> {
  const original = rejectedOriginalSubtype(input.rawPayload)
  if (!original) return null
  if (parseSourceReceiptInstant(input.receivedAt) === null) throw new Error('rejected_original_birth_receipt_clock_invalid')
  const evidence = await resolveCanonicalRulePack({ family: 'PRODAT', messageCode: original.messageCode, transactionSubtype: original.reason,
    applicationReference: original.applicationReference, direction: 'inbound', businessDate: stockholmBusinessDate(new Date(input.receivedAt)) })
  if (original.association !== evidence.unhAssociationCode) throw new Error('rejected_original_birth_association_mismatch')
  if (!evidence.databaseProfileKey) throw new Error('rejected_original_birth_database_profile_key_missing')
  return {
    canonical_rule_pack_id: evidence.rulePackId, rule_profile_key: evidence.databaseProfileKey,
    rule_profile_version_id: evidence.messageProfileId, rule_profile_version: evidence.originalVersion,
    rule_pack_checksum: evidence.sourceHash,
    rule_pack_snapshot: { ...evidence.originalSnapshot, profileKey: evidence.databaseProfileKey,
      profileVersionId: evidence.messageProfileId, version: evidence.originalVersion, checksum: evidence.sourceHash },
  }
}
