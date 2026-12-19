import {supabaseService} from '@/lib/supabase/service'
import {type JsonRecord,object,text,instantMicros} from '@/lib/billing/underlayIntervals'

type BillingCivilMonthAuthorityRpc = {
  rpc(name: "gridex_read_billing_civil_month_authority_v1", args: {
    p_company_id: string; p_month: string; p_period_ids: string[];
  }): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function loadBillingCivilMonthAuthority(companyId: string, month: string, periods: JsonRecord[]): Promise<Set<string>> {
  const rows = new Map(periods.map(period => [String(period.id), period]));
  const result = new Set<string>();
  const ids = [...rows.keys()].sort();
  const service = supabaseService as unknown as BillingCivilMonthAuthorityRpc;
  for (let index = 0; index < ids.length; index += 32) {
    const batch = ids.slice(index, index + 32);
    const { data, error } = await service.rpc("gridex_read_billing_civil_month_authority_v1", {
      p_company_id: companyId, p_month: `${month}-01`, p_period_ids: batch,
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("billing_civil_month_authority_invalid");
    for (const item of data) {
      const witness = object(item);
      const periodId = text(witness.period_id);
      const period = periodId ? rows.get(periodId) : undefined;
      const actualStart = text(witness.market_start_at);
      const periodStart = text(period?.market_start_at);
      if (!periodId || !batch.includes(periodId) || !period || result.has(periodId)
        || !actualStart || !periodStart || instantMicros(actualStart) === null
        || instantMicros(actualStart) !== instantMicros(periodStart)
        || witness.source_message_id !== period.source_message_id) {
        throw new Error("billing_civil_month_authority_changed");
      }
      result.add(periodId);
    }
  }
  return result;
}
