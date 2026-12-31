/** Priset kunde inte låsas. Texten går att visa för en handläggare. */
export class PricingLockRefusedError extends Error {
  override name = "PricingLockRefusedError";
}
export const ONCE_FEE_ALREADY_CHARGED_MESSAGE =
  "Priset låstes inte. En engångsavgift eller händelseavgift i beräkningen är redan låst på en annan beräkning för samma avtal och får bara tas ut en gång. Räkna om priset, så försvinner avgiften här.";
export const ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE =
  "Priset låstes inte. Rättelsen av en uppskattad månad är redan med på en annan faktura, eller har ändrats sedan priset räknades. Räkna om priset, så blir rättelsen rätt här.";
/** Två avgifter med samma kod går inte att skilja åt i kvittensen (gridex_lock_pricing_run). En avgift på 0 kr räknas inte. En person får rätta avtalets pris. */
export function duplicateOnceFeeErrors(lines: Array<{ lineType: string; description: string; amountExVat: number; metadata?: Record<string, unknown> | null }>): string[] {
  const seen = new Map<string, string>();
  const errors: string[] = [];
  for (const { lineType, description, amountExVat, metadata } of lines) {
    if (amountExVat === 0 || !["once_per_contract", "one_time", "event_only"].includes(String(metadata?.lifecycle ?? ""))) continue;
    const event = metadata?.lifecycle === "event_only" ? metadata.billing_event_id || metadata.event || "event" : "contract";
    const key = JSON.stringify([metadata?.component_key || [lineType, description.toLowerCase()], event]);
    const first = seen.get(key);
    if (first) errors.push(`Priset kan inte låsas. Avgifterna ${first} och ${description} har samma kod. Systemet kan då inte se till att var och en tas ut en gång. Ge dem olika koder i avtalets pris, eller ta bort den som är dubbel.`);
    seen.set(key, description);
  }
  return errors;
}
export const DUPLICATE_ONCE_FEE_LOCK_MESSAGE =
  "Priset låstes inte. Två avgifter i beräkningen har samma kod, så systemet kan inte se till att var och en tas ut en gång. Räkna om priset. Då står det vilka avgifter det gäller.";
