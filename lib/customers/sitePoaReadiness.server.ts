import 'server-only'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import {
  derivePowerOfAttorneyLifecycleStatus, hasExternallySendablePoa, hasLegalPoaAcceptance,
  unknownSitePoaReadiness, type CustomerCardPoaReadiness, type SitePoaReadiness, type SitePoaScope,
} from '@/lib/customers/poaReadiness'
import { selectCustomerCardMeteringPoint } from '@/lib/customers/customerCardSnapshot'
import { manualPoaIsCurrentlyValid, manualPoaPurposeDecision } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'

type Row = Record<string, unknown>
export type SitePoaReadContext = {
  companyId: string
  customerId: string
  actor: { id: string; companyId: string | null; isPlatformAdmin: boolean; canOperate: boolean | null }
  asOf: string
  parentCoverage: 'complete' | 'partial' | 'unknown'
  customerIdentity?: string | null
}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const known = (row: Row, field: string): boolean => Object.hasOwn(row, field) && row[field] !== undefined
const validNullableDate = (value: unknown): boolean => value === null
  || (typeof value === 'string' && Number.isFinite(Date.parse(value)))
const createdAtMs = (row: Row): number => {
  const parsed = typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number.NaN
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}
/** created_at desc, id desc: the same deterministic order as the site process context. */
const newestFirst = (a: Row, b: Row): number => {
  const left = createdAtMs(a), right = createdAtMs(b)
  if (left !== right) return right > left ? 1 : -1
  const leftId = String(a.id ?? '').toLowerCase(), rightId = String(b.id ?? '').toLowerCase()
  return leftId === rightId ? 0 : leftId < rightId ? 1 : -1
}

/** Synchronous composition of the existing send guards; performs no I/O. */
export function buildSitePoaReadiness(input: {
  site: CustomerSiteRow | null
  meteringPoint?: MeteringPointRow | null
  powersOfAttorney: Row[]
  scope: SitePoaScope
  context: SitePoaReadContext
}): SitePoaReadiness {
  const { site, context, scope } = input
  const result = unknownSitePoaReadiness({ scope, companyId: context.companyId, customerId: context.customerId,
    siteId: site?.id, meteringPointId: input.meteringPoint?.id, asOf: context.asOf })
  result.parentCoverage = context.parentCoverage
  result.actorId = text(context.actor?.id)
  const now = new Date(context.asOf)
  if (!Number.isFinite(now.getTime()) || !site || !text(site.id) || !text(context.companyId) || !text(context.customerId)
    || site.company_id !== context.companyId || site.customer_id !== context.customerId) return result
  const actorQualified = Boolean(result.actorId && context.actor && typeof context.actor.canOperate === 'boolean'
    && (context.actor.companyId === context.companyId || context.actor.isPlatformAdmin === true))
  const point = input.meteringPoint
  if (point && (!text(point.id) || point.site_id !== site.id || point.company_id !== context.companyId || point.customer_id !== context.customerId)) return result

  // Owner decision 2026-12-19 (2v): for facility information a fullmakt of the
  // same company and customer without a facility link covers every facility of
  // that customer (poaFacilityCoverage.ts, the rule the send path applies); each
  // use is still bound to this one facility. Supplier switch stays bound to the
  // facility, as the Z03 send gate requires. Newest first: the newest valid
  // fullmakt wins over an older site-bound one.
  // A row that names this facility but whose facility facts contradict (the
  // other link field or the frozen acceptance record names another facility)
  // is kept and held below instead of being read as absent.
  const coverage = (row: Row) => poaCoversFacility(row, { companyId: context.companyId, customerId: context.customerId, siteId: site.id })
  const covers = (row: Row) => coverage(row).ok
  // Supplier switch: bound to this facility, and the frozen acceptance record
  // must name it too (a frozen approval for another facility is held).
  const boundToSite = (row: Row) => { const result = coverage(row); return result.ok && result.coverage === 'site' }
  const namesSite = (row: Row) => (text(row.site_id) ?? text(row.customer_site_id)) === site.id
  const matching = input.powersOfAttorney.filter(row => row && typeof row === 'object'
    && row.company_id === context.companyId && row.customer_id === context.customerId
    && (namesSite(row) || (scope === 'facility_information_lookup' && covers(row))))
    .sort(newestFirst)
  const switchSelectionKnown = matching.every(row => typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at)))
  const switchPrerequisite = scope === 'supplier_switch' && switchSelectionKnown
    ? evaluateSiteSwitchReadiness({ site, meteringPoints: point ? [point] : [],
      powersOfAttorney: matching as unknown as PowerOfAttorneyRow[], now }) : null
  let purposeReview = false
  for (const row of matching) {
    const poaId = text(row.id)
    if (!poaId) continue
    const legallyAccepted = hasLegalPoaAcceptance(row)
    const evidenceComplete = hasExternallySendablePoa(row, { customerIdentity: context.customerIdentity })
    const lifecycle = derivePowerOfAttorneyLifecycleStatus(row, { now })
    // Unknown omitted columns cannot stand in for explicit nullable facts.
    const complete = ['status', 'scope', 'scope_summary', 'valid_from', 'valid_to', 'valid_until', 'revoked_at', 'expires_at',
      'signed_at', 'accepted_at', 'legal_text_version_id', 'evidence_payload', 'fullmakt_snapshot',
      'signer_name', 'signer_identity_number', 'method', 'document_id', 'document_path', 'source']
      .every(field => known(row, field))
      && ['valid_from', 'valid_to', 'valid_until', 'expires_at', 'revoked_at', 'signed_at', 'accepted_at'].every(field => validNullableDate(row[field]))
      && !(text(row.site_id) && text(row.customer_site_id) && text(row.site_id) !== text(row.customer_site_id))
      && (scope === 'facility_information_lookup' ? covers(row) : boundToSite(row))
    const acceptedForOperation = scope === 'supplier_switch' ? row.status === 'signed'
      : ['signed', 'active', 'accepted'].includes(String(row.status))
    const purpose = manualPoaPurposeDecision(row, scope).decision
    const otherwiseUsable = complete && actorQualified && context.actor.canOperate === true && legallyAccepted && evidenceComplete
      && acceptedForOperation && manualPoaIsCurrentlyValid(row, now)
    // AVT-079: a purpose the send path routes to manual review is its own
    // state, shown only when nothing else about the fullmakt is wrong.
    if (otherwiseUsable && purpose === 'review') purposeReview = true
    const usableNow = complete && actorQualified ? otherwiseUsable && purpose === 'allowed'
      && (scope !== 'supplier_switch' || Boolean(switchPrerequisite && switchPrerequisite.latestPowerOfAttorneyId === poaId
        && !switchPrerequisite.issues.some(issue => issue.code.startsWith('power_of_attorney_')))) : null
    result.rows.push({ poaId, legallyAccepted, evidenceComplete, lifecycle, usableNow })
  }
  result.legallyAccepted = result.rows.some(row => row.legallyAccepted)
  result.evidenceComplete = result.rows.some(row => row.evidenceComplete)
  const usable = result.rows.find(row => row.usableNow === true)
  if (usable) {
    result.kind = 'ready'; result.usableNow = true; result.powerOfAttorneyId = usable.poaId
    result.explanation = 'Fullmakten är giltig för vald anläggning och åtgärd. Övriga villkor kontrolleras igen när åtgärden körs.'
  } else if (actorQualified && context.actor.canOperate === false) {
    result.kind = 'blocked'; result.usableNow = false
    result.explanation = 'Din aktuella behörighet tillåter inte att starta åtgärden.'
  } else if (purposeReview) {
    if (context.parentCoverage === 'complete' && result.rows.every(row => row.usableNow !== null)) {
      result.kind = 'blocked'; result.usableNow = false
    }
    result.explanation = 'Fullmaktens signerade ändamål behöver granskas: ändamålslistan saknas eller uppgifterna motsäger varandra. Granska fullmakten innan åtgärden startas.'
  } else if (actorQualified && context.parentCoverage === 'complete' && result.rows.every(row => row.usableNow !== null)) {
    result.kind = 'blocked'; result.usableNow = false
    result.explanation = 'Giltig fullmakt med komplett underlag för vald anläggning och åtgärd saknas. Granska eller förnya fullmakten.'
  }
  return result
}

/** Fan out already-qualified actor facts; no per-site authority reads or I/O. */
export function buildCustomerCardSitePoaReadiness(input: {
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  powersOfAttorney: Row[]
  context: SitePoaReadContext
}): Record<string, CustomerCardPoaReadiness> {
  return Object.fromEntries(input.sites.map(site => {
    const shared = { site, meteringPoint: selectCustomerCardMeteringPoint(site, input.meteringPoints),
      powersOfAttorney: input.powersOfAttorney, context: input.context }
    return [site.id, {
      facility: buildSitePoaReadiness({ ...shared, scope: 'facility_information_lookup' }),
      supplierSwitch: buildSitePoaReadiness({ ...shared, scope: 'supplier_switch' }),
    }]
  }))
}
