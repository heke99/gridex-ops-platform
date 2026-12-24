// Omprövning väljer med hela den sparade referensen, även manifestets kontrollsumma.
// Utgåvorna delar i dag beräkningarna nedan och samma lydelse av EIFS 2025:1.
// Nya beräkningar kan knytas till sin utgåva utan att äldre ärenden flyttas.
import { getRule } from '@/lib/ediel/rules/registry'
import { reviewApplication } from '@/lib/ediel/rulebook/applicationReview'
import { reviewMetering } from '@/lib/ediel/operations/meteringDeadlines'
import { reviewDelegation } from '@/lib/ediel/operations/transitions166'
import { reviewSystemCertificate } from '@/lib/ediel/operations/messages166'
import { EIFS_2025_1_SOURCE as source, eifs20251Provision } from '@/lib/ediel/rulebook/eifs20251'
import { energySharingStartWindow } from '@/lib/ediel/energySharing/startWindow'
import { switchTimeline, switchProcessLimit, type RuleEdition } from '@/lib/ediel/rulebook/r443'
import { reviewRpc, ruleEditionReference, RULE_REVIEW_EDITION } from './ruleReviewStore'

const common = { reviewApplication, reviewMetering, reviewDelegation, reviewSystemCertificate, source, eifs20251Provision,
  energySharingStartWindow, switchTimeline, switchProcessLimit, getRule }
const registered = {
  'R44.3': { ...common, reference: ruleEditionReference('R44.3') },
  'R44.5.6': { ...common, reference: ruleEditionReference('R44.5.6') },
} satisfies Record<RuleEdition, typeof common & { reference: string }>
export type ReviewRules = typeof registered[RuleEdition]

export function reviewRulesFor(reference: string): ReviewRules {
  const match = Object.values(registered).find(rules => rules.reference === reference)
  if (!match) throw new Error('ediel_rule_review_edition_unknown')
  return match
}

/** En läsning per objekt. Bara en regel som inte har en rad än får den aktiva utgåvan. */
export async function rulesForSubject(companyId: string, subjectType: string, subjectKey: string) {
  const { data, error } = await reviewRpc('gridex_ediel_rule_review_editions_v1', {
    p_company_id: companyId, p_subject_type: subjectType, p_subject_key: subjectKey,
  })
  if (error) throw error
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('ediel_rule_review_result_invalid')
  const editions = data as Record<string, string>
  return (ruleId: string) => reviewRulesFor(Object.hasOwn(editions, ruleId) ? editions[ruleId] : RULE_REVIEW_EDITION)
}
