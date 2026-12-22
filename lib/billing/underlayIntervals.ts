import { isCanonicalUtiltsDecimal } from "@/lib/ediel/utilts/exactDecimal";
import { parseBillingMonth, stockholmLocalToUtc, stockholmDateForInstant, strictIsoDate } from "@/lib/time/stockholm";

export type JsonRecord = Record<string, unknown>;

export function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function object(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

export function quantityKwh(row: JsonRecord): string {
  if (!isCanonicalUtiltsDecimal(row.quantity_kwh) || row.unit !== 'kWh') throw new Error('billing_exact_kwh_source_required');
  return row.quantity_kwh;
}

export function addDays(date: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Ogiltigt kalenderdatum: ${date}`);
  const cursor = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]) + days,
    ),
  );
  return cursor.toISOString().slice(0, 10);
}

export function localDateBoundary(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Ogiltigt kalenderdatum: ${date}`);
  return stockholmLocalToUtc({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  }).toISOString();
}

export function underlayIntervalPeriod(
  underlay: Record<string, unknown>,
  period: { start: string; end: string },
): { start: string; end: string } {
  const payload = object(underlay.payload);
  const explicitStart = payload.billing_period_start_instant;
  const explicitEnd = payload.billing_period_end_instant;
  const hasExplicitPeriod = explicitStart !== undefined || explicitEnd !== undefined;
  const instant = (value: unknown, field: string): string => {
    const raw = text(value);
    if (!raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)
      || !Number.isFinite(Date.parse(raw))) {
      throw new Error(`Fakturaperiodens ${field} saknar en giltig tidpunkt med tidszon.`);
    }
    return raw;
  };
  const legacyBoundary = (value: unknown, fallback: string, field: string): string => {
    const raw = text(value);
    if (!raw) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return instant(raw, field);
    const [year, month, day] = strictIsoDate(raw, field).split("-").map(Number);
    return stockholmLocalToUtc({ year, month, day }).toISOString();
  };
  const start = hasExplicitPeriod
    ? instant(explicitStart, "billing_period_start_instant")
    : legacyBoundary(underlay.billing_period_start, period.start, "billing_period_start");
  const end = hasExplicitPeriod
    ? instant(explicitEnd, "billing_period_end_instant")
    : legacyBoundary(underlay.billing_period_end, period.end, "billing_period_end");
  if (Date.parse(end) <= Date.parse(start)) {
    throw new Error("Fakturaperiodens slut måste ligga efter dess början.");
  }
  if (hasExplicitPeriod) {
    if ((payload.billing_period_timezone !== undefined && payload.billing_period_timezone !== "Europe/Stockholm")
      || (payload.billing_period_end_exclusive !== undefined && payload.billing_period_end_exclusive !== true)) {
      throw new Error("Fakturaperiodens tidszon eller exklusiva slutgräns är ogiltig.");
    }
    for (const [field, boundary] of [["billing_period_start", start], ["billing_period_end", end]] as const) {
      const civilDate = text(underlay[field]);
      if (civilDate && /^\d{4}-\d{2}-\d{2}$/.test(civilDate)
        && strictIsoDate(civilDate, field) !== stockholmDateForInstant(boundary)) {
        throw new Error("Fakturaperiodens bevarade tidpunkt motsäger dess svenska kalenderdatum.");
      }
    }
  }
  return { start, end };
}

export function instantMicros(value: string): bigint | null {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  const fraction = /:\d{2}\.(\d+)(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(value)?.[1] ?? "";
  return BigInt(milliseconds) * BigInt(1000) + BigInt(fraction.slice(3, 6).padEnd(3, "0"));
}

export function edielNormalTimeMonth(billingMonth: string): { start: string; end: string } {
  const { year, month } = parseBillingMonth(billingMonth);
  const normalTimeOffset = 60 * 60 * 1000;
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - normalTimeOffset).toISOString(),
    end: new Date(Date.UTC(year, month, 1) - normalTimeOffset).toISOString(),
  };
}

export function ongoingReceivedSupplyStart(period: JsonRecord): number | null {
  if (text(period.source) !== "ediel_qualified_source" || !text(period.source_message_id)) return null;
  if (!["active", "confirmed_by_grid_owner"].includes(String(period.status))) return null;
  if (text(period.end_date) || text(period.actual_end_date) || text(period.market_end_at)) return null;
  const start = text(period.market_start_at);
  if (!start || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(start)) return null;
  const instant = Date.parse(start);
  return Number.isFinite(instant) ? instant : null;
}

export type SegmentBounds = {
  start: string;
  end: string;
  missingMarketEnd: boolean;
};

/** Civil (Stockholm) last days that cap an ended supply's billing. */
export type SegmentEndCaps = {
  /** The customer's move-out day: nothing is billed after it. */
  moveOutDate?: string | null;
  /** The contract's last day: an extension to the market end never runs past it. */
  contractEndDate?: string | null;
  /**
   * Tillsvidare contract without a registered notice (owner decision 2026-12-19):
   * no contract cap, the extension runs to the confirmed market end.
   */
  openEndedContract?: boolean;
};

const civilDatePattern = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The exact end of the closed part of a supply that continued under a new contract, when that part ends with the
 * grid owner's metered month (Swedish normal time) instead of Swedish midnight; otherwise null. In summer the month's
 * last hour then belongs to the replaced contract (gridex_billing_source.supply_change_at_v1).
 */
export function contractChangeMonthEnd(period: JsonRecord): string | null {
  const endDate = text(period.end_date), marketEnd = text(period.market_end_at);
  if (period.source_process !== "contract_change" || period.status !== "ended" || !endDate || !civilDatePattern.test(endDate) || !marketEnd) return null;
  const meterMonthEnd = Date.parse(`${addDays(endDate, 1)}T00:00:00+01:00`);
  return Date.parse(marketEnd) === meterMonthEnd && meterMonthEnd > Date.parse(localDateBoundary(addDays(endDate, 1)))
    ? new Date(meterMonthEnd).toISOString() : null;
}

/** The end the contract itself must cover: without the metered month's last hour after a contract change. */
export function contractSegmentEnd(period: JsonRecord, segmentEnd: string): string {
  const changeEnd = contractChangeMonthEnd(period);
  return changeEnd !== null && Date.parse(changeEnd) === Date.parse(segmentEnd) ? localDateBoundary(addDays(String(period.end_date), 1)) : segmentEnd;
}

/**
 * Owner decision 2026-12-19: an ended supply is billed up to the
 * Ediel-confirmed market end when that is later than the civil end, but never
 * past the contract's end (billing end = min(market end, contract end)), and
 * nothing is billed after the customer's move-out day. Without a known
 * contract end the supply is not extended past its civil end, except for a
 * tillsvidare contract without a notice (openEndedContract), which is billed
 * to the confirmed market end. The caps come from contractBillingEnd.
 */
export function segmentBounds(
  period: JsonRecord,
  monthStart: string,
  monthEnd: string,
  normalTime: { start: string; end: string },
  caps: SegmentEndCaps = {},
): SegmentBounds {
  const contractEnd = caps.contractEndDate && civilDatePattern.test(caps.contractEndDate)
    ? localDateBoundary(addDays(caps.contractEndDate, 1)) : null;
  // Billed in the same metered months as before the change.
  const changeEnd = contractChangeMonthEnd(period), changeStart = text(period.market_start_at);
  // Nothing of the closed part is left in this month: an empty segment that no value touches.
  if (changeEnd !== null && Date.parse(changeEnd) <= Date.parse(normalTime.start)) return { start: monthEnd, end: monthEnd, missingMarketEnd: false };
  const raw = changeEnd !== null && changeStart !== null ? {
    start: new Date(Math.max(Date.parse(normalTime.start), Date.parse(changeStart))).toISOString(),
    end: new Date(Math.min(Date.parse(normalTime.end), Date.parse(changeEnd))).toISOString(),
    missingMarketEnd: false,
  } : segmentBoundsBeforeMoveOut(period, monthStart, monthEnd, normalTime, contractEnd,
    contractEnd === null && caps.openEndedContract === true);
  // A period loaded for a later month only because of its market end, but not
  // extended into it (contract or civil end earlier), has an empty segment.
  const bounded = Date.parse(raw.end) < Date.parse(raw.start) ? { ...raw, end: raw.start } : raw;
  const moveOut = caps.moveOutDate && civilDatePattern.test(caps.moveOutDate)
    ? localDateBoundary(addDays(caps.moveOutDate, 1)) : null;
  if (moveOut === null || Date.parse(moveOut) >= Date.parse(bounded.end)) return bounded;
  return { ...bounded, end: Date.parse(moveOut) > Date.parse(bounded.start) ? moveOut : bounded.start };
}

/**
 * The exclusive end of an ended supply's billing past its civil end (the same
 * rule as segmentBounds and gridex_billing_source.market_end_extension_v1):
 * the earlier of the confirmed market end and the contract's last billable
 * day, and never after a move-out. Null when the supply is not extended.
 * Used by the billing gate so the values of the extra days can be billed.
 */
export function marketEndExtensionEnd(period: JsonRecord, caps: SegmentEndCaps | null | undefined): string | null {
  const changeEnd = contractChangeMonthEnd(period);
  if (changeEnd !== null) {
    const moveOut = caps?.moveOutDate && civilDatePattern.test(caps.moveOutDate) ? localDateBoundary(addDays(caps.moveOutDate, 1)) : null;
    return moveOut !== null && Date.parse(moveOut) < Date.parse(changeEnd) ? null : changeEnd;
  }
  if (!caps || period.status !== "ended") return null;
  const endDate = text(period.end_date);
  const marketEnd = text(period.market_end_at);
  if (!endDate || !civilDatePattern.test(endDate) || !marketEnd || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(marketEnd)) return null;
  const civilEnd = instantMicros(localDateBoundary(addDays(endDate, 1)));
  const candidates: Array<[string, bigint | null]> = [[new Date(Date.parse(marketEnd)).toISOString(), instantMicros(marketEnd)]];
  if (caps.contractEndDate && civilDatePattern.test(caps.contractEndDate)) {
    const contractEnd = localDateBoundary(addDays(caps.contractEndDate, 1));
    candidates.push([contractEnd, instantMicros(contractEnd)]);
  } else if (caps.openEndedContract !== true) return null;
  if (caps.moveOutDate && civilDatePattern.test(caps.moveOutDate)) {
    const moveOut = localDateBoundary(addDays(caps.moveOutDate, 1));
    candidates.push([moveOut, instantMicros(moveOut)]);
  }
  if (civilEnd === null || candidates.some(([, micros]) => micros === null)) return null;
  const [end, endMicros] = candidates.reduce((min, next) => (next[1]! < min[1]! ? next : min));
  return endMicros! > civilEnd ? end : null;
}

function segmentBoundsBeforeMoveOut(
  period: JsonRecord,
  monthStart: string,
  monthEnd: string,
  normalTime: { start: string; end: string },
  contractEnd: string | null,
  openEndedContract = false,
): SegmentBounds {
  const receivedStart = ongoingReceivedSupplyStart(period);
  if (receivedStart !== null) {
    return {
      start: new Date(Math.max(Date.parse(normalTime.start), receivedStart)).toISOString(),
      end: normalTime.end,
      missingMarketEnd: false,
    };
  }
  const periodStart = localDateBoundary(String(period.start_date));
  const civilEnd = period.end_date
    ? localDateBoundary(addDays(String(period.end_date), 1))
    : monthEnd;
  const start = Date.parse(monthStart) >= Date.parse(periodStart) ? monthStart : periodStart;
  const end = Date.parse(monthEnd) <= Date.parse(civilEnd) ? monthEnd : civilEnd;
  if (period.status !== "ended" && period.status !== "ending") return { start, end, missingMarketEnd: false };
  if (period.status === "ending" && (!text(period.source_end_message_id) || !text(period.end_date))) {
    return { start, end, missingMarketEnd: true };
  }

  const marketEnd = text(period.market_end_at);
  const marketEndMicros = marketEnd && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(marketEnd) ? instantMicros(marketEnd) : null;
  if (marketEnd === null || marketEndMicros === null) return { start, end, missingMarketEnd: true };
  const marketStart = text(period.market_start_at);
  const marketStartMicros = marketStart && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(marketStart) ? instantMicros(marketStart) : null;
  const startMicros = instantMicros(start);
  if (period.status === "ending" && (marketStartMicros === null || marketStartMicros >= marketEndMicros)) {
    return { start, end, missingMarketEnd: true };
  }
  // Ended and ending periods share the exact market window: hours between the
  // civil start date and a later market start had no supply and are not billed.
  const exactStart = marketStart !== null && marketStartMicros !== null
    && startMicros !== null && marketStartMicros > startMicros ? marketStart : start;
  const endMicros = instantMicros(end);
  // A confirmed (ended) market end after the civil end extends the supply up
  // to the earlier of the market end and the contract end (never past it); an
  // open-ended (tillsvidare) contract without a notice has no contract cap.
  const civilEndMicros = period.end_date ? instantMicros(civilEnd) : null;
  const contractEndMicros = contractEnd === null ? null : instantMicros(contractEnd);
  if (period.status === "ended" && civilEndMicros !== null && marketEndMicros > civilEndMicros
    && (openEndedContract || (contractEndMicros !== null && contractEndMicros > civilEndMicros))) {
    const candidates: Array<[string, bigint]> = [[marketEnd, marketEndMicros]];
    if (contractEnd !== null && contractEndMicros !== null) candidates.push([contractEnd, contractEndMicros]);
    const monthEndMicros = instantMicros(monthEnd);
    if (monthEndMicros !== null) candidates.push([monthEnd, monthEndMicros]);
    const [extendedEnd, extendedEndMicros] = candidates.reduce((min, next) => (next[1] < min[1] ? next : min));
    const extendedStart = instantMicros(exactStart);
    if (extendedStart !== null && extendedEndMicros > extendedStart) {
      return { start: exactStart, end: extendedEnd, missingMarketEnd: false };
    }
  }
  return { start: exactStart, end: endMicros !== null && marketEndMicros < endMicros ? marketEnd : end, missingMarketEnd: false };
}

export type BoundaryWindow = { start: string; end: string };
export type MonthBoundaryWindows = { start: BoundaryWindow | null; end: BoundaryWindow | null };

// FK-09: between April and October the civil (Swedish time) and the Ediel
// normal-time (UTC+1) month boundaries differ by one hour. That hour is the
// boundary window; it must belong to exactly one month of a supply period.
export function monthBoundaryWindows(
  civil: { start: string; end: string },
  normalTime: { start: string; end: string },
): MonthBoundaryWindows {
  const window = (a: string, b: string): BoundaryWindow | null => {
    const first = Date.parse(a), second = Date.parse(b);
    if (!Number.isFinite(first) || !Number.isFinite(second) || first === second) return null;
    return {
      start: new Date(Math.min(first, second)).toISOString(),
      end: new Date(Math.max(first, second)).toISOString(),
    };
  };
  return { start: window(civil.start, normalTime.start), end: window(civil.end, normalTime.end) };
}

// The earliest instant the period itself supplies: its exact market start when
// present, otherwise the Swedish midnight of its civil start date.
export function periodOwnStart(period: JsonRecord): string | null {
  const market = text(period.market_start_at);
  if (market && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(market) && Number.isFinite(Date.parse(market))) {
    return new Date(Date.parse(market)).toISOString();
  }
  const civil = text(period.start_date);
  return civil && /^\d{4}-\d{2}-\d{2}$/.test(civil) ? localDateBoundary(civil) : null;
}

/**
 * FK-09: one time frame per supply period across month changes. A boundary
 * window already held by an underlay of the neighbouring month stays there;
 * an unheld window at the month start belongs to this month (also the first
 * hour of a supply that starts on the 1st in summer time). The month end only
 * yields its window when the next month already holds it.
 */
export function alignSegmentToNeighbourMonths(
  segment: { start: string; end: string },
  windows: MonthBoundaryWindows,
  ownStart: string | null,
  claimed: { start: boolean; end: boolean },
): { start: string; end: string } {
  let start = Date.parse(segment.start);
  let end = Date.parse(segment.end);
  if (windows.start) {
    const from = Date.parse(windows.start.start), until = Date.parse(windows.start.end);
    if (start >= from && start <= until) {
      if (claimed.start) start = Math.max(start, until);
      else if (start === until && ownStart !== null) start = Math.max(from, Math.min(start, Date.parse(ownStart)));
    }
  }
  if (windows.end && claimed.end) {
    const from = Date.parse(windows.end.start), until = Date.parse(windows.end.end);
    if (end > from && end <= until) end = from;
  }
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export function clipMeteringRowToSegment(
  row: JsonRecord,
  segmentStart: string,
  segmentEnd: string,
): JsonRecord | null {
  const originalStart = instantMicros(String(row.period_start));
  const originalEnd = instantMicros(String(row.period_end));
  const windowStart = instantMicros(segmentStart);
  const windowEnd = instantMicros(segmentEnd);
  if (originalStart === null || originalEnd === null || originalEnd <= originalStart ||
      windowStart === null || windowEnd === null || originalEnd <= windowStart || originalStart >= windowEnd) {
    return null;
  }
  // No source grants a uniform distribution across a partial interval. Keep
  // the authentic quantity/period and hold this segment for finer source data.
  return {
    ...row,
    quantity_kwh: quantityKwh(row),
    unit: "kWh",
    metadata: {
      ...object(row.metadata),
      original_period_start: row.period_start,
      original_period_end: row.period_end,
      partial_source_interval: originalStart < windowStart || originalEnd > windowEnd,
    },
  };
}

export function validateIntervalCoverage(
  rows: JsonRecord[],
  segmentStart: string,
  segmentEnd: string,
): { missing: number; warnings: string[] } {
  const warnings: string[] = [];
  const sorted = rows.map((row) => ({
    row,
    start: instantMicros(String(row.period_start)),
    end: instantMicros(String(row.period_end)),
  })).sort((a, b) => {
    if (a.start === null && b.start !== null) return 1;
    if (b.start === null && a.start !== null) return -1;
    if (a.start !== null && b.start !== null && a.start !== b.start) return a.start < b.start ? -1 : 1;
    return String(a.row.id).localeCompare(String(b.row.id));
  });
  const seen = new Set<string>();
  let cursor = instantMicros(segmentStart);
  const windowEnd = instantMicros(segmentEnd);
  if (cursor === null || windowEnd === null || windowEnd <= cursor) {
    return { missing: 1, warnings: ["Fakturasegmentet har ogiltig start eller sluttid."] };
  }
  let cursorLabel = segmentStart;
  let gapCount = 0;

  for (const {row, start, end} of sorted) {
    if (start === null || end === null || end <= start) {
      warnings.push("Ett mätintervall har ogiltig start eller sluttid.");
      continue;
    }
    const key = `${start}|${end}|${text(row.register_code) ?? ""}|${text(row.product_code) ?? ""}|${text(row.direction) ?? ""}`;
    if (seen.has(key))
      warnings.push(
        "Dubbla aktuella mätvärden finns för samma intervall och register.",
      );
    seen.add(key);
    if (start < cursor)
      warnings.push("Överlappande mätintervall finns i fakturasegmentet.");
    if (start > cursor) {
      gapCount += 1;
      warnings.push(
        `Mätvärdeslucka finns från ${cursorLabel} till ${String(row.period_start)}.`,
      );
    }
    if (end > cursor) {
      cursor = end;
      cursorLabel = String(row.period_end);
    }
  }
  if (cursor < windowEnd) {
    gapCount += 1;
    warnings.push(`Mätvärdeslucka finns fram till ${segmentEnd}.`);
  }
  if (cursor > windowEnd)
    warnings.push("Ett mätintervall sträcker sig utanför fakturasegmentets sluttid.");
  if (rows.length === 0)
    warnings.push("Mätvärden saknas i fakturasegmentet.");
  return { missing: gapCount, warnings: [...new Set(warnings)] };
}
