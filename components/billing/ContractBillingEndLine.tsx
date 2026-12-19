// Owner decision 2026-12-19: show the billing end the engine uses (lib/billing/contractBillingEnd).
// A tillsvidare contract is never shown with an unknown end once a notice or a confirmed end exists.
import { BILLING_END_BASIS_LABEL, type DerivedBillingEnd } from "@/lib/billing/contractBillingEnd";

export const OPEN_ENDED_BILLING_TEXT =
  "Tillsvidare – faktureras tills uppsägningstiden har löpt ut eller leveransen har bekräftats avslutad";

export default function ContractBillingEndLine({
  end,
  openEnded = false,
  className = "text-sm text-slate-600",
}: {
  end: DerivedBillingEnd | null | undefined;
  /** The contract has no fixed end (tillsvidare). */
  openEnded?: boolean;
  className?: string;
}) {
  if (end?.lastBillingDay && end.basis) {
    return (
      <p className={className} data-billing-end={end.lastBillingDay} data-billing-end-basis={end.basis}>
        Faktureras till och med <strong>{end.lastBillingDay}</strong> ({BILLING_END_BASIS_LABEL[end.basis]})
      </p>
    );
  }
  if (openEnded) return <p className={className}>{OPEN_ENDED_BILLING_TEXT}</p>;
  return null;
}
