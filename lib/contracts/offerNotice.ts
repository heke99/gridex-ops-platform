/**
 * The notice period of a contract offer. An offer states it in months
 * (default_notice_months and each price option) or in days. Days are a term of
 * the whole offer and live as `notice_days` in the offer's frozen pricing
 * snapshot; the database copies them to a contract bound to that price version.
 * Offers without the key keep their months. Nothing converts between units.
 */
export const MAX_NOTICE_DAYS = 3650;

type OfferNotice = {
  default_notice_months?: number | null;
  commercial_snapshot?: Record<string, unknown> | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function offerNoticeDays(offer: OfferNotice | null | undefined): number | null {
  const snapshot = record(offer?.commercial_snapshot);
  const value = snapshot?.notice_days ?? record(snapshot?.pricing)?.notice_days;
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_NOTICE_DAYS
    ? value
    : null;
}

/** "30 dagar" or "1 mån"; null when the offer states no notice period. */
export function offerNoticeText(offer: OfferNotice): string | null {
  const days = offerNoticeDays(offer);
  if (days !== null) return `${days} ${days === 1 ? "dag" : "dagar"}`;
  const months = offer.default_notice_months ?? null;
  return months === null ? null : `${months} mån`;
}

/**
 * The website and the external API describe a price option's notice period in
 * whole months only, so an offer in days would be shown as "0 months" there.
 */
export function offerChannelNoticeProblem(
  offer: OfferNotice,
  channel: "internal" | "website" | "api",
): string | null {
  if (channel === "internal" || offerNoticeDays(offer) === null) return null;
  return "Avtalet har uppsägningstid i dagar. Webbplatsen och API:et kan bara visa månader, så avtalet kan bara säljas internt. Uppsägningstiden måste vara angiven i månader om avtalet ska publiceras där.";
}
