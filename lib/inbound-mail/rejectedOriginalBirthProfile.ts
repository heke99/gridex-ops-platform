import { segmentComposite, segmentElementCount, segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { stockholmBusinessDate } from '@/lib/ediel/core/executionContext'
import { prodatLaterRegistersWithWrongSequence, prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { canonicalProdatProfiles } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { resolveCanonicalRulePack } from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import type { PermissionReportingBirthProfile } from '@/lib/inbound-mail/permissionReportingBirthProfile'
import { isUnusedRegisterProblem } from '@/lib/inbound-mail/unusedRegisterIndex'

/** Rule edition of an original that the ordinary rules will judge as wrong in a named field. Without it the
 * original cannot be stored, and a message that is not stored gets neither CONTRL nor APERAK.
 *
 * It covers only a wrong or missing LIN number (314) in any code (R5.22, NY.21, F37), a missing or empty own
 * reference (226) in Z14 and Z15, two own references in Z15, a missing installation (209) in every code that
 * requires one, and installations whose subtype (223) is missing or unknown beside others with one valid subtype (NY.02).
 *
 * Every installation states its subtype itself, on its own first line. A subtype is never borrowed from another
 * installation or the header: the valid one selects the rule edition, and an installation without it is rejected on its
 * own line. Two valid subtypes, or none, get no profile. The profile is evidence of the rule edition only: it accepts
 * nothing and allows no business effect. */
export async function resolveRejectedOriginalBirthProfile(input: {
  rawPayload: string | null | undefined; receivedAt: string
}): Promise<PermissionReportingBirthProfile | null> {
  if (!validateEdifactEnvelope(input.rawPayload).syntaxOk) return null
  const { segments, una } = tokenizeEdifact(input.rawPayload)
  const unhs = segments.filter(token => token.tag === 'UNH'), bgms = segments.filter(token => token.tag === 'BGM')
  if (unhs.length !== 1 || bgms.length !== 1) return null
  const association = segmentComposite(unhs[0], 2, una), code = segmentComposite(bgms[0], 1, una)
  const application = segmentComposite(segments.find(token => token.tag === 'UNB'), 7, una), messageCode = code[0]
  const catalogue = canonicalProdatProfiles().find(profile => profile.messageCode === messageCode && profile.direction === 'portal_to_actor')
  if (!catalogue || code.length !== 1 || association.length !== 5 || association.slice(0, 4).join(':') !== 'PRODAT:D:97A:UN'
    || !association[4] || application.length !== 1 || application[0] !== catalogue.applicationReference) return null

  const grouping = prodatRegisterGroups(segments, una, messageCode)
  if (!grouping.groups.length || segments.indexOf(bgms[0]) > segments.indexOf(grouping.groups[0].segments[0])) return null
  const permission = messageCode === 'Z14' || messageCode === 'Z15'
  const sequence = grouping.problems.some(problem => problem.fieldNumber === '314')
  const other = grouping.problems.filter(problem => problem.fieldNumber !== '314' && !isUnusedRegisterProblem(grouping, problem, messageCode, una))
  // Without an installation a register index only repeats that the installation is missing.
  if (other.some(problem => problem.reason !== 'register_requires_explicit_object_identity' && (!sequence || problem.fieldNumber !== '258'))) return null

  const later = prodatLaterRegistersWithWrongSequence(segments, una, messageCode)
  const owners = grouping.groups.filter(group => !later.has(group.lineIndex) && (!group.validRegisterChain || group.registerPosition === 1))
  // Count every supplied selector first: one in the header, a later register or a second one must not vanish.
  const qualifiers = segments.filter(token => token.tag === 'CCI' && segmentComposite(token, 2, una)[0]?.trim().toUpperCase() === 'Z13')
  if (qualifiers.some(token => !owners.some(owner => owner.segments.includes(token)))) return null
  const separator = una.dataElementSeparator, reasons = new Set<string>()
  let wrongReference = false, missingIdentity = false, wrongSubtype = false
  for (const { segments: own, itemId } of owners) {
    const supplied = own.filter(token => qualifiers.includes(token)), index = own.indexOf(supplied[0]), cav = own[index + 1]
    const parent = own.findIndex(token => token.tag === 'RFF' || token.tag === 'NAD')
    let reason = ''
    if (supplied.length) {
      if (supplied.length !== 1 || parent >= 0 && index >= parent || segmentUntrimmedRaw(supplied[0]) !== `CCI${separator}${separator}Z13`
        || cav?.tag === 'CAV' && own[index + 2]?.tag === 'CAV') return null
      if (cav?.tag === 'CAV') {
        const value = segmentComposite(cav, 1, una)
        if (segmentElementCount(cav, una) > 1 || value.length > 5 || value.slice(1).some(part => part !== '')
          || value[0] && segmentUntrimmedRaw(cav) !== `CAV${separator}${value[0]}${una.componentDataElementSeparator.repeat(value.length - 1)}`) return null
        reason = value[0] ?? ''
      }
    }
    if (catalogue.subtypeRules.some(rule => rule.transactionReasonCode === reason)) reasons.add(reason)
    else wrongSubtype = true
    const references = own.filter(token => token.tag === 'RFF' && segmentComposite(token, 1, una)[0] === 'LI')
    wrongReference ||= permission && (!references.length || references.length === 1 && !segmentComposite(references[0], 1, una)[1]?.trim())
      || messageCode === 'Z15' && references.length > 1
    missingIdentity ||= !itemId?.trim() && reason !== 'Z96'
  }
  const [reason] = reasons
  if (reasons.size !== 1 || !sequence && !wrongReference && !missingIdentity && !wrongSubtype) return null

  if (parseSourceReceiptInstant(input.receivedAt) === null) throw new Error('rejected_original_birth_receipt_clock_invalid')
  const evidence = await resolveCanonicalRulePack({ family: 'PRODAT', messageCode, transactionSubtype: reason,
    applicationReference: application[0], direction: 'inbound', businessDate: stockholmBusinessDate(new Date(input.receivedAt)) })
  if (association[4] !== evidence.unhAssociationCode) throw new Error('rejected_original_birth_association_mismatch')
  if (!evidence.databaseProfileKey) throw new Error('rejected_original_birth_database_profile_key_missing')
  return {
    canonical_rule_pack_id: evidence.rulePackId, rule_profile_key: evidence.databaseProfileKey,
    rule_profile_version_id: evidence.messageProfileId, rule_profile_version: evidence.originalVersion,
    rule_pack_checksum: evidence.sourceHash,
    rule_pack_snapshot: { ...evidence.originalSnapshot, profileKey: evidence.databaseProfileKey,
      profileVersionId: evidence.messageProfileId, version: evidence.originalVersion, checksum: evidence.sourceHash },
  }
}
