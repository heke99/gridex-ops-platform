import { readQualifiedCustomerStructure, type DatedCustomerStructureRequest } from '@/lib/ediel/sources/qualifiedCustomerStructure'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import type { UtiltsTransactionPersistenceItem } from '@/lib/ediel/utilts/transactionPersistence'
import { isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { canonicalAckRequirementsForFamilyCode } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { reviewSeriesAgreement } from './messages166'
import { present } from './statutoryReview'

type Context = Omit<DatedCustomerStructureRequest, 'periodStart' | 'periodEnd'> & {
  role: 'DDQ', legalPartyId: string, actor: string, identityAgency: string, caseId: string
}
type Term = Parameters<typeof reviewSeriesAgreement>[1][number] & { productId: string, identityAgency: string }

// R11 / AV11. Internal supplier review of one accepted forecast IDE. The
// caller supplies the qualified legal parties and reviewed point links.
// Neither an agreement match nor F254 grants import or changes the wire ACK.
export async function reviewS02Settlement(context: Context, transaction: UtiltsTransactionPersistenceItem, terms: readonly Term[]) {
  const { companyId, environment, customerId, siteId, meteringPointId, actorUserId,
    legalPartyId, actor, identityAgency, caseId, role } = context
  const { transactionId, externalMeteringPointId: objectId, productId, periodStart: start, periodEnd: end } = transaction
  const held = { transactionId, status: 'held', importAllowed: false, externalCode: null,
    ack: canonicalAckRequirementsForFamilyCode({ family: 'UTILTS', code: 'S02' }) } as const
  if (transaction.seriesKind !== 'forecast' || transaction.disposition !== 'accepted' || role !== 'DDQ'
    || (environment !== 'test' && environment !== 'production')
    || ![companyId, customerId, siteId, meteringPointId, actorUserId].every(isEvidenceUuid)
    || (transaction.meteringPointId != null && transaction.meteringPointId !== meteringPointId)
    || ![legalPartyId, actor, caseId, identityAgency].every(present)
    || !present(transactionId) || !present(objectId) || !present(productId) || !present(start) || !present(end)
    || !Array.isArray(terms)) return held
  const from = parseSourceReceiptInstant(start), to = parseSourceReceiptInstant(end)
  if (from === null || to === null || to <= from) return held
  const candidates: Term[] = []
  for (const term of terms) {
    if (!present(term?.identityAgency) || !present(term.productId)) return held
    if (term.identityAgency === identityAgency && term.productId === productId) candidates.push({ ...term })
  }
  const source = await readQualifiedCustomerStructure({ companyId, environment, customerId, siteId,
    meteringPointId, actorUserId, periodStart: start, periodEnd: end }).catch(() => null)
  if (source?.status !== 'selected' || source.objectId !== objectId || source.identityAgency !== identityAgency
    || source.legalNetwork !== actor || source.legalSupplier !== legalPartyId
    || parseSourceReceiptInstant(source.periodStart) !== from || parseSourceReceiptInstant(source.periodEnd) !== to) return held
  const method = source.fields.settlementMethod
  if (method !== 'Z31' && method !== 'Z32') return held
  const review = reviewSeriesAgreement({ companyId, environment, legalPartyId, actor, caseId, objectId, role,
    start, end, purpose: 'forecast', product: method === 'Z31' ? 'S02-monthly' : 'S02-daily' }, candidates)
  return { ...review, transactionId, settlementMethod: method }
}
