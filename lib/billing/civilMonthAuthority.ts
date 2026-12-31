import {supabaseService} from '@/lib/supabase/service'
import {type BillingMonthFrame,type JsonRecord,object,text,instantMicros,edielNormalTimeMonth,endedReceivedSupply,ongoingReceivedSupplyStart,plannedMarketWindow} from '@/lib/billing/underlayIntervals'
import {stockholmMonthBounds} from '@/lib/time/stockholm'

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

type BillingMonthEdgesRpc = {
  rpc(name: "gridex_read_billing_month_edges_v1", args: {
    p_company_id: string; p_month: string; p_period_ids: string[];
  }): PromiseLike<{ data: unknown; error: unknown }>;
};

/** Månadsgränser som sparade underlag redan har satt, i samma eller närmaste månad. */
async function loadStoredMonthEdges(companyId: string, month: string, ids: string[]) {
  const edges = new Map<string, { start: string | null; end: string | null }>();
  const service = supabaseService as unknown as BillingMonthEdgesRpc;
  for (let index = 0; index < ids.length; index += 500) {
    const batch = ids.slice(index, index + 500);
    const { data, error } = await service.rpc("gridex_read_billing_month_edges_v1", {
      p_company_id: companyId, p_month: `${month}-01`, p_period_ids: batch,
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("billing_month_edges_invalid");
    for (const item of data) {
      const row = object(item), id = text(row.period_id), start = text(row.starts_at), end = text(row.ends_at);
      if (!id || !batch.includes(id) || edges.has(id) || (start && instantMicros(start) === null) || (end && instantMicros(end) === null)) {
        throw new Error("billing_month_edges_invalid");
      }
      edges.set(id, { start, end });
    }
  }
  return edges;
}

export type BillingMonthFrames = {
  /** Leveranser vars mätvärden är begärda för svensk kalendermånad. */
  civil: Set<string>;
  /** Leveranser som räknas i en bekräftad marknadsmånad, inte efter registrets kalenderdatum. */
  received: Set<string>;
  frameOf(period: JsonRecord): BillingMonthFrame;
};

/** Vilken månad varje leverans faktureras i. Normaltid gäller, om inte mätvärdena är begärda för
 * svensk kalendermånad. En gräns som ett sparat underlag redan har satt flyttas aldrig. */
export async function loadBillingMonthFrames(companyId: string, month: string, periods: JsonRecord[]): Promise<BillingMonthFrames> {
  const bounds = stockholmMonthBounds(month), calendar = { start: bounds.start, end: bounds.end };
  const normal = edielNormalTimeMonth(month);
  const requested = periods.filter(period => ongoingReceivedSupplyStart(period) !== null || endedReceivedSupply(period));
  const received = new Set([...requested, ...periods.filter(plannedMarketWindow)].map(period => String(period.id)));
  if (!received.size || (normal.start === calendar.start && normal.end === calendar.end)) {
    return { civil: new Set(), received, frameOf: () => normal };
  }
  const civil = await loadBillingCivilMonthAuthority(companyId, month, requested);
  const edges = await loadStoredMonthEdges(companyId, month, [...received].sort());
  return {
    civil, received,
    frameOf(period) {
      const id = String(period.id), clock = civil.has(id) ? calendar : normal, edge = edges.get(id);
      return {
        start: edge?.start ?? clock.start, end: edge?.end ?? clock.end,
        ...(edge?.start ? { startStored: true } : {}), ...(edge?.end ? { endStored: true } : {}),
      };
    },
  };
}
