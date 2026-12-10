// Spärrar i de verkliga flödena (steg 13). Läser customer_legal_records per
// bolag och kund; varje fråga har bolagsfilter.
import { scopedSelect } from '@/lib/customer-legal/db'
import { estateRecipient, socialServicesNoticeGaps, type EstateCase, type SocialServicesNotice } from '@/lib/customer-legal/obligations'

type RecordRow = { id: string; occurred_on: string; closed_at: string | null; details: Record<string, unknown> | null }

async function openRecords(companyId: string, customerId: string, kind: string): Promise<RecordRow[]> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'id,occurred_on,closed_at,details')
    .eq('customer_id', customerId).eq('kind', kind).is('closed_at', null)
    .order('occurred_on', { ascending: false }).limit(20)
  if (error) throw error
  return (data ?? []) as RecordRow[]
}

async function isConsumer(companyId: string, customerId: string): Promise<boolean> {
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
export async function socialServicesGaps(companyId: string, customerId: string): Promise<string[]> {
  const consumer = await isConsumer(companyId, customerId)
  if (!consumer) return []
  const row = (await openRecords(companyId, customerId, 'social_services_notice'))[0]
  const d = row?.details ?? {}
  const notice: SocialServicesNotice | null = row ? {
    municipalityCode: String(d.municipalityCode ?? ''),
    paymentDemandSentOn: String(d.paymentDemandSentOn ?? row.occurred_on).slice(0, 10),
    notifiedOn: String(row.occurred_on).slice(0, 10),
    protectedCustomer: d.protectedCustomer === true,
    chosenMeasure: (d.chosenMeasure as SocialServicesNotice['chosenMeasure']) ?? 'annan',
  } : null
  const gaps = socialServicesNoticeGaps({ consumer, notice })
  if (!gaps.length && notice?.chosenMeasure !== 'avbrott') gaps.push('vald_atgard_ar_inte_avbrott')
  return gaps
}
