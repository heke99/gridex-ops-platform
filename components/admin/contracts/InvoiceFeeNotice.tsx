"use client";

import { useEffect, useRef, useState } from "react";
import { INVOICE_FEE_NOTICE } from "@/lib/customer-contracts/consumerInvoiceFee";

/** Belopp över 0, skrivet med komma eller punkt. */
export function hasInvoiceFee(value: unknown): boolean {
  return typeof value === "string" && Number(value.trim().replace(/\s/g, "").replace(",", ".")) > 0;
}

/** Varnar när fältet i samma formulär har en fakturaavgift över 0. Servern stoppar nya konsumentavtal. */
export function InvoiceFeeNotice({ field, initialValue }: { field: string; initialValue?: number | string | null }) {
  const anchor = useRef<HTMLParagraphElement>(null);
  const [charged, setCharged] = useState(() => hasInvoiceFee(String(initialValue ?? "")));

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const read = () => {
      const input = form.elements.namedItem(field);
      setCharged(input instanceof HTMLInputElement && hasInvoiceFee(input.value));
    };
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
    };
  }, [field]);

  return (
    <p ref={anchor} role="status" className={charged ? "min-w-0 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" : "sr-only"}>
      {charged ? INVOICE_FEE_NOTICE : ""}
    </p>
  );
}
