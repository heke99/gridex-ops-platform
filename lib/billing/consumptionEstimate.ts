import { normalizedEstimateKind } from "@/lib/metering/normalizedQuality";
import { supabaseService } from "@/lib/supabase/service";
import { stockholmMonthBounds } from "@/lib/time/stockholm";

/**
 * Preliminary consumption for billing periods without (complete) metering
 * values. The invoice is created from the customer's own history and marked
 * preliminary; once final values arrive the period is reconciled on the next
 * invoice (see reconcileEstimatedUnderlays in underlayEngine).
 *
 * Order of methods (owner decision 2026-10-03):
 *  1. same period last year, shifted 52 weeks so weekday and hour line up;
 *  2. the most recent complete four weeks, repeated week by week and moved to the
 *     season of the billed month with the monthly profile;
 *  3. the annual consumption given at intake, spread with a monthly profile.
 * The estimate keeps the interval shape (hour or quarter-hour) so interval
 * contracts are priced per interval like actual values.
 */

export type EstimateMethod =
  | "same_period_last_year"
  | "recent_four_weeks"
  | "annual_consumption_profile";

export type EstimatedInterval = {
  period_start: string;
  period_end: string;
  quantity_kwh: number;
};

export type ConsumptionEstimate = {
  method: EstimateMethod;
  referenceStart: string | null;
  referenceEnd: string | null;
  intervals: EstimatedInterval[];
  estimatedKwh: number;
  /** Omräkning från referensperiodens årstid till fakturaperiodens. 1 när perioden är samma årstid. */
  seasonFactor: number;
};

type SourceRow = { start: number; end: number; kwh: number };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const YEAR_SHIFT_MS = 52 * WEEK_MS;
const RECENT_WINDOW_MS = 4 * WEEK_MS;
const MIN_REFERENCE_COVERAGE = 0.99;
/** Fyra veckor i taget bakåt, så att en månad som själv saknar värden inte stoppar uppskattningen. */
const RECENT_WINDOW_COUNT = 6;

/** Share of annual consumption per calendar month (sums to 1), Swedish heating-season profile. */
export const MONTHLY_CONSUMPTION_SHARE = [
  0.12, 0.11, 0.1, 0.08, 0.06, 0.05, 0.05, 0.05, 0.07, 0.09, 0.1, 0.12,
] as const;

export type TimeWindow = { start: number; end: number };

const STOCKHOLM_MONTH = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit" });
const monthLengths = new Map<string, number>();

/** Andel av årsförbrukningen per millisekund i den svenska kalendermånad som tidpunkten ligger i. */
function shareRate(time: number): number {
  const label = STOCKHOLM_MONTH.format(time).slice(0, 7);
  let length = monthLengths.get(label);
  if (length === undefined) {
    const { start, end } = stockholmMonthBounds(label);
    length = Date.parse(end) - Date.parse(start);
    monthLengths.set(label, length);
  }
  return MONTHLY_CONSUMPTION_SHARE[Number(label.slice(5)) - 1] / length;
}

/** Profilens andel av årsförbrukningen i fönstren, timme för timme. */
function profileShare(windows: TimeWindow[]): number {
  return slotGrid(windows, HOUR_MS).reduce((sum, slot) => sum + shareRate(slot.start) * (slot.end - slot.start), 0);
}

const duration = (windows: TimeWindow[]) => windows.reduce((sum, window) => sum + window.end - window.start, 0);

export function estimateHistoryReferenceWindows(start: number, end: number) {
  return {
    lastYear: { start: start - YEAR_SHIFT_MS, end: end - YEAR_SHIFT_MS },
    recent: { start: start - RECENT_WINDOW_MS, end: start },
  };
}

function toSource(rows: Array<Record<string, unknown>>): SourceRow[] {
  return rows
    .map((row) => ({
      start: Date.parse(String(row.period_start)),
      end: Date.parse(String(row.period_end)),
      kwh: Number(row.quantity_kwh),
    }))
    .filter(
      (row) =>
        Number.isFinite(row.start) &&
        Number.isFinite(row.end) &&
        row.end > row.start &&
        Number.isFinite(row.kwh) && row.kwh >= 0,
    )
    .sort((a, b) => a.start - b.start);
}

function qualifyReferenceHistory(rows: SourceRow[], windows: TimeWindow[]): SourceRow[] | null {
  const clipped: SourceRow[] = [];
  const covered = windows.map(() => 0);
  let firstWindow = 0;

  // The requested windows are ordered and disjoint. A row spanning an already
  // covered gap can contribute only the portion falling inside a requested window.
  for (const row of rows) {
    while (firstWindow < windows.length && windows[firstWindow].end <= row.start) {
      firstWindow += 1;
    }
    for (let index = firstWindow; index < windows.length && windows[index].start < row.end; index += 1) {
      const start = Math.max(row.start, windows[index].start);
      const end = Math.min(row.end, windows[index].end);
      const previous = clipped.at(-1);
      if (previous && start < previous.end) return null;
      covered[index] += end - start;
      clipped.push({ start, end, kwh: row.kwh * ((end - start) / (row.end - row.start)) });
    }
  }

  return windows.every((window, index) => covered[index] / (window.end - window.start) >= MIN_REFERENCE_COVERAGE)
    ? clipped
    : null;
}

function selectReferenceHistory(byDirection: SourceRow[][], windows: TimeWindow[]): SourceRow[] | null {
  for (const direction of byDirection) {
    const history = qualifyReferenceHistory(direction, windows);
    if (history) return history;
  }
  return null;
}

/** Energy of `rows` inside [start, end), pro rata for partial overlap. */
function energyIn(rows: SourceRow[], start: number, end: number): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  let sum = 0;
  for (let index = lo; index < rows.length && rows[index].start < end; index += 1) {
    const row = rows[index];
    const overlap = Math.min(row.end, end) - Math.max(row.start, start);
    if (overlap > 0) sum += row.kwh * (overlap / (row.end - row.start));
  }
  return sum;
}

/** Slots of `stepMs` covering each window (windows are already clipped to the segment). */
export function slotGrid(windows: TimeWindow[], stepMs: number): TimeWindow[] {
  const slots: TimeWindow[] = [];
  for (const window of windows) {
    for (let start = window.start; start < window.end; start += stepMs) {
      slots.push({ start, end: Math.min(start + stepMs, window.end) });
    }
  }
  return slots;
}

/** Gaps in [segmentStart, segmentEnd) not covered by actual rows. */
export function missingWindows(
  actualRows: Array<Record<string, unknown>>,
  segmentStart: string,
  segmentEnd: string,
): TimeWindow[] {
  const rows = toSource(actualRows);
  const windows: TimeWindow[] = [];
  let cursor = Date.parse(segmentStart);
  const end = Date.parse(segmentEnd);
  for (const row of rows) {
    if (row.start > cursor) windows.push({ start: cursor, end: Math.min(row.start, end) });
    cursor = Math.max(cursor, row.end);
    if (cursor >= end) break;
  }
  if (cursor < end) windows.push({ start: cursor, end });
  return windows.filter((window) => window.end > window.start);
}

function finish(
  method: EstimateMethod,
  slots: TimeWindow[],
  kwhForSlot: (slot: TimeWindow) => number,
  reference: TimeWindow | null,
  seasonFactor = 1,
): ConsumptionEstimate {
  const intervals = slots.map((slot) => ({
    period_start: new Date(slot.start).toISOString(),
    period_end: new Date(slot.end).toISOString(),
    quantity_kwh: Math.round(kwhForSlot(slot) * 1_000_000) / 1_000_000,
  }));
  return {
    method,
    referenceStart: reference ? new Date(reference.start).toISOString() : null,
    referenceEnd: reference ? new Date(reference.end).toISOString() : null,
    intervals,
    estimatedKwh: Math.round(intervals.reduce((sum, interval) => sum + interval.quantity_kwh, 0) * 1_000_000) / 1_000_000,
    seasonFactor,
  };
}

/** Pure estimator; `history` are the meter's final values around the period. */
export function estimateFromHistory(input: {
  windows: TimeWindow[];
  stepMs: number;
  history: Array<Record<string, unknown>>;
  annualKwh: number | null;
}): ConsumptionEstimate | null {
  if (input.windows.length === 0) return null;
  const slots = slotGrid(input.windows, input.stepMs);
  // Gross consumption is the primary stream. Net-only histories remain usable
  // when they cover a reference on their own.
  const historyByDirection = [
    toSource(input.history.filter((row) => row.direction === "consumption" || row.direction === undefined)),
    toSource(input.history.filter((row) => row.direction === "net_consumption")),
  ];
  const first = input.windows[0].start;
  const last = input.windows[input.windows.length - 1].end;

  // 1. Same period last year (52 weeks back keeps weekday and hour).
  const { lastYear, recent } = estimateHistoryReferenceWindows(first, last);
  const shiftedWindows = input.windows.map((window) => ({
    start: window.start - YEAR_SHIFT_MS,
    end: window.end - YEAR_SHIFT_MS,
  }));
  const lastYearHistory = selectReferenceHistory(historyByDirection, shiftedWindows);
  if (lastYearHistory) {
    return finish(
      "same_period_last_year",
      slots,
      (slot) => energyIn(lastYearHistory, slot.start - YEAR_SHIFT_MS, slot.end - YEAR_SHIFT_MS),
      lastYear,
    );
  }

  // 2. Most recent complete four weeks before the gap, repeated weekly and moved to the billed season.
  for (let step = 0; step < RECENT_WINDOW_COUNT; step += 1) {
    const window = { start: recent.start - step * RECENT_WINDOW_MS, end: recent.end - step * RECENT_WINDOW_MS };
    const recentHistory = selectReferenceHistory(historyByDirection, [window]);
    if (!recentHistory) continue;
    const seasonFactor = (profileShare(input.windows) / duration(input.windows)) / (profileShare([window]) / duration([window]));
    return finish(
      "recent_four_weeks",
      slots,
      (slot) => {
        // A slot can cross a boundary of the weekly pattern when the first gap
        // starts off the hour. Average each part against four full references.
        let sum = 0;
        let start = slot.start;
        while (start < slot.end) {
          const firstWeek = Math.floor((start - window.end) / WEEK_MS) + 1;
          const end = Math.min(slot.end, window.end + firstWeek * WEEK_MS);
          for (let week = firstWeek; week < firstWeek + 4; week += 1) {
            sum += energyIn(recentHistory, start - week * WEEK_MS, end - week * WEEK_MS);
          }
          start = end;
        }
        return (sum / 4) * seasonFactor;
      },
      window,
      seasonFactor,
    );
  }

  // 3. Annual consumption with a monthly profile, evenly over the hours of the Swedish calendar month.
  if (input.annualKwh && input.annualKwh > 0) {
    const annual = input.annualKwh;
    return finish(
      "annual_consumption_profile",
      slots,
      (slot) => annual * shareRate(slot.start) * (slot.end - slot.start),
      null,
    );
  }
  return null;
}

type EstimateHistoryRow = {
  id: string;
  period_start: string;
  period_end: string;
  quantity_kwh: number | string;
  status: string;
  source_type: string | null;
  quality_status: string | null;
  direction: "consumption" | "net_consumption";
};

const ESTIMATE_HISTORY_PAGE_SIZE = 1000;
const ESTIMATE_HISTORY_MAX_ROWS = 100_000;

function estimateHistoryCursorTime(timestamp: string) {
  const milliseconds = Date.parse(timestamp);
  // PostgreSQL timestamptz keeps microseconds that Date.parse truncates.
  const fraction = /\.(\d{4,6})(?:Z|[+-])/.exec(timestamp)?.[1];
  return milliseconds * 1_000 + Number(fraction?.padEnd(6, "0").slice(3) ?? 0);
}

async function loadEstimateHistoryWindow(companyId: string, pointId: string, window: TimeWindow, customerId: string) {
  const start = new Date(window.start).toISOString();
  const end = new Date(window.end).toISOString();
  const rows: EstimateHistoryRow[] = [];
  let cursor: { periodStart: string; id: string; time: number } | undefined;
  while (rows.length <= ESTIMATE_HISTORY_MAX_ROWS) {
    const all = supabaseService
      .from("normalized_metering_values_readable_v1")
      .select("id,period_start,period_end,quantity_kwh,status,source_type,quality_status,direction")
      .eq("company_id", companyId)
      .eq("metering_point_id", pointId);
    // En tidigare kunds förbrukning på samma anläggning säger inget om den här kunden.
    const query = all.eq("customer_id", customerId)
      .eq("revision_status", "current")
      .in("direction", ["consumption", "net_consumption"])
      .gte("quantity_kwh", 0)
      .lt("period_start", end)
      .gt("period_end", start)
      .order("period_start", { ascending: true })
      .order("id", { ascending: true })
      .limit(Math.min(ESTIMATE_HISTORY_PAGE_SIZE, ESTIMATE_HISTORY_MAX_ROWS + 1 - rows.length));
    if (cursor) {
      query.or(`period_start.gt.${cursor.periodStart},and(period_start.eq.${cursor.periodStart},id.gt.${cursor.id})`);
    }
    const { data, error } = await query;
    if (error) throw error;
    const page = (data ?? []) as EstimateHistoryRow[];
    const last = page.at(-1);
    if (!last) return rows;
    const time = estimateHistoryCursorTime(last.period_start);
    if (!Number.isFinite(time) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(last.id)) {
      throw new Error("billing_estimate_history_cursor_invalid");
    }
    if (cursor && (time < cursor.time || (time === cursor.time && last.id <= cursor.id))) {
      throw new Error("billing_estimate_history_cursor_not_advanced");
    }
    rows.push(...page);
    cursor = { periodStart: last.period_start, id: last.id, time };
  }
  throw new Error("billing_estimate_history_limit_exceeded");
}

/** Loads the customer's own history on the meter, then estimates the missing windows. */
export async function estimateMissingConsumption(input: {
  companyId: string;
  customerId: string;
  meteringPointId: string;
  windows: TimeWindow[];
  stepMs: number;
  /** Årsförbrukningen som gäller när kunden saknar egen historik. */
  annualKwh: number | null;
}): Promise<ConsumptionEstimate | null> {
  if (input.windows.length === 0) return null;
  const first = input.windows[0].start;
  const last = input.windows[input.windows.length - 1].end;
  const { lastYear, recent } = estimateHistoryReferenceWindows(first, last);

  // Only final values form a reference; earlier estimates must not feed new ones.
  const isFinal = (row: EstimateHistoryRow) => row.status !== "quarantined" && normalizedEstimateKind(row) === null &&
    !(row.source_type === "ediel_utilts" && row.quality_status === "46");
  const load = (window: TimeWindow) => loadEstimateHistoryWindow(input.companyId, input.meteringPointId, window, input.customerId);
  const estimate = (history: EstimateHistoryRow[], annualKwh: number | null) =>
    estimateFromHistory({ windows: input.windows, stepMs: input.stepMs, history, annualKwh });

  const [lastYearHistory, recentHistory] = await Promise.all([load(lastYear), load(recent)]);
  // A source interval may intersect both windows. It still contributes once.
  const rows = new Map([...lastYearHistory, ...recentHistory].map((row) => [row.id, row]));
  for (let step = 1; ; step += 1) {
    const found = estimate([...rows.values()].filter(isFinal), null);
    if (found) return found;
    if (step >= RECENT_WINDOW_COUNT) return estimate([], input.annualKwh);
    const older = await load({ start: recent.start - step * RECENT_WINDOW_MS, end: recent.end - step * RECENT_WINDOW_MS });
    for (const row of older) rows.set(row.id, row);
  }
}

export async function companyEstimatesMissingConsumption(companyId: string): Promise<boolean> {
  const { data, error } = await supabaseService.from("companies").select("metadata").eq("id", companyId).maybeSingle();
  if (error || !data) {
    throw Object.assign(
      new Error("Bolagets inställning för uppskattning av förbrukning kunde inte läsas."),
      { code: "billing_estimation_settings_unavailable" },
    );
  }
  const metadata = (data as { metadata?: Record<string, unknown> | null }).metadata ?? {};
  const billing = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).billing : null;
  // Default on; a tenant can opt out with metadata.billing.estimate_missing_consumption = false.
  return !(billing && typeof billing === "object" && (billing as Record<string, unknown>).estimate_missing_consumption === false);
}
