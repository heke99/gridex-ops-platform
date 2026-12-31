import 'server-only'
import { ESTIMATE_METHOD_LABELS, ESTIMATE_SOURCE_LABELS, estimateRpc, type AnnualSource, type EstimateSettings, type EstimateSource } from './estimatedConsumption'
import type { ConsumptionEstimate } from './consumptionEstimate'

export type EstimateSettingsLog = { revision: number; settings: Omit<EstimateSettings, 'revision' | 'templatesApproved'>; changedByName: string | null; changedAt: string }
export type EstimateListRow = {
  underlayId: string; customerId: string; customerName: string | null; meteringPoint: string; billingMonth: string
  method: ConsumptionEstimate['method']; source: EstimateSource; estimatedKwh: number; totalKwh: number
  invoiced: boolean; actualKwh: number | null; corrected: boolean
}
export type EstimateTaskRow = {
  taskId: string; customerId: string; customerName: string | null; meteringPointId: string; meteringPoint: string
  billingMonth: string | null; templateKwh: number | null; unconfirmedKwh?: number | null
  type: 'estimate_templates_unapproved' | 'annual_consumption_missing' | 'metering_reminder_required' | 'metering_estimate_limit_reached'; description: string
}
export type EstimateOverview = { settings: EstimateSettings; log: EstimateSettingsLog[]; estimates: EstimateListRow[]; missing: EstimateTaskRow[] }

export async function loadEstimateOverview(companyId: string): Promise<EstimateOverview | null> {
  try {
    const [settings, list] = await Promise.all([
      estimateRpc<EstimateSettings & { log: EstimateSettingsLog[] }>('gridex_read_estimate_settings_v1', { p_company_id: companyId }),
      estimateRpc<{ estimates: EstimateListRow[]; missing: EstimateTaskRow[] }>('gridex_list_consumption_estimates_v1', { p_company_id: companyId }),
    ])
    if (!Array.isArray(settings?.log) || !Array.isArray(list?.estimates) || !Array.isArray(list.missing)) return null
    const { log, ...values } = settings
    return { settings: values, log, estimates: list.estimates, missing: list.missing }
  } catch {
    return null
  }
}

export function estimateStatus(row: EstimateListRow): string {
  if (!row.invoiced) return 'Används på fakturaunderlaget. Kommer mätvärdena före fakturan används de i stället.'
  if (row.actualKwh === null) return 'Fakturerad. Väntar på nätägarens mätvärden.'
  return row.corrected ? 'Rättad på en senare faktura.' : 'Mätvärdena har kommit. Skillnaden tas på nästa faktura.'
}

export const estimateBasis = (row: Pick<EstimateListRow, 'method' | 'source'>) =>
  `${ESTIMATE_SOURCE_LABELS[row.source]} (${ESTIMATE_METHOD_LABELS[row.method]})`

export async function saveEstimateSettings(input: { companyId: string; actorUserId: string; expectedRevision: number; settings: Omit<EstimateSettings, 'revision' | 'templatesApproved'> }) {
  return estimateRpc<EstimateSettings>('gridex_save_estimate_settings_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_expected_revision: input.expectedRevision, p_settings: input.settings,
  })
}

export async function saveAnnualConsumption(input: { companyId: string; actorUserId: string; customerId: string; meteringPointId: string; source: AnnualSource; annualKwh: number; note: string | null }) {
  return estimateRpc<string>('gridex_save_annual_consumption_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId, p_source: input.source,
    p_annual_kwh: input.annualKwh, p_actor_user_id: input.actorUserId, p_note: input.note, p_source_message_id: null,
  })
}
