import type { HeldUnderlayPoint } from "./underlayPeriodOverlap";
import type { UnderlayGenerationIntent } from "./underlayGenerationReceipt";
import { historyNeedInstant, object } from "./underlayIntervals";
import { supabaseService } from "@/lib/supabase/service";

type HistoryNeed = {
  state: "awaiting_qualification";
  customerId: string;
  meteringPointId: string;
  supplyPeriodId: string | null;
  start: string;
  end: string;
};
type HistoryNeedRow = {
  underlayId: string | null;
  status: "ready_for_pricing" | "needs_review";
  sourceTable: "normalized_metering_values";
  sourceRows: number;
  warnings: string[];
  heldPoint?: HeldUnderlayPoint;
  historyNeed?: HistoryNeed;
};

const BUSY = "billing_underlay_history_need_busy";
const REASONS: Record<string, string> = {
  billing_underlay_history_need_invalid: "Historikbehovet saknar en giltig period. Kontrollera leveransens start och slut.",
  billing_underlay_history_need_scope_changed: "Leveransen hör inte längre till kunden och mätpunkten, eller har fått ett annat läge. Kontrollera leveransen och starta en ny körning.",
  billing_underlay_history_need_period_changed: "Historikbehovets period stämmer inte med leveransens start och slut. Kontrollera leveransen och starta en ny körning.",
  [BUSY]: "Leveransens underlag behandlades samtidigt av någon annan. Starta en ny körning.",
};

/** Kunden hålls för granskning med orsak. Inget historikbehov sparas som godkänt. */
function held(row: { sourceRows: number; meteringPointId: string }, reason: string): HistoryNeedRow {
  const message = `${reason}: ${REASONS[reason]}`;
  return {
    underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values", sourceRows: row.sourceRows,
    warnings: [message],
    heldPoint: { meteringPointId: row.meteringPointId, energyDirection: null, reason: "history_need", underlayId: null, message },
  };
}

export function historyNeedResult(need: Omit<HistoryNeed, "state">, sourceRows: number): HistoryNeedRow {
  try {
    return {
      underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values", sourceRows,
      warnings: ["history_request_pending: Historikbehovet behöver verifieras före beställning."],
      historyNeed: { ...need, state: "awaiting_qualification", start: historyNeedInstant(need.start), end: historyNeedInstant(need.end) },
    };
  } catch {
    return held({ sourceRows, meteringPointId: need.meteringPointId }, "billing_underlay_history_need_invalid");
  }
}

/** Databasen nekade namngivna historikbehov i det egna bolaget. Bara de raderna hålls; annars null och felet står kvar. */
export function holdRefusedHistoryNeeds<Row extends HistoryNeedRow>(error: unknown, companyId: string, rows: readonly Row[]): Array<Row | HistoryNeedRow> | null {
  const { code, message, details } = object(error);
  if (code !== "22023" || typeof message !== "string" || !Object.hasOwn(REASONS, message) || typeof details !== "string") return null;
  let detail: Record<string, unknown>;
  try { detail = object(JSON.parse(details)); } catch { return null; }
  if (detail.companyId !== companyId.toLowerCase() || !Array.isArray(detail.refused) || detail.refused.length === 0) return null;
  const next: Array<Row | HistoryNeedRow> = [...rows];
  for (const entry of detail.refused) {
    const { position, reason } = object(entry);
    const row = typeof position === "number" ? next[position] : undefined;
    if (!row?.historyNeed || typeof reason !== "string" || !Object.hasOwn(REASONS, reason)) return null;
    next[position as number] = held({ sourceRows: row.sourceRows, meteringPointId: row.historyNeed.meteringPointId }, reason);
  }
  return next;
}

const PART = 32;
const BUSY_ATTEMPTS = 5;
type CheckRpc = { rpc(name: "gridex_check_underlay_history_needs_v1", args: Record<string, unknown>): PromiseLike<{ error: unknown }> };

/** Beviset för den svenska månaden prövas i delar före kvittot, eftersom alla inte ryms i databasens tidsgräns.
 * Varje varv håller minst en rad eller är ett av högst fem försök när databasen är upptagen. */
export async function checkHistoryNeedsInParts<Row extends HistoryNeedRow>(
  intent: UnderlayGenerationIntent, rows: readonly Row[], civilPeriods: ReadonlySet<string>,
): Promise<Array<Row | HistoryNeedRow>> {
  const next: Array<Row | HistoryNeedRow> = [...rows];
  const service = supabaseService as unknown as CheckRpc;
  const positions = [...next.keys()].filter((index) => civilPeriods.has(next[index].historyNeed?.supplyPeriodId ?? ""));
  for (let from = 0; from < positions.length; from += PART) {
    let part = positions.slice(from, from + PART);
    for (let attempt = 1; part.length > 0;) {
      const { error } = await service.rpc("gridex_check_underlay_history_needs_v1", {
        p_company_id: intent.companyId, p_actor_user_id: intent.actorUserId, p_intent_key: intent.key,
        p_scope: { billingMonth: intent.billingMonth, ...intent.scope }, p_results: part.map((index) => next[index]),
      });
      if (!error) break;
      const reviewed = holdRefusedHistoryNeeds(error, intent.companyId, part.map((index) => next[index]));
      if (!reviewed) throw error;
      const busy = (row: HistoryNeedRow) => row.warnings.some((warning) => warning.startsWith(BUSY));
      const wait = attempt < BUSY_ATTEMPTS && reviewed.some(busy);
      reviewed.forEach((row, index) => { if (!wait || !busy(row)) next[part[index]] = row; });
      part = part.filter((index) => next[index].historyNeed);
      if (wait) await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
      attempt += 1;
    }
  }
  return next;
}
