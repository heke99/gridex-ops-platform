import { selectTenantUsableGridOwners } from '@/lib/grid-owners/platformGridOwnerResolver'
import { z } from 'zod'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { utiltsIssuerIdentityFacts } from '@/lib/ediel/utilts/issuerIdentityAuthority'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { present } from './statutoryReview'
import { resolveCanonicalTenantEdielIdentityWithEvidence, tenantHasMarketRole } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { createIdentityEvaluation } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'
import { createHash } from 'node:crypto'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { supportedUtiltsConsumptionIdentity } from '@/lib/ediel/utilts/consumptionIdentity'
import { legalParty, singleMessage } from '@/lib/ediel/utilts/receivedStructuralSources'
import { canonicalUtiltsTransactions, inUtiltsHeaderSlot, isUtiltsE5SE5A, observationTimezone, utiltsHeaderDtm } from '@/lib/ediel/utilts/canonicalObservationScope'
import { localEdifactDateTimeToUtc } from '@/lib/ediel/utilts/timezone'
import { storedS02Forecast, storedUtiltsConsumptionVersionState } from '@/lib/ediel/utilts/transactionPersistence'
import { s02ReceiptReview } from './s02ReceiptReview'
import { reviewS02Settlement } from './s02SettlementReview'

type Receipt = Parameters<typeof s02ReceiptReview>
type Settlement = Parameters<typeof reviewS02Settlement>

// Internal, same-execution comparison only. The caller must supply reviewed
// mandate and terms. Neither a saved report nor transport IDs grant authority.
export async function reviewReferredS02(message: Receipt[0], dispositions: Receipt[1], results: Receipt[2],
  index: number, context: Settlement[0], terms: Settlement[2]) {
  return reviewQualifiedS02(message, dispositions, results, index, context, terms)
}

async function reviewQualifiedS02(message: Receipt[0], dispositions: Receipt[1], results: Receipt[2],
  index: number, context: Settlement[0], terms: Settlement[2], onConflict?: (index: number) => void, onUnavailable?: (index: number) => void) {
  const held = { status: 'held', importAllowed: false, externalCode: null } as const
  if (context.companyId !== message.company_id || context.environment !== message.environment ||
    context.caseId !== message.id || context.identityAgency !== '9' || context.role !== 'DDQ' ||
    !message.raw_payload || !s02ReceiptReview(message, dispositions, results)?.transactions.some(t => t.transactionIndex === index)) return held
  const raw = message.raw_payload
  const row = results.find(item => item.transactionId === dispositions[index].transactionId)
  if (!row || storedUtiltsConsumptionVersionState(row, message.id) !== 'current') return held
  const tx = storedS02Forecast(row, message.id, createHash('sha256').update(raw).digest('hex'), index)
  if (!tx || !Array.isArray(terms)) return held
  const scope = { ...context }
  const agreements = terms.map(term => ({ ...term }))
  try {
    const ast = singleMessage(raw, 'UTILTS')
    const point = supportedUtiltsConsumptionIdentity(raw, index)
    if (!ast || !point || point.point !== tx.externalMeteringPointId || point.transactionId !== tx.transactionId ||
      legalParty(ast, 'MS', 'IDE', ['SVK', '260']) !== scope.actor ||
      legalParty(ast, 'MR', 'IDE', ['SVK', '260']) !== scope.legalPartyId) return held
    const wire = tokenizeEdifact(raw)
    const { segments, una } = wire
    const application = segmentComposite(segments[0], 7, una)
    if (application.length !== 1 || application[0] !== '23-DDQ-S02-S' || !isUtiltsE5SE5A(segments[1], una)) return held
    const header = segments.slice(0, segments.findIndex(s => s.tag === 'IDE'))
    const roles = header.filter(s => s.tag === 'NAD' && !['MS','MR'].includes(segmentComposite(s, 1, una)[0]))
    if (roles.length !== 1 || roles[0].elements.length !== 2 || roles[0].elements[1] !== 'DDQ') return held
    const physical = canonicalUtiltsTransactions(segments.slice(1), una, 0)[index]
    const timezone = observationTimezone(wire)
    if (!physical || physical.transactionId !== tx.transactionId || !timezone) return held
    const lines = physical.segments.filter(segment => segment.tag === 'LIN')
    if (lines.length !== 1 || !inUtiltsHeaderSlot(physical, lines[0])) return held
    const product = segmentComposite(lines[0], 3, una)
    if (product.length !== 4 || !product[0] || product[0] !== tx.productId ||
      product[1] !== '' || product[2] !== '' || product[3] !== '9') return held
    const period = utiltsHeaderDtm(physical, '324', una)
    const resolution = utiltsHeaderDtm(physical, '354', una)
    if (resolution?.value !== '1' || resolution.format !== '802' || period?.format !== '719' || !/^\d{24}$/.test(period.value)) return held
    const time = (offset: number) => localEdifactDateTimeToUtc(period.value.slice(offset, offset + 12)
      .replace(/^(....)(..)(..)(..)(..)$/, '$1-$2-$3T$4:$5'), timezone)
    if (!tx.periodStart || !tx.periodEnd || time(0) !== tx.periodStart || time(12) !== tx.periodEnd) return held
    const received = message.message_received_at
    const receiver = segmentComposite(segments[0], 3, una)[0]
    if (!received || !receiver || receiver !== message.receiver_ediel_id) return held
    await assertEdielTenantActor({ companyId: scope.companyId, actorUserId: scope.actorUserId, permission: 'metering.write' })
    // Re-evaluate the selected transport actor at receipt and at review.
    // These are current registry reads, not proof of historical knowledge.
    let legalActor: string | undefined
    for (const asOf of [received, new Date().toISOString()]) {
      const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence({
        companyId: scope.companyId, environment: scope.environment, asOf, requireExactCounts: true,
      })
      if (evidence.completeness !== 'exact_count' || identity.companyId !== scope.companyId ||
        identity.environment !== scope.environment || identity.legalEdielId !== scope.legalPartyId ||
        !identity.legalActorId || (legalActor && legalActor !== identity.legalActorId) ||
        !tenantHasMarketRole(identity, 'electricity_supplier') || identity.transportEdielId !== receiver) return held
      legalActor = identity.legalActorId
      if (identity.representedByTransportAgent === false) {
        if (identity.transportRelationId !== null || identity.transportActorId !== legalActor ||
          receiver !== identity.legalEdielId) return held
      } else {
        if (identity.representedByTransportAgent !== true || !identity.transportRelationId ||
          !identity.transportActorId || identity.transportActorId === legalActor || receiver === identity.legalEdielId) return held
        const at = createIdentityEvaluation(asOf, true, true)
        const active = evidence.records.transportIdentifiers.filter(record => at.active(record, true))
        if (active.length !== 1 || active[0].is_verified !== true || active[0].identifier_value !== receiver) return held
      }
    }
    // R18. Only inspect the verified DDQ party and current source IDE. A switch
    // inside the interval can itself preclude a single covering supply period.
    if (onConflict || onUnavailable) {
      const request = {
        companyId: scope.companyId, environment: scope.environment, actorUserId: scope.actorUserId,
        customerId: scope.customerId, siteId: scope.siteId, meteringPointId: scope.meteringPointId,
        objectId: point.point, identityAgency: scope.identityAgency, legalNetwork: scope.actor,
        legalSupplier: scope.legalPartyId, receivedAt: received, periodStart: tx.periodStart, periodEnd: tx.periodEnd,
      }
      const conflict = await import('./s02SwitchDates')
        .then(({ hasConflictingS02Dates }) => hasConflictingS02Dates(request)).catch(() => null)
      if (conflict === true) onConflict?.(index)
      else if (conflict === null) onUnavailable?.(index)
    }
    return await reviewS02Settlement(scope, tx, agreements)
  } catch { return held }
}

type Select = ReturnType<ReturnType<typeof import('@/lib/supabase/service').supabaseService.from>['select']>
type Tables = import('@/supabase/database.types').Database['public']['Tables']
type Issuer = Parameters<typeof utiltsIssuerIdentityFacts>[0]

// Internal JSON contract for reviewed forecast terms. A capability flag
// alone is insufficient. Neither the terms nor customer links enter the report.
const id = z.string().refine(isEvidenceUuid)
const text = z.string().refine(present)
const forecastTerms = z.strictObject({
  version: z.literal(1), verified: z.literal(true), legalPartyId: text, actor: text, role: z.literal('DDQ'), purpose: z.literal('forecast'),
  series: z.array(z.strictObject({
    objectId: text, identityAgency: z.literal('9'), productId: text, start: text, end: text,
    product: z.enum(['S02-daily', 'S02-monthly']), agreement: z.enum(['AV11', 'ordinary']),
    customerId: id, siteId: id, meteringPointId: id,
  })),
})

export async function reviewRegisteredS02(original: Receipt[0], dispositions: Receipt[1], results: Receipt[2],
  actorUserId: string, policy: Issuer['policy'], authority: Issuer['authority'],
  onConflict?: (index: number) => void, onUnavailable?: (index: number) => void): Promise<number[]> {
  try {
    const message = { ...original }
    const { company_id: companyId, environment, raw_payload: raw } = message
    const receipt = s02ReceiptReview(message, dispositions, results)
    const received = parseSourceReceiptInstant(message.message_received_at)
    if (!receipt || !raw || !isEvidenceUuid(companyId) || !isEvidenceUuid(actorUserId) ||
      received === null || policy.code !== 'S02' || policy.direction !== 'inbound') return []
    const issuer = utiltsIssuerIdentityFacts({ message, policy, authority })
    if (issuer.status !== 'qualified' || issuer.messageReferenceCollision) return []
    const ast = singleMessage(raw, 'UTILTS')
    if (!ast) return []
    const actor = legalParty(ast, 'MS', 'IDE', ['SVK', '260'])
    const legalPartyId = legalParty(ast, 'MR', 'IDE', ['SVK', '260'])
    if (!actor || !legalPartyId) return []
    await assertEdielTenantActor({ companyId, actorUserId, permission: 'metering.write' })
    const db = tenantDb(companyId)
    const owners = await selectTenantUsableGridOwners<Pick<Tables['grid_owners']['Row'], 'platform_market_actor_id'>>({
      companyId, select: 'platform_market_actor_id', match: { environment, is_active: true, ediel_id: actor },
    })
    const network = owners.length === 1 ? owners[0].platform_market_actor_id : null
    if (!isEvidenceUuid(network)) return []
    const checkedAt = new Date().toISOString()
    const receivedAt = message.message_received_at!
    // Global directory has no company column. Require the exact identifier
    // selected by the tenant's owner at both receipt and review.
    // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: Aktörskatalogen är gemensam och identiteten matchas mot bolagets nätägare.
    const directory = await db.unscoped().from('platform_actor_identifiers')
      .select('actor_id,valid_from,valid_to', { count: 'exact' })
      .eq('identifier_value', actor).eq('is_verified', true)
      .in('identifier_type', ['EdielId', 'ediel_id', 'edielid'])
    if (directory.error || !directory.data || directory.count !== directory.data.length) return []
    for (const at of [receivedAt, checkedAt]) {
      const evaluation = createIdentityEvaluation(at, true, true)
      const active = directory.data.filter(r => evaluation.active(r, true))
      if (active.length !== 1 || active[0].actor_id !== network) return []
    }
    const { utiltsBilateralKapabilitet } = await import('@/lib/ediel/utilts/bilateralaAvtal')
    // Require one row across the full interval. A later overlapping
    // agreement must also participate in maybeSingle's ambiguity check.
    const agreement = await (db.from('tenant_bilateral_agreements')
      .select('id,source_reference,valid_from,valid_to,terms') as Select)
      .eq('environment', environment).eq('counterparty_actor_id', network)
      .eq('capability_code', utiltsBilateralKapabilitet('S02')).eq('is_enabled', true)
      .lte('valid_from', checkedAt).or('valid_to.is.null,valid_to.gt.' + receivedAt)
      .maybeSingle<Pick<Tables['tenant_bilateral_agreements']['Row'], 'id'|'source_reference'|'valid_from'|'valid_to'|'terms'>>()
    const row = agreement.data
    if (agreement.error || !row || !isEvidenceUuid(row.id) || !present(row.source_reference)) return []
    const start = parseSourceReceiptInstant(row.valid_from), end = parseSourceReceiptInstant(row.valid_to)
    const now = parseSourceReceiptInstant(checkedAt)
    if (start === null || now === null || received > now || start > received || start > now ||
      (row.valid_to !== null && (end === null || end <= received || end <= now))) return []
    const terms = forecastTerms.parse(row.terms)
    if (terms.actor !== actor || terms.legalPartyId !== legalPartyId) return []
    const matches: number[] = []
    const hash = createHash('sha256').update(raw).digest('hex')
    for (const { transactionIndex: index } of receipt.transactions) {
      if (issuer.transactionReferenceCollisions.some(c => c.transactionIndex === index)) continue
      const result = results.find(item => item.transactionId === dispositions[index].transactionId)
      const tx = result && storedS02Forecast(result, message.id, hash, index)
      if (!tx) continue
      const series = terms.series.filter(s => s.objectId === tx.externalMeteringPointId && s.productId === tx.productId &&
        s.start === tx.periodStart && s.end === tx.periodEnd)
      if (series.length !== 1) continue
      const scope = { ...series[0], actor, legalPartyId, companyId, environment, actorUserId, caseId: message.id, role: terms.role }
      const review = await reviewQualifiedS02(message, dispositions, results, index, scope,
        [{ ...scope, purpose: terms.purpose, verified: terms.verified, reference: row.source_reference, permission: null }], onConflict, onUnavailable)
      if (review.status === 'matched') matches.push(index)
    }
    return matches
  } catch { return [] }
}
