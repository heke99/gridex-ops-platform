// R44.3 rad 302 (R25) och J13: nominell löptid för bolagets eget systemcertifikat för PRODAT.
//
// Utfärdandet styr. Det kan inte läsas ur certifikatet, så en person registrerar det med
// referens till utfärdarens besked och reviewSystemCertificate avgör. Certifikatets egna
// notBefore och notAfter läses ur den publika delen, låses och ändras aldrig. Prövningen
// godkänner inte certifikatet för användning och skickar ingenting.
//
// Certifikatsidorna kan anropa recordSystemCertificateIssue när ett nytt certifikat
// installeras. Ett plattformsgemensamt certifikat har inget bolag att spara prövningen på;
// där används systemCertificateLifetime och anroparen sparar svaret i sitt eget ärende.
import { z } from 'zod'
import { reviewRulesFor, type ReviewRules } from '@/lib/ediel/reviews/reviewRules'
import { actOnRuleReview, recordRuleReview, reviewRpc, RULE_REVIEW_EDITION, type RuleReviewReceipt } from '@/lib/ediel/reviews/ruleReviewStore'
import { parsePublicCertificate, type ParsedPublicCertificate } from '@/lib/ediel/security/certificateCdp'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant, stockholmDateTimeInputToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

export const SYSTEM_CERTIFICATE_RULE = 'J13'
const SUBJECT = 'system_certificate'

const issueSchema = z.strictObject({
  issuedOn: z.string().refine(value => { try { return strictIsoDate(value) === value } catch { return false } }),
  reference: z.string().trim().min(1).max(300),
})
export type SystemCertificateIssue = z.infer<typeof issueSchema>

/** Löptiden enligt utfärdandedagen, tillsammans med certifikatets oförändrade giltighet. */
export function systemCertificateLifetime(input: {
  ownerId: string, environment: 'test' | 'production', certificateId: string, certificate: ParsedPublicCertificate, issue: SystemCertificateIssue
}, rules: ReviewRules = reviewRulesFor(RULE_REVIEW_EDITION)) {
  const { certificate, issue } = input
  // Gäller varken rotcertifikat eller spärrlistor.
  if (certificate.isCa) return null
  const scope = { companyId: input.ownerId, environment: input.environment, caseId: input.certificateId, legalPartyId: input.ownerId, objectId: certificate.fingerprintSha256 }
  return rules.reviewSystemCertificate(scope, { ...scope, at: stockholmDateTimeInputToUtc(`${issue.issuedOn}T00:00`, null), reference: issue.reference,
    kind: 'PRODAT-system', verified: true, notBefore: certificate.notBefore, notAfter: certificate.notAfter })
}

type OwnCertificate = { id: string, environment: 'test' | 'production', certificate: ParsedPublicCertificate }
async function readOwnCertificate(companyId: string, certificateId: string): Promise<OwnCertificate | null> {
  if (!isUuid(certificateId)) return null
  // Bara publika kolumner. Lägg aldrig till p12_*, private_key_*, secret_* eller password_*.
  const { data, error } = await tenantSelect(companyId, 'ediel_certificates', 'id,company_id,environment,usage,public_certificate_pem').eq('id', certificateId).maybeSingle()
  if (error) throw error
  const row = data as unknown as { id: string, company_id: string | null, environment: string, usage: string | null, public_certificate_pem: string | null } | null
  if (row?.company_id !== companyId || !row.public_certificate_pem || !['inbound_private', 'sender_signing'].includes(row.usage ?? '')
    || (row.environment !== 'test' && row.environment !== 'production')) return null
  return { id: row.id, environment: row.environment, certificate: parsePublicCertificate(row.public_certificate_pem) }
}

async function save(companyId: string, own: OwnCertificate, actorUserId: string | null): Promise<RuleReviewReceipt> {
  const { certificate } = own
  const subjectKey = `${own.id}:${certificate.fingerprintSha256}`
  const { data, error } = await tenantSelect(companyId, 'ediel_rule_reviews', 'documentation,rule_edition').eq('rule_id', SYSTEM_CERTIFICATE_RULE)
    .eq('subject_type', SUBJECT).eq('subject_key', subjectKey).maybeSingle()
  if (error) throw error
  const row = data as { documentation: unknown, rule_edition: string } | null
  const rules = reviewRulesFor(row ? row.rule_edition : RULE_REVIEW_EDITION)
  const issue = issueSchema.safeParse(row?.documentation).data ?? null
  const lifetime = issue && systemCertificateLifetime({ ownerId: companyId, environment: own.environment, certificateId: own.id, certificate, issue }, rules)
  return recordRuleReview(companyId, actorUserId, {
    evaluatedEdition: rules.reference, environment: own.environment, ruleId: SYSTEM_CERTIFICATE_RULE, subjectType: SUBJECT, subjectKey,
    status: !issue ? 'watch' : lifetime ? 'observed' : 'action_required',
    inputRefs: { certificateId: own.id, serialNumber: certificate.serialNumber, issuedOn: issue?.issuedOn ?? null, issueReference: issue?.reference ?? null },
    outcome: { result: !issue ? 'certificate_issue_not_proven' : lifetime ? 'certificate_lifetime_reviewed' : 'certificate_issue_not_consistent',
      nominalYears: lifetime?.nominalYears ?? null, notBefore: certificate.notBefore, notAfter: certificate.notAfter,
      authorizesUse: false, automaticChangeBlocked: true, canSend: false, grantAccess: false },
    lockedFacts: { notBefore: certificate.notBefore, notAfter: certificate.notAfter },
  })
}

/** Registrerar det styrkta utfärdandet för ett eget certifikat och prövar löptiden. */
export async function recordSystemCertificateIssue(input: { companyId: string, certificateId: string, actorUserId: string, issue: unknown }): Promise<RuleReviewReceipt> {
  const issue = issueSchema.parse(input.issue)
  if (issue.issuedOn > stockholmDateForInstant(new Date().toISOString())) throw new Error('ediel_rule_review_invalid')
  const own = await readOwnCertificate(input.companyId, input.certificateId)
  if (!own) throw new Error('ediel_rule_review_not_found')
  const review = await save(input.companyId, own, input.actorUserId)
  await actOnRuleReview(input.companyId, input.actorUserId, review.id, { action: 'document', input: { documentation: issue } })
  return save(input.companyId, own, input.actorUserId)
}

/** Schemalagt: egna certifikat vars utfärdande inte är registrerat blir synliga en gång. */
export async function sweepSystemCertificates(input: { limit?: number } = {}) {
  const { data, error } = await reviewRpc('gridex_system_certificate_candidates_v1', { p_limit: input.limit ?? 100 })
  if (error) throw error
  const result = { reviewed: 0, failed: 0 }
  for (const row of (data ?? []) as { company_id: string, certificate_id: string }[]) {
    try {
      const own = await readOwnCertificate(row.company_id, row.certificate_id)
      if (!own) continue
      await save(row.company_id, own, null)
      result.reviewed += 1
    } catch (cause) {
      result.failed += 1
      console.warn('[system-certificate] Certifikatet kunde inte prövas', row.certificate_id, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
    }
  }
  return result
}
