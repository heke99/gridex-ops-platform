// Spärrar i de verkliga flödena (steg 13). Läser customer_legal_records per
// bolag och kund; varje fråga har bolagsfilter.
import { scopedSelect } from '@/lib/customer-legal/db'
import { estateRecipient, socialServicesNoticeGaps, type EstateCase, type SocialServicesNotice } from '@/lib/customer-legal/obligations'

type RecordRow = { id: string; contract_id: string | null; metering_point_id: string | null; occurred_on: string; closed_at: string | null; details: Record<string, unknown> | null }

async function openRecords(companyId: string, customerId: string, kind: string): Promise<RecordRow[]> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'id,contract_id,metering_point_id,occurred_on,closed_at,details')
    .eq('customer_id', customerId).eq('kind', kind).is('closed_at', null)
    .order('occurred_on', { ascending: false }).limit(20)
  if (error) throw error
  return (data ?? []) as RecordRow[]
}

export async function isConsumer(companyId: string, customerId: string): Promise<boolean> {
  const { data, error } = await scopedSelect(companyId, 'customers', 'customer_type')
    .eq('id', customerId).maybeSingle()
  if (error) throw error
  // Okänd kundtyp behandlas som konsument (det skyddade fallet).
  return String((data as { customer_type?: string | null } | null)?.customer_type ?? 'private') !== 'business'
}

/** G2-DODSBO-KONKURS: ett öppet bo styr mottagare och spärrar nytt avtal i en efterlevandes namn. */
export async function estateGate(companyId: string, customerId: string): Promise<ReturnType<typeof estateRecipient>> {
  const row = (await openRecords(companyId, customerId, 'estate_case'))[0]
  if (!row) return estateRecipient(null)
  const d = row.details ?? {}
  const estate: EstateCase = {
    kind: d.estateKind === 'konkursbo' ? 'konkursbo' : 'dodsbo',
    representativeRole: (d.representativeRole as EstateCase['representativeRole']) ?? null,
    representativeVerified: d.representativeVerified === true,
    contractDecision: (d.contractDecision as EstateCase['contractDecision']) ?? null,
  }
  return estateRecipient(estate)
}

/** G2-HAVNING-SOCIALNAMND: luckor som hindrar avbrottsbegäran för kunden. */
export async function socialServicesGaps(companyId: string, customerId: string, scope: {
  contractId: string
  pointId: string
}): Promise<string[]> {
  const consumer = await isConsumer(companyId, customerId)
  if (!consumer) return []
  const rows = await openRecords(companyId, customerId, 'social_services_notice')
  // An unrelated payment demand must not resolve this customer's case.
  if (rows.length > 1) return ['flera_oppna_underrattelser']
  const row = rows[0]
  const d = row?.details ?? {}
  if (row && (typeof d.paymentDemandReference !== 'string' || !d.paymentDemandReference.trim()
    || typeof d.protectedCustomer !== 'boolean')) return ['ofullstandigt_underrattelseunderlag']
  const notice: SocialServicesNotice | null = row ? {
    municipalityCode: String(d.municipalityCode ?? ''),
    paymentDemandSentOn: typeof d.paymentDemandSentOn === 'string' ? d.paymentDemandSentOn : '',
    // PostgreSQL DATE may be serialized at UTC midnight by the local driver.
    notifiedOn: typeof row.occurred_on === 'string' ? row.occurred_on.replace(/T00:00:00\.000Z$/, '') : '',
    protectedCustomer: d.protectedCustomer === true,
    chosenMeasure: (d.chosenMeasure as SocialServicesNotice['chosenMeasure']) ?? 'annan',
  } : null
  const gaps = socialServicesNoticeGaps({ consumer, notice })
  if (!gaps.length && notice?.chosenMeasure !== 'avbrott') gaps.push('vald_atgard_ar_inte_avbrott')
  if (gaps.length) return gaps
  if (!scope?.contractId || !scope.pointId || scope.contractId !== row.contract_id || scope.pointId !== row.metering_point_id) {
    return ['underrattelse_avtal_eller_matpunkt_avviker']
  }
  // Uppgifterna på underrättelsen kan inte styrka sig själva. C04/C08: betalnings-
  // uppmaningen och dess avsändning måste finnas som eget bevis, registrerat av en
  // användare, för samma kund, avtal, mätpunkt och uppmaning, och underrättelsen måste
  // ha gått i samma utskick (spåra båda händelserna).
  const demand = await paymentDemandEvidence(companyId, customerId, {
    contractId: scope.contractId, pointId: scope.pointId, reference: String(d.paymentDemandReference),
  })
  if (!demand) return ['betalningsuppmaning_ej_styrkt']
  if (demand.notice_record_id !== row.id || demand.dispatched_on !== notice?.paymentDemandSentOn
    || demand.dispatched_on !== notice?.notifiedOn) return ['underrattelse_ej_samtidig']
  return []
}

export type PaymentDemandEvidence = {
  id: string; notice_record_id: string; demand_reference: string; dispatched_on: string; dispatch_reference: string
  includes_disconnection_information: boolean; includes_alternatives_information: boolean
  served_on: string | null; service_reference: string | null; recorded_by: string | null
}
const dateOnly = (value: unknown) => typeof value === 'string' ? value.replace(/T00:00:00(\.000)?Z$/, '') : null

/** Betalningsuppmaningens eget bevis för exakt samma kund, avtal, mätpunkt och referens. */
export async function paymentDemandEvidence(companyId: string, customerId: string, scope: {
  contractId: string; pointId: string; reference: string
}): Promise<PaymentDemandEvidence | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_payment_demands',
    'id,notice_record_id,demand_reference,dispatched_on,dispatch_reference,includes_disconnection_information,includes_alternatives_information,served_on,service_reference,recorded_by')
    .eq('customer_id', customerId).eq('contract_id', scope.contractId).eq('metering_point_id', scope.pointId)
    .eq('demand_reference', scope.reference).limit(2)
  if (error) throw error
  const rows = (data ?? []) as unknown as PaymentDemandEvidence[]
  const row = rows.length === 1 ? rows[0] : null
  if (!row || typeof row.recorded_by !== 'string' || !row.recorded_by) return null
  return { ...row, dispatched_on: dateOnly(row.dispatched_on) ?? '', served_on: dateOnly(row.served_on) }
}

/** C01/C05: ärendet för samma omständighet är den enda öppna underrättelsens betalningsuppmaning. */
export async function openNoticeMatter(companyId: string, customerId: string): Promise<string | null> {
  const rows = await openRecords(companyId, customerId, 'social_services_notice')
  const reference = rows.length === 1 ? rows[0].details?.paymentDemandReference : null
  return typeof reference === 'string' && reference.trim() ? reference : null
}

/** C02–C08: the single open notice for the customer, with its record id. */
export async function openNotice(companyId: string, customerId: string): Promise<{ id: string; contractId: string | null; pointId: string | null; reference: string; notice: SocialServicesNotice } | null> {
  const rows = await openRecords(companyId, customerId, 'social_services_notice')
  if (rows.length !== 1) return null
  const row = rows[0], d = row.details ?? {}
  if (typeof d.paymentDemandReference !== 'string' || !d.paymentDemandReference.trim() || typeof d.protectedCustomer !== 'boolean') return null
  return { id: row.id, contractId: row.contract_id, pointId: row.metering_point_id, reference: d.paymentDemandReference, notice: {
    municipalityCode: String(d.municipalityCode ?? ''),
    paymentDemandSentOn: typeof d.paymentDemandSentOn === 'string' ? d.paymentDemandSentOn : '',
    notifiedOn: typeof row.occurred_on === 'string' ? row.occurred_on.replace(/T00:00:00\.000Z$/, '') : '',
    protectedCustomer: d.protectedCustomer === true,
    chosenMeasure: (d.chosenMeasure as SocialServicesNotice['chosenMeasure']) ?? 'annan',
  } }
}

/**
 * C02/C06: en öppen underrättelse om betalningsuppmaning för samma avtal och mätpunkt (eller
 * utan avtal eller mätpunkt, alltså kundgemensam). Då får en bedömning med annan orsak inte
 * gå förbi socialnämndsspärren och ärendejämförelsen.
 */
export async function openPaymentNoticeCovers(companyId: string, customerId: string, scope: {
  contractId: string; pointId: string
}): Promise<boolean> {
  const rows = await openRecords(companyId, customerId, 'social_services_notice')
  return rows.some(row => (row.contract_id === null || row.contract_id === scope.contractId)
    && (row.metering_point_id === null || row.metering_point_id === scope.pointId))
}
