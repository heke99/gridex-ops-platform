/**
 * När en avgift tas ut: hur ofta enligt enheten, och i vilka månader enligt datumen. Ren modul utan databas, så att
 * mallen, offertens årskostnad och fakturan läser samma regler.
 */
type Unit = string | null | undefined;

/** Livscykler som stämmer med enheten. En avgift per avtal eller en gång får till exempel inte tas ut varje månad. */
const UNIT_LIFECYCLES: Readonly<Record<string, readonly string[]>> = {
  ore_per_kwh: ["consumption_based", "recurring"],
  sek_per_kwh: ["consumption_based", "recurring"],
  sek_month: ["recurring"],
  sek_site_month: ["per_site", "recurring"],
  sek_invoice: ["per_invoice", "recurring"],
  sek_year: ["annual"],
  sek_contract: ["once_per_contract", "once_per_site"],
  sek_once: ["once_per_contract", "once_per_site"],
  sek_event: ["event_only"],
  percent: ["recurring", "consumption_based", "per_invoice"],
};

export function lifecycleFitsUnit(unit: string, lifecycle: string): boolean {
  return UNIT_LIFECYCLES[unit]?.includes(lifecycle) ?? false;
}

export const LIFECYCLE_UNIT_MESSAGE =
  "Livscykeln passar inte enheten. En engångsavgift (sek_once eller sek_contract) tas ut en gång per avtal eller anläggning, en årsavgift en gång per år och en månadsavgift varje månad. Välj en livscykel som hör till enheten.";
export const COMPONENT_MONTH_MESSAGE =
  "Avgiften måste börja den första dagen i en månad och sluta den sista dagen i en månad. En avgift som börjar eller slutar mitt i månaden kan inte faktureras.";

/**
 * Hur ofta en sparad avgift tas ut. Äldre mallar kunde spara en engångs- eller årsavgift som månadsvis. Enheten är det
 * kunden såg i priset, så den avgör. En kampanj med egen längd och en händelsestyrd avgift behåller sin regel.
 */
export function storedLifecycle(unit: Unit, lifecycle: string | null | undefined): string | null | undefined {
  if (!["recurring", "per_site", "per_invoice", "consumption_based", "annual", "once_per_contract", "once_per_site"].includes(lifecycle ?? "recurring")) return lifecycle;
  if ((unit === "sek_once" || unit === "sek_contract") && !lifecycleFitsUnit(unit, lifecycle ?? "")) return "once_per_contract";
  if (unit === "sek_year") return "annual";
  return lifecycle;
}

type Dated = { validFrom?: string | null; validTo?: string | null };
type Period = { periodStart: string; periodEnd: string };

function boundaryTimestamp(value: string | null | undefined, endInclusive = false): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return endInclusive && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parsed + 24 * 60 * 60 * 1000 : parsed;
}

export function periodOverlaps(validFrom: string | null | undefined, validTo: string | null | undefined, periodStart: string, periodEnd: string): boolean {
  const start = Date.parse(periodStart);
  const end = Date.parse(periodEnd);
  const componentStart = boundaryTimestamp(validFrom);
  const componentEnd = boundaryTimestamp(validTo, true);
  if (componentStart !== null && componentStart >= end) return false;
  if (componentEnd !== null && componentEnd <= start) return false;
  return true;
}

/** Börjar eller slutar raden inne i perioden? */
export function midPeriodBoundary(row: Dated, period: Period): "start" | "end" | null {
  const start = Date.parse(period.periodStart);
  const end = Date.parse(period.periodEnd);
  const inside = (value: number | null) => value !== null && value > start && value < end;
  if (inside(boundaryTimestamp(row.validFrom))) return "start";
  return inside(boundaryTimestamp(row.validTo, true)) ? "end" : null;
}

/** Datumen i en mall: första respektive sista dagen i en månad. */
export const isFirstDayOfMonth = (date: string): boolean => date.slice(8, 10) === "01";
export const isLastDayOfMonth = (date: string): boolean =>
  new Date(Date.parse(date) + 24 * 60 * 60 * 1000).getUTCDate() === 1;

function addMonthsIso(value: string, months: number): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const originalDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(originalDay, lastDay));
  return date.toISOString();
}

/** Gäller raden i perioden enligt sina datum och, för en kampanj, sin längd i månader? */
export function componentRunsInPeriod(component: Dated & { metadata?: Record<string, unknown> }, period: Period & { activeFrom?: string | null }): boolean {
  if (!periodOverlaps(component.validFrom, component.validTo, period.periodStart, period.periodEnd)) return false;
  const metadata = component.metadata ?? {};
  if (metadata.lifecycle !== "limited_campaign") return true;
  const duration = Number(metadata.duration_months ?? 0);
  if (!(duration > 0)) return true;
  const contractStart = period.activeFrom ?? period.periodStart;
  const startsOn = metadata.starts_on_mode === "contract_start" || typeof metadata.starts_on !== "string" || !metadata.starts_on
    ? contractStart : metadata.starts_on;
  const campaignEnd = addMonthsIso(startsOn, duration);
  return !campaignEnd || Date.parse(period.periodStart) < Date.parse(campaignEnd);
}

/**
 * Äldre erbjudanden sparade mallens sista säljdag som slutdatum på priset. Dagen säger när avtalet slutar säljas, inte när
 * kundens pris slutar gälla. Offertens årskostnad och fakturan läser därför raden utan den dagen. Ett tillägg från mallen
 * har en egen valpolicy och ett eget slutdatum, och det behålls.
 */
export function withoutLastSaleDay<Row extends Dated & { selectionPolicy?: string | null }>(
  rows: Row[], lastSaleDay: string | null | undefined, periodEnd: string,
): { rows: Row[]; warning: string | null } {
  const day = lastSaleDay?.slice(0, 10);
  const carries = (row: Row) => Boolean(day) && !row.selectionPolicy && row.validTo?.slice(0, 10) === day;
  if (!day || !rows.some(carries)) return { rows, warning: null };
  return {
    rows: rows.map((row) => carries(row) ? { ...row, validTo: null } : row),
    warning: boundaryTimestamp(day, true)! < Date.parse(periodEnd)
      ? `Erbjudandets sista säljdag är ${day}. Dagen står också som slutdatum på priset, men priset slutar inte gälla då. Det räknas därför även efter den dagen.` : null,
  };
}
