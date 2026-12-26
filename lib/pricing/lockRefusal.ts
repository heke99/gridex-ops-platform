/** Priset kunde inte låsas. Texten går att visa för en handläggare. */
export class PricingLockRefusedError extends Error {
  override name = "PricingLockRefusedError";
}
export const ONCE_FEE_ALREADY_CHARGED_MESSAGE =
  "Priset låstes inte. En engångsavgift i beräkningen är redan låst på en annan beräkning för samma avtal och får bara tas ut en gång. Räkna om priset, så försvinner avgiften här.";
