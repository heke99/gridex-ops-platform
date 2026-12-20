"use client";

// G2-DYNPRIS-SAMTYCKE (ägarbeslut): vid import av ett redan signerat avtal med
// tim- eller kvartspris bekräftar personalen att det signerade avtalet innehåller
// kundens samtycke. Rutan visas bara för sådana avtal; servern validerar den.
// Ägarbeslut 2026-12-20: samma regel som alla kanaler (requiresQuarterHourPriceConsent),
// alltså även ett erbjudande vars pris eller avräkning är per kvart enligt prisunderlaget.
import { useEffect, useRef, useState } from "react";
import { requiresQuarterHourPriceConsent } from "@/lib/pricing/quarterHourPriceConsent";

export const STAFF_DYNAMIC_PRICE_CONSENT_LABEL =
  "Kunden har samtyckt till kvartspris (dynamiskt elpris) i det signerade avtalet";

export function DynamicPriceConsentField(props: {
  name: string;
  value?: string;
  /** Known contract type (fixed offer). */
  contractType?: string | null;
  /** Form fields whose current value decides the contract type, in priority order. */
  typeFieldNames?: string[];
  /** Offer select and the contract type of each offer id. */
  offerFieldName?: string;
  offerTypes?: Record<string, string>;
  /** Offer id -> whether its published price snapshots need the consent (server-side rule). */
  offerPriceConsent?: Record<string, boolean>;
  error?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [dynamic, setDynamic] = useState(requiresQuarterHourPriceConsent({ contractType: props.contractType ?? null }));
  const { contractType, typeFieldNames, offerFieldName, offerTypes, offerPriceConsent } = props;

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => {
      const data = new FormData(form);
      let type: string | null = contractType ?? null;
      for (const name of typeFieldNames ?? []) {
        const value = data.get(name);
        if (typeof value === "string" && value) { type = value; break; }
      }
      const offer = offerFieldName ? data.get(offerFieldName) : null;
      const offerId = typeof offer === "string" && offer ? offer : null;
      if (!type && offerId) type = offerTypes?.[offerId] ?? null;
      setDynamic(requiresQuarterHourPriceConsent({ contractType: type }) || (offerId ? offerPriceConsent?.[offerId] === true : false));
    };
    read();
    form.addEventListener("change", read);
    return () => form.removeEventListener("change", read);
  }, [contractType, typeFieldNames, offerFieldName, offerTypes, offerPriceConsent]);

  return (
    <div ref={ref} className="md:col-span-2">
      {dynamic ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name={props.name} value={props.value ?? "yes"} className="mt-1 size-4 shrink-0" />
          <span className="text-slate-700">{STAFF_DYNAMIC_PRICE_CONSENT_LABEL}</span>
        </label>
      ) : null}
      {props.error ? <p className="text-xs text-red-700">{props.error}</p> : null}
    </div>
  );
}
