// r4456: 6.5, 10.3, M05, M08, M13, B.Q20, J12, J13, T25, T05, KQ7
import { reviewApplication } from '@/lib/ediel/rulebook/applicationReview'
import { reviewSystemCertificate } from '@/lib/ediel/operations/messages166'
import { reviewMetering } from '@/lib/ediel/operations/meteringDeadlines'
import { selectRegulationSource } from '@/lib/ediel/operations/regulationSourceReview'
import { reviewZ03lDeadlines } from '@/lib/ediel/operations/z03lDeadlineWatch'
import { companyA, uid } from './ruleReviewDb'

const subjectType = 'metering_series_watch'
const scope = { company: companyA, principal: '11111', counterpart: '91100', object: 'punkt', series: 'serie', environment: 'test', role: 'DDQ' } as const
const proof = { scope, source: 'mätning', applicable: true }
export const watch = reviewMetering(scope, { ...proof, event: { rule: 'M05', day: '2026-12-01', dailyQuarter: true, visit: false, fuse: null } })

// Hämta nycklarna ur regelmotorerna så ett nytt bedömningsfält inte förbises.
const producer = reviewApplication({ tenant: companyA, principal: '11111', counterpart: '91100', point: 'punkt', reference: 'ärende', environment: 'test' },
  { kind: 'producer', operation: 'start', mandate: null })
const deadlines = reviewZ03lDeadlines({ sentAt: '2027-02-01T10:00:00Z', originalMessageId: uid(10), withdrawn: false,
  meteringPointId: null, environment: 'test', receipts: [{ id: uid(99), receivedAt: '2027-02-01T10:01:00Z', family: 'CONTRL', outcome: 'positive', rawPayload: null }],
  confirmations: [] }, '2027-02-03T10:00:00Z')
const certificateScope = { companyId: companyA, environment: 'test', caseId: uid(51), legalPartyId: companyA, objectId: uid(52) } as const
const certificate = reviewSystemCertificate(certificateScope, { ...certificateScope, kind: 'PRODAT-system', verified: true,
  at: '2026-12-01T10:00:00Z', reference: 'underlag', notBefore: '2026-12-01T10:00:00Z', notAfter: '2027-01-01T10:00:00Z' })
const verdicts = [
  { ruleId: 'B.Q20', subjectType: 'producer_application', outcome: producer },
  { ruleId: 'J12', subjectType: 'regulation_source', outcome: selectRegulationSource({
    companyId: companyA, environment: 'test', now: '2027-01-02T10:00:00Z', recheck: null }) },
  { ruleId: 'J13', subjectType: 'system_certificate', outcome: certificate! },
  { ruleId: 'M05', subjectType, outcome: watch },
  { ruleId: 'M08', subjectType: 'meter_reading_series', outcome: reviewMetering(scope, {
    ...proof, event: { rule: 'M08', day: '2026-12-01', detectedOn: '2026-12-02' } }) },
  { ruleId: 'M13', subjectType: 'meter_reading_series', outcome: reviewMetering(scope, {
    ...proof, event: { rule: 'M13', month: '2026-01', correctedAt: '2026-02-01T12:00:00Z', preliminaryAt: '2026-12-21T12:00:00Z', target: '2027-01' } }) },
  ...deadlines.map(item => ({ ruleId: item.rule, subjectType: 'outbound_request', outcome: item.outcome })),
]
const fixed = ['canSend', 'grantAccess', 'availabilityMessageId', 'notBefore', 'notAfter', 'authorizesUse']
export const changes = verdicts.flatMap(item => Object.keys(item.outcome).filter(key => !fixed.includes(key)).map(key => ({ ...item, key })))
