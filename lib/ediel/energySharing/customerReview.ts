import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { reviewSharingProfile, validSharingIdentifier, type SharingProof, type SharingTransaction } from './profileReview'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { isQualifiedCustomerMasterdataProjection, prepareCustomerMasterdataSource } from '@/lib/ediel/production/customerMasterdataSource'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'

export type SharingCustomerScope = {
  actorUserId: string
  companyId: string
  customerId: string
  environment: 'test' | 'production'
  profile: 'Z13S' | 'Z18S'
  principal: string
  counterpart: string
  point: string
  reference: string
  at: string
}

// The authenticated server actor must come from the session, never the proposed message.
// Bind the selected point locally. The customer RPC alone cannot establish point ownership.
const sharingBindings = new WeakMap<object, { actorUserId: string, point: string }>()

export async function prepareSharingCustomerSource(input: Pick<SharingCustomerScope, 'actorUserId' | 'companyId' | 'customerId' | 'environment' | 'point'> & { asOf: string }) {
  const { actorUserId, companyId, customerId, environment, asOf, point } = input
  if (!validSharingIdentifier(point) || point !== point.trim() || ![actorUserId, companyId, customerId].every(isEvidenceUuid)
    || !['test', 'production'].includes(environment) || parseSourceReceiptInstant(asOf) === null) return null
  // Current tenant inventory is a prerequisite only. It cannot prove historical
  // ownership, a DGI mandate or a right to disclose the customer's data.
  const readPointVersion = async () => {
    try {
      const { assertEdielTenantActor } = await import('@/lib/ediel/services/authorization')
      await assertEdielTenantActor({ companyId, actorUserId, permission: 'metering.read' })
      const { supabaseService } = await import('@/lib/supabase/service')
      const testData = environment === 'test'
      const { data: row, error } = await supabaseService.from('metering_points')
        .select('id,updated_at,company_id,customer_id,normalized_metering_point_id,ediel_metering_point_id,is_test_data,archived_at,closed_at,status,start_date,end_date')
        .eq('company_id', companyId).eq('customer_id', customerId).eq('normalized_metering_point_id', point)
        .eq('is_test_data', testData).is('archived_at', null).is('closed_at', null).maybeSingle()
      const day = stockholmDatum(instant(asOf))
      const validDay = (value: unknown): value is string => typeof value === 'string'
        && parseSourceReceiptInstant(value + 'T00:00:00Z') !== null
      if (error || !row || !isEvidenceUuid(row.id) || parseSourceReceiptInstant(row.updated_at) === null
        || row.company_id !== companyId || row.customer_id !== customerId
        || row.normalized_metering_point_id !== point || row.ediel_metering_point_id !== point
        || row.is_test_data !== testData || row.archived_at !== null || row.closed_at !== null
        || !['active', 'connected'].includes(row.status)
        || !validDay(row.start_date) || row.start_date > day
        || (row.end_date !== null && (!validDay(row.end_date) || row.end_date <= day))) return null
      return JSON.stringify([row.id, row.updated_at, row.status, row.start_date, row.end_date])
    } catch {
      return null
    }
  }
  const before = await readPointVersion()
  if (before === null) return null
  const projection = await prepareCustomerMasterdataSource({ actorUserId, companyId, customerId, environment, asOf })
  if (parseSourceReceiptInstant(projection.asOf) !== parseSourceReceiptInstant(asOf)) return null
  // Detect changes across the RPC. This does not replace an atomic check at use.
  if (await readPointVersion() !== before) return null
  const previous = sharingBindings.get(projection)
  if (previous && (previous.actorUserId !== actorUserId || previous.point !== point)) return null
  sharingBindings.set(projection, { actorUserId, point })
  return projection
}

type Evidence = {
  scope: SharingCustomerScope
  source: string
  sourceContextId: string
  sourceDigest: string
  role: string
  partyAndMandateVerified: boolean
  communicationVerified: boolean
  permissionBasisVerified: boolean
  endUserVerified: boolean
  disclosureAllowed: boolean
  personalIdAgreed: boolean
}

// P27 p. 81, F316. Assigned ISO 3166-1 alpha-2 identifiers only.
// Reproduce from iso-codes 4.18.0, iso_3166-1.json, sorted alpha_2.
// A new or private code requires review, never an automatic external rejection.
const assignedCountries = new Set([
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM',
  'BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX',
  'CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG',
  'GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR',
  'IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV',
  'LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE',
  'NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO',
  'RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF',
  'TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF',
  'WS YE YT ZA ZM ZW',
].join(' ').split(' '))

const keys = ['actorUserId', 'companyId', 'customerId', 'environment', 'profile', 'principal', 'counterpart', 'point', 'reference', 'at'] as const
const held = Object.freeze({ status: 'investigate', canSend: false, grantAccess: false, externalCode: null } as const)
const matched = Object.freeze({ ...held, status: 'matches' } as const)

// Compare one canonical, unterminated UD fragment against already selected server evidence.
// This neither fetches customer data nor qualifies a mandate or a complete transaction.
export function reviewSharingCustomer(scope: SharingCustomerScope, segment: string, proof: Evidence | null, projection: unknown) {
  if (!proof || proof.role !== 'DGI' || typeof proof.source !== 'string' || !proof.source.trim()
    || !keys.every(key => typeof scope[key] === 'string' && scope[key].trim() && scope[key] === proof.scope?.[key])
    || !['Z13S', 'Z18S'].includes(scope.profile) || !['production', 'test'].includes(scope.environment)
    || proof.partyAndMandateVerified !== true || proof.communicationVerified !== true
    || proof.permissionBasisVerified !== true || proof.endUserVerified !== true || proof.disclosureAllowed !== true
    || !isQualifiedCustomerMasterdataProjection(projection) || sharingBindings.get(projection)?.actorUserId !== scope.actorUserId
    || sharingBindings.get(projection)?.point !== scope.point
    || projection.companyId !== scope.companyId
    || projection.customerId !== scope.customerId || projection.environment !== scope.environment
    || projection.sourceContextId !== proof.sourceContextId || projection.sourceDigest !== proof.sourceDigest) return held

  const { customerIdentity: identity, endUserMasterdata: data } = projection
  const personal = identity.qualifier === 'SE2'
  if (personal && proof.personalIdAgreed !== true) return held
  try {
    const at = instant(scope.at)
    const time = parseSourceReceiptInstant(scope.at)
    if (stockholmDatum(at) < '2027-04-01' || time === null || parseSourceReceiptInstant(projection.asOf) !== time) return held
    const legal = normalizeSwedishIdentityNumber(identity.id, personal ? 'person' : 'organization', new Date(at.epochMs))
    if (!legal?.checksumValid || legal.value !== identity.id || (!personal && legal.kind !== 'organization_number')) return held
    if (!assignedCountries.has(data.country) || !data.nameParts.every(part => part.trim())) return held

    // P27 pp. 23, 81–82, 119, 126. F229, F231 and F232 are excluded.
    const expected = (nameLines: string[]) => prodatCustomerNadSegment({
      customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, idAgency: identity.agency,
      customerName: nameLines[0], nameLines, country: data.country,
    })
    if (segment === expected(data.nameParts)) return matched
    if (personal && data.nameParts.length === 2 && segment === expected([...data.nameParts].reverse())) return matched
  } catch {
    // Invalid source values require review. Never return the input or an external rejection.
    return held
  }
  return held
}

export type SharingDocument = Pick<SharingCustomerScope, 'actorUserId' | 'companyId' | 'principal' | 'counterpart' | 'environment' | 'profile' | 'at'> & {
  documentId: string
  createdAt: string
  messageFunction?: '5' | '9'
  // Normalized proposed rows, with the envelope repeated on each. The sole
  // representation of F227, F228 and F316 is the canonical Elanvändare segment.
  fields: readonly SharingTransaction['fields'][]
  // Ordered server records, selected independently of the submitted rows.
  lines: readonly {
    transaction: SharingProof & Pick<Evidence, 'sourceContextId' | 'sourceDigest'> & { documentId: string, customerId: string, actorUserId: string }
    customer: Evidence
    projection: unknown
  }[]
}

// Local consistency check only. No access grant, transport action or external code.
export function reviewSharingDocument(document: SharingDocument) {
  const { actorUserId, fields, lines, profile, at, documentId, companyId, environment, principal, counterpart } = document
  // P27 p. 40 limits SG8 repetitions independently of F314's numeric width.
  if (!Array.isArray(fields) || !Array.isArray(lines) || !lines.length || fields.length !== lines.length
    || lines.length > 999 || !validSharingIdentifier(documentId)
    || !['Z13S', 'Z18S'].includes(profile)) return held

  let minute: string
  try {
    const created = instant(document.createdAt)
    const creationTime = parseSourceReceiptInstant(document.createdAt)
    const reviewTime = parseSourceReceiptInstant(at)
    if (creationTime === null || reviewTime === null || creationTime > reviewTime) return held
    minute = prodatNowDate203(new Date(created.epochMs))
  } catch {
    return held
  }

  // P27 p. 23, F226 distinguishes cases within this document.
  const references = new Set<string>()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const row = fields[i]
    if (!line?.transaction?.scope || !line.customer || !row) return held
    const { transaction, customer, projection } = line
    // P27 pp. 43–44, 49. Outbound AB requests the APERAK. F301 needs
    // separate bilateral evidence which this review does not possess.
    if (row[202] !== profile.slice(0, 3) || row[203] !== documentId || row[205] !== minute || row[206] !== '1'
      || row[311] !== '23-DGI-PRODAT' || row[312] !== registeredAssociation('PRODAT', '27-A') || row[313] !== 'AB'
      || row[314] !== String(i + 1) || Object.hasOwn(row, 301)
      || (document.messageFunction === undefined ? Object.hasOwn(row, 204)
        : !['5', '9'].includes(document.messageFunction) || row[204] !== document.messageFunction)) return held
    if (transaction.actorUserId !== actorUserId || transaction.documentId !== documentId || transaction.sourceContextId !== customer.sourceContextId
      || transaction.sourceDigest !== customer.sourceDigest || !isQualifiedCustomerMasterdataProjection(projection)
      || transaction.customerKind !== (projection.customerIdentity.qualifier === 'SE2' ? 'individual' : 'legal_entity')
      || !row.Elanvändare || [227, 228, 316].some(key => Object.hasOwn(row, key))) return held

    const { point, reference } = transaction.scope
    if (references.has(reference)) return held
    references.add(reference)
    const scope = { tenant: companyId, principal, counterpart, environment, point, reference }
    const result = reviewSharingProfile(scope, { at, profile, fields: row }, transaction)
    if (result.status !== 'continue_checks') return held
    const customerScope = { actorUserId, companyId, customerId: transaction.customerId, principal, counterpart, environment,
      point, reference, profile, at }
    if (reviewSharingCustomer(customerScope, row.Elanvändare, customer, projection).status !== 'matches') return held
  }
  return matched
}
