import { canonicalAckRequirementsForFamilyCode } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import { localEdifactDateTimeToUtc } from '@/lib/ediel/utilts/timezone'
import { instant } from '@/lib/ediel/rules/tid'
import { instantMicros } from '@/lib/time/instantMicros'
import { boundDay, boundTime, present, validScope, type ReviewEvent, type ReviewScope } from './deadlineEvidence'

function strictTime(value: string) {
  if (!present(value)) return null
  try {
    instant(value)
    return instantMicros(value)
  } catch { return null }
}

type Series = ReviewScope & {
  role: 'DDQ' | 'DGI', purpose: string, actor: string, start: string, end: string,
  product: 'E66-energy' | 'E66-peak' | 'E66-timed-peak' | 'S02-daily' | 'S02-monthly'
}
type Terms = Series & {
  agreement: 'AV01' | 'AV10' | 'AV11' | 'ordinary', verified: boolean, reference: string, permission: string | null
}
const keys = ['companyId', 'environment', 'caseId', 'legalPartyId', 'objectId', 'role', 'purpose', 'actor', 'start', 'end', 'product'] as const
const agreements = {
  'E66-energy': 'AV01', 'E66-peak': 'AV10', 'E66-timed-peak': 'AV10', 'S02-daily': 'AV11', 'S02-monthly': 'ordinary',
} as const

// AV01, AV10 and AV11. Compare qualified, current terms for exactly one
// observation. Syntax/receipt requirements survive an operational hold.
// A matching product never authorizes import, dispatch or subsequent access.
export function reviewSeriesAgreement(series: Series, terms: readonly Terms[]) {
  if (!present(series?.product) || !Object.hasOwn(agreements, series.product)) {
    return { status: 'held', importAllowed: false, externalCode: null, ack: null } as const
  }
  const code = series.product === 'S02-daily' || series.product === 'S02-monthly' ? 'S02' : 'E66'
  const ack = canonicalAckRequirementsForFamilyCode({ family: 'UTILTS', code })
  const held = { status: 'held', importAllowed: false, externalCode: null, ack } as const
  if (!validScope(series) || !keys.every(key => present(series[key])) || !['DDQ', 'DGI'].includes(series.role)
    || !Array.isArray(terms) || !terms.length) return held
  const start = strictTime(series.start), end = strictTime(series.end)
  if (start === null || end === null || end <= start) return held
  let term: Terms | undefined
  for (const candidate of terms) {
    // An unidentifiable row (including an array hole) cannot be proven
    // unrelated. Never discard it to make another agreement look unique.
    if (!validScope(candidate) || !keys.every(key => present(candidate[key]))
      || !present(candidate.agreement)) return held
    if (!keys.every(key => candidate[key] === series[key]) || candidate.agreement !== agreements[series.product]) continue
    if (term) return held
    term = candidate
  }
  if (!term || term.verified !== true || !present(term.reference)
    || (series.role === 'DGI' && !present(term.permission))) return held
  return { ...held, status: 'matched' as const }
}

// K06/K07. The wall labels here are Swedish standard time, not civil
// Stockholm time. Keep the separately evidenced report instant unchanged.
export function measurementQuarter(scope: ReviewScope, localStart: string, report: ReviewEvent) {
  try {
    boundTime(scope, report)
    if (!/^\d{4}-\d\d-\d\dT\d\d:(00|15|30|45):00$/.test(localStart)) return null
    const start = localEdifactDateTimeToUtc(localStart, { raw: '+0100', offsetMinutes: 60, format: '406' })
    if (!start || instant(localStart + '+01:00').iso !== start) return null
    return { start, end: new Date(instant(start).epochMs + 900_000).toISOString(), reportedAt: report.at }
  } catch { return null }
}

type Customer = { customer: string, grid: string }
// T.09. Return only the protected wire segment to the caller. No fallback
// to a birth date or unverified ordinary ID, no ID in errors or review logs.
export function protectedCustomerNad(
  scope: ReviewScope & Customer & { variant: 'Z03L' | 'Z03LK', alternateAllowed: boolean, ordinaryAbsent: boolean },
  proof: ReviewEvent & Customer & { value: string, verified: boolean }, name: string,
) {
  try {
    boundTime(scope, proof)
    if (!['Z03L', 'Z03LK'].includes(scope.variant) || scope.alternateAllowed !== true || scope.ordinaryAbsent !== true
      || !present(scope.customer) || !present(scope.grid) || proof.customer !== scope.customer || proof.grid !== scope.grid
      || proof.verified !== true || !present(proof.value) || !present(name)) return null
    return prodatCustomerNadSegment({ customerName: name, customerId: proof.value, idAgency: '89' })
  } catch { return null }
}

// J13. The caller must establish the issuance event independently from
// validity, lookup time and CRL evidence. Never calculate a replacement expiry.
export function reviewSystemCertificate(scope: ReviewScope, issue: ReviewEvent & {
  kind: 'PRODAT-system', verified: boolean, notBefore: string, notAfter: string
}) {
  try {
    const issued = boundDay(scope, issue)
    const start = strictTime(issue.notBefore), end = strictTime(issue.notAfter)
    if (issue.kind !== 'PRODAT-system' || issue.verified !== true || start === null || end === null
      || end <= start || end <= boundTime(scope, issue)) return null
    return { nominalYears: issued < '2027-01-07' ? 5 : 2, notBefore: issue.notBefore,
      notAfter: issue.notAfter, authorizesUse: false }
  } catch { return null }
}
