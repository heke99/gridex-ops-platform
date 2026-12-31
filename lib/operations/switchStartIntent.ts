import { readEarlyStartContracts } from '@/lib/customer-legal/earlyStartRequest'
// r4456: NY.12, Z03L-SANDFONSTER
import type { SupabaseClient } from '@supabase/supabase-js'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { strictIsoDate } from '@/lib/time/stockholm'
import { calculateEarliestSwitchStartDate, type SwitchStartDateInput } from './switchStartDate'
import { assessSwitchWithdrawal, switchWithdrawalWarnings, type SwitchWithdrawalContract } from '@/lib/customer-operations/switchWithdrawal'

type Scope = { companyId: string; customerId: string; siteId: string; pointId: string; contractId?: string | null }
export type SwitchAgreement = SwitchWithdrawalContract & {
  id: string; company_id: string; customer_id: string; customer_site_id: string | null
  site_id: string | null; metering_point_id: string | null; status: string
  requested_start_mode: string; requested_start_date: string | null; metadata?: unknown
  expected_start_at: string | null; starts_at: string | null; calculated_earliest_start_date: string | null
}

// Only validation errors are suitable for display as missing customer data.
// Storage errors must propagate instead of being mistaken for a missing agreement.
export class InvalidSwitchStart extends Error {
  constructor(readonly field: 'contract' | 'date', message: string) {
    super(message)
  }
}

function signedDate(value: unknown, label: string) {
  try {
    return strictIsoDate(value, label)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    throw new InvalidSwitchStart('date', error.message)
  }
}

export const switchAgreementColumns = 'id,company_id,customer_id,customer_site_id,site_id,metering_point_id,status,requested_start_mode,requested_start_date,expected_start_at,starts_at,calculated_earliest_start_date,is_distance_agreement,signed_at,signature_snapshot_sha256,withdrawal_information_sent_at,withdrawal_deadline_at,metadata'

// Use the same signed contract as readiness. Never substitute another site or
// point for a missing exact contract, even when both belong to the same customer.
export async function signedSwitchStart(db: SupabaseClient, scope: Scope) {
  const {companyId,customerId,siteId,contractId} = scope
  let query = db.from('customer_contracts')
    .select(switchAgreementColumns)
    .eq('company_id',companyId).eq('customer_id',customerId).eq('status','signed')
    .or(`customer_site_id.eq.${siteId},site_id.eq.${siteId}`)
  query = contractId ? query.eq('id',contractId) : query.order('signed_at',{ascending:false}).limit(1)
  const {data,error} = await query.maybeSingle()
  if (error) throw error
  if (!data && !contractId) return null
  const intent = checkedSwitchStart(data as SwitchAgreement | null, scope)
  const earlyStartRecorded = intent.contract.is_distance_agreement
    ? (await readEarlyStartContracts(companyId, [intent.contract.id])).has(intent.contract.id) : false
  return { ...intent, earlyStartRecorded }
}

export function checkedSwitchStart(contract: SwitchAgreement | null, scope: Scope) {
  const {companyId,customerId,siteId,pointId,contractId} = scope
  if (!contract || !contract.id || contract.company_id !== companyId || contract.customer_id !== customerId
    || (contractId && contract.id !== contractId) || contract.status !== 'signed'
    || (contract.customer_site_id ?? contract.site_id) !== siteId
    || (contract.site_id != null && contract.site_id !== siteId)
    || (contract.metering_point_id != null && contract.metering_point_id !== pointId)) {
    throw new InvalidSwitchStart('contract', 'Bytets avtal kan inte styrkas för kunden och anläggningen.')
  }
  const mode = contract.requested_start_mode
  if (mode !== 'earliest_possible' && mode !== 'specific_date') throw new InvalidSwitchStart('date', 'Avtalet saknar giltigt startval.')
  const agreed = signedDate(mode === 'specific_date' ? contract.requested_start_date
    : contract.requested_start_date ?? contract.expected_start_at ?? contract.starts_at, 'Avtalets startdatum')
  const calculated = mode === 'earliest_possible' && contract.calculated_earliest_start_date != null
    ? signedDate(contract.calculated_earliest_start_date, 'Avtalets tidigaste startdatum') : null
  return { contract, mode, date: calculated && calculated > agreed ? calculated : agreed }
}

/** Avtalets id kommer från ett formulär. Kontrollera alltid att det hör till bytets bolag, kund, anläggning och mätpunkt. */
export async function requireContractForSwitch(scope: Scope & { contractId: string }): Promise<void> {
  const { data, error } = await tenantSelect(scope.companyId, 'customer_contracts',
    'id,company_id,customer_id,customer_site_id,site_id,metering_point_id,status').eq('id', scope.contractId).maybeSingle()
  if (error) throw error
  const contract = data as unknown as Pick<SwitchAgreement, 'id' | 'company_id' | 'customer_id' | 'customer_site_id' | 'site_id' | 'metering_point_id' | 'status'> | null
  if (!contract || contract.id !== scope.contractId || contract.company_id !== scope.companyId || contract.customer_id !== scope.customerId
    || (contract.customer_site_id ?? contract.site_id) !== scope.siteId || (contract.site_id != null && contract.site_id !== scope.siteId)
    || (contract.metering_point_id != null && contract.metering_point_id !== scope.pointId)) {
    throw new InvalidSwitchStart('contract', 'Avtalet hör inte till den här kunden och anläggningen. Inget har skickats.')
  }
  if (!['signed', 'active'].includes(contract.status)) {
    throw new InvalidSwitchStart('contract', 'Avtalet gäller inte längre. Inget har skickats.')
  }
}

/** Handläggaren har valt en startdag. Den används som den är, eller nekas med skälet. Den byts aldrig tyst. */
function requireChosenStart(chosen: string, first: string, intent: ReturnType<typeof checkedSwitchStart> | null) {
  if (chosen < first) throw new InvalidSwitchStart('date', `Startdagen ${chosen} kan inte användas. Tidigaste startdag är ${first}. Välj en senare dag.`)
  if (intent?.mode === 'specific_date' && chosen !== intent.date) {
    throw new InvalidSwitchStart('date', `Kunden har avtalat startdagen ${intent.date}. Ändra startdagen i avtalet innan du väljer ${chosen}.`)
  }
  if (intent && chosen < intent.date) {
    throw new InvalidSwitchStart('date', `Avtalet börjar gälla ${intent.date}. Bytet kan inte börja ${chosen}.`)
  }
}

export function planSwitchStart(input: SwitchStartDateInput & { chosenStartDate?: string | null }, intent: ReturnType<typeof checkedSwitchStart> | null) {
  const chosen = input.chosenStartDate ?? null
  const requested = chosen ?? intent?.date ?? input.requestedStartDate ?? null
  const calculation = calculateEarliestSwitchStartDate({...input, requestedStartDate: requested})
  const first = calculation.earliestValidStartDate
  if (chosen) requireChosenStart(chosen, first, intent)
  const review = intent?.mode === 'specific_date' && calculation.requestedTooEarly
    ? {code: 'supplier_switch_send_window_expired',
       message: `Valt datum ${intent.date} ligger för nära. Föreslå ${first} för kunden och bekräfta ett nytt datum.`}
    : null
  if (review && intent) {
    calculation.effectiveStartDate = intent.date
    calculation.requestedHonored = true
    calculation.reason = review.message
  }
  const date = calculation.effectiveStartDate
  const change = chosen ? null : intent?.mode === 'earliest_possible' && intent.date !== date
    ? `Snarast möjligt har räknats om från ${intent.date} till ${date} enligt sändfönstret.` : null
  return {date, requested, calculation, change, review}
}

export function switchStartSnapshot(scope: Scope, intent: Awaited<ReturnType<typeof signedSwitchStart>>, date: string) {
  if (!intent) return {}
  return {readiness_snapshot: {
    company_id:scope.companyId,customer_id:scope.customerId,site_id:scope.siteId,contract_id:intent.contract.id,
    switch_request_id:null,requested_start_date:date,switch_withdrawal:assessSwitchWithdrawal(intent.contract,date),
    warnings:switchWithdrawalWarnings(intent.contract,date,undefined,intent.earlyStartRecorded),
  }}
}

export async function recordSwitchDateTask(db: SupabaseClient, scope: Scope, requestId: string,
  plan: ReturnType<typeof planSwitchStart>, actor: string | null) {
  if (!plan.review) return
  const {error} = await db.from('customer_operation_tasks').insert({
    company_id:scope.companyId,customer_id:scope.customerId,site_id:scope.siteId,metering_point_id:scope.pointId,
    task_type:'customer_data_review',status:'open',priority:'high',title:'Bekräfta nytt datum för leverantörsbyte',
    description:plan.review.message,created_by:actor,updated_by:actor,
    metadata:{supplier_switch_request_id:requestId,contract_id:scope.contractId,requested_start_date:plan.date,
      proposed_start_date:plan.calculation.earliestValidStartDate,reason:plan.review.code},
  })
  if (error) throw error
}

// A normal switch has a signed start instead of a move-in date. Do not write it
// into the site's move_in_date, since that selects the LK message.
export async function resolveSwitchReadinessDate(db: SupabaseClient, input: {
  companyId: string; customerId: string; siteId: string; contractId?: string | null
  normalSwitch: boolean; readiness: import('./types').SwitchReadinessResult
}) {
  const { readiness } = input
  if (!input.normalSwitch || !readiness.candidateMeteringPointId
    || !readiness.issues.some(issue => issue.code === 'move_in_date_missing')) return readiness
  const intent = await signedSwitchStart(db,{...input,pointId:readiness.candidateMeteringPointId})
  if (!intent) return readiness
  const issues = readiness.issues.filter(issue => issue.code !== 'move_in_date_missing')
  return {...readiness, issues, isReady:issues.length === 0}
}
