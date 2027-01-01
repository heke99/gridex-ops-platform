"use client";

import { IntakeCompanyField } from './IntakeCompanyBinding'

import { useEffect, useMemo, useRef, useState } from "react";

type IntakeOffer = {
  id: string;
  name: string;
  contract_type:
    | "fixed"
    | "variable_monthly"
    | "variable_hourly"
    | "variable_quarterly"
    | "portfolio"
    | "mixed";
  fixed_price_ore_per_kwh: number | null;
  areaPrices?: Record<string, number | null> | null;
  spot_markup_ore_per_kwh: number | null;
  variable_fee_ore_per_kwh: number | null;
  monthly_fee_sek: number | null;
  invoice_fee_sek: number | null;
  start_fee_sek: number | null;
  admin_fee_sek: number | null;
  break_fee_sek: number | null;
  green_fee_mode: "none" | "sek_month" | "ore_per_kwh";
  green_fee_value: number | null;
  default_binding_months: number | null;
  default_notice_months: number | null;
  default_notice_days?: number | null;
  optional_fee_lines: Array<Record<string, unknown>> | null;
};

type Props = {
  offers: IntakeOffer[];
  values?: Record<string, string | undefined>;
};

function formatOptionalFeeLines(
  lines: Array<Record<string, unknown>> | null,
): string {
  if (!lines || lines.length === 0) return "";

  return lines
    .map((line) => {
      const label = typeof line.label === "string" ? line.label : "";
      const amount =
        typeof line.amount === "number" || typeof line.amount === "string"
          ? String(line.amount)
          : "";
      const unit = typeof line.unit === "string" ? line.unit : "sek";
      return `${label} | ${amount} | ${unit}`;
    })
    .join("\n");
}

function setFieldValue(name: string, value: string) {
  const field = document.querySelector<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >(`[name="${name}"]`);

  if (!field || field.disabled) return;
  if (field instanceof HTMLInputElement) {
    // Never rewrite a radio's or checkbox's own value, and file inputs cannot be set.
    if (field.type === "file") return;
    if (field.type === "radio" || field.type === "checkbox") {
      const options = document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);
      options.forEach((option) => {
        const checked = option.type === "radio" ? option.value === value : value === "on" || value === "true";
        if (option.checked === checked) return;
        option.checked = checked;
        option.dispatchEvent(new Event("click", { bubbles: true }));
      });
      return;
    }
  }

  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

const OFFER_PREFILL_FIELDS = [
  "contractTypeOverride",
  "greenFeeMode",
  "fixedPriceOrePerKwh",
  "spotMarkupOrePerKwh",
  "variableFeeOrePerKwh",
  "monthlyFeeSek",
  "invoiceFeeSek",
  "startFeeSek",
  "adminFeeSek",
  "breakFeeSek",
  "greenFeeValue",
  "bindingMonths",
  "noticeMonths",
  "optionalFeeLines",
] as const;

function tokenizeRules(value: string | null): string[] {
  return (value ?? "")
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function matchesRule(ruleValue: string | null, selectedValue: string): boolean {
  const rules = tokenizeRules(ruleValue);
  if (rules.length === 0) return true;
  return rules.includes(selectedValue);
}

function isPlaceholderField(
  field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
): field is HTMLInputElement | HTMLTextAreaElement {
  return (
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
  );
}

function toggleSectionVisibility(attribute: string, selectedValue: string) {
  const sections = document.querySelectorAll<HTMLElement>(`[${attribute}]`);

  sections.forEach((section) => {
    const shouldShow = matchesRule(
      section.getAttribute(attribute),
      selectedValue,
    );
    section.hidden = !shouldShow;

    const formFields = section.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input, select, textarea");

    formFields.forEach((field) => {
      if (field.hasAttribute("data-keep-enabled")) return;
      field.disabled = !shouldShow;
    });
  });
}

function syncConditionalRequired(
  attribute: string,
  selectedValue: string,
  inputType: "customer" | "flow",
) {
  const fields = document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(`[${attribute}]`);

  fields.forEach((field) => {
    const isRequired = matchesRule(
      field.getAttribute(attribute),
      selectedValue,
    );
    field.required = isRequired && !field.disabled;

    const wrapper = field.closest("label");
    if (wrapper) {
      wrapper.dataset.required =
        isRequired && !field.disabled ? "true" : "false";
    }

    if (inputType === "customer" && isPlaceholderField(field)) {
      if (field.name === "firstName") {
        field.placeholder =
          selectedValue === "private" ? "Förnamn" : "Kontaktperson förnamn";
      }

      if (field.name === "lastName") {
        field.placeholder =
          selectedValue === "private" ? "Efternamn" : "Kontaktperson efternamn";
      }
    }
  });
}

function syncDynamicLabels(attribute: string, selectedValue: string) {
  const labels = document.querySelectorAll<HTMLElement>(`[${attribute}]`);

  labels.forEach((label) => {
    const nextText =
      label.dataset[`label${selectedValue}` as keyof DOMStringMap];
    if (typeof nextText === "string" && nextText.trim()) {
      label.textContent = nextText;
    }
  });
}

function copySiteAddressToBillingAddress() {
  const mapping: Array<[string, string]> = [
    ["street", "billingStreet"],
    ["postalCode", "billingPostalCode"],
    ["city", "billingCity"],
    ["country", "billingCountry"],
  ];

  for (const [sourceName, targetName] of mapping) {
    const source = document.querySelector<HTMLInputElement | HTMLSelectElement>(
      `[name="${sourceName}"]`,
    );
    const target = document.querySelector<HTMLInputElement>(
      `[name="${targetName}"]`,
    );
    if (!target) continue;
    target.value =
      source?.value || (targetName === "billingCountry" ? "SE" : "");
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

function syncDynamicForm(customerType: string, flowType: string) {
  toggleSectionVisibility("data-customer-section", customerType);
  toggleSectionVisibility("data-flow-section", flowType);
  syncConditionalRequired("data-required-customer", customerType, "customer");
  syncConditionalRequired("data-required-flow", flowType, "flow");
  syncDynamicLabels("data-label-for-customer", customerType);
  syncDynamicLabels("data-label-for-flow", flowType);
}

export default function CustomerIntakeEnhancer({ offers, values = {} }: Props) {
  const [selectedOfferId, setSelectedOfferId] = useState("");

  // Values returned by the server action are restored once. Restoring the offer
  // select triggers the template prefill, so the restore is re-applied after
  // that prefill; later offer changes by the user are left alone.
  const pendingRestore = useRef<Props["values"] | null>(null);
  useEffect(() => {
    if (Object.keys(values).length === 0) return;
    // Only a result that carries the offer selection needs the post-prefill
    // re-apply; a success result (no offer) must not affect later offer changes.
    pendingRestore.current = typeof values.contractOfferId === "string" ? values : null;

    for (const [name, value] of Object.entries(values)) {
      if (typeof value !== "string") continue;
      setFieldValue(name, value);
    }
  }, [values]);

  useEffect(() => {
    const contractSelect = document.querySelector<HTMLSelectElement>(
      '[name="contractOfferId"]',
    );
    const flowSelect = document.querySelector<HTMLSelectElement>(
      '[name="intakeFlowType"]',
    );
    const customerTypeSelect = document.querySelector<HTMLSelectElement>(
      '[name="customerType"]',
    );

    if (!contractSelect || !flowSelect || !customerTypeSelect) {
      return;
    }

    const syncState = () => {
      setSelectedOfferId(contractSelect.value);
      syncDynamicForm(customerTypeSelect.value, flowSelect.value);
    };

    syncState();

    contractSelect.addEventListener("change", syncState);
    flowSelect.addEventListener("change", syncState);
    customerTypeSelect.addEventListener("change", syncState);

    return () => {
      contractSelect.removeEventListener("change", syncState);
      flowSelect.removeEventListener("change", syncState);
      customerTypeSelect.removeEventListener("change", syncState);
    };
  }, []);

  useEffect(() => {
    const checkbox = document.querySelector<HTMLInputElement>(
      "[data-copy-billing-address]",
    );
    if (!checkbox) return;

    const sync = () => {
      if (checkbox.checked) copySiteAddressToBillingAddress();
    };

    const sources = ["street", "postalCode", "city", "country"]
      .map((name) =>
        document.querySelector<HTMLInputElement | HTMLSelectElement>(
          `[name="${name}"]`,
        ),
      )
      .filter((field): field is HTMLInputElement | HTMLSelectElement =>
        Boolean(field),
      );

    checkbox.addEventListener("change", sync);
    sources.forEach((field) => field.addEventListener("input", sync));
    sources.forEach((field) => field.addEventListener("change", sync));
    sync();

    return () => {
      checkbox.removeEventListener("change", sync);
      sources.forEach((field) => field.removeEventListener("input", sync));
      sources.forEach((field) => field.removeEventListener("change", sync));
    };
  }, []);

  const selectedOffer = useMemo(
    () => offers.find((offer) => offer.id === selectedOfferId) ?? null,
    [offers, selectedOfferId],
  );

  const previousOfferId = useRef("");
  useEffect(() => {
    const hadOffer = previousOfferId.current !== "";
    previousOfferId.current = selectedOffer?.id ?? "";
    if (!selectedOffer) {
      // Deselecting a template must not leave its prefilled terms behind: a
      // remaining contract type would otherwise create a one-off contract.
      if (hadOffer) OFFER_PREFILL_FIELDS.forEach((name) => setFieldValue(name, ""));
      return;
    }

    setFieldValue("contractTypeOverride", selectedOffer.contract_type);
    setFieldValue("greenFeeMode", selectedOffer.green_fee_mode);
    const area = document.querySelector<HTMLSelectElement>('[name="priceAreaCode"]')
    const syncArea = () => {
      const price = selectedOffer.areaPrices ? selectedOffer.areaPrices[area?.value ?? ''] : selectedOffer.fixed_price_ore_per_kwh
      setFieldValue("fixedPriceOrePerKwh", price == null ? "" : String(price))
    }
    syncArea()
    if (selectedOffer.areaPrices) area?.addEventListener('change', syncArea)
    setFieldValue(
      "spotMarkupOrePerKwh",
      selectedOffer.spot_markup_ore_per_kwh !== null
        ? String(selectedOffer.spot_markup_ore_per_kwh)
        : "",
    );
    setFieldValue(
      "variableFeeOrePerKwh",
      selectedOffer.variable_fee_ore_per_kwh !== null
        ? String(selectedOffer.variable_fee_ore_per_kwh)
        : "",
    );
    setFieldValue(
      "monthlyFeeSek",
      selectedOffer.monthly_fee_sek !== null
        ? String(selectedOffer.monthly_fee_sek)
        : "",
    );
    setFieldValue(
      "invoiceFeeSek",
      selectedOffer.invoice_fee_sek !== null
        ? String(selectedOffer.invoice_fee_sek)
        : "",
    );
    setFieldValue(
      "startFeeSek",
      selectedOffer.start_fee_sek !== null
        ? String(selectedOffer.start_fee_sek)
        : "",
    );
    setFieldValue(
      "adminFeeSek",
      selectedOffer.admin_fee_sek !== null
        ? String(selectedOffer.admin_fee_sek)
        : "",
    );
    setFieldValue(
      "breakFeeSek",
      selectedOffer.break_fee_sek !== null
        ? String(selectedOffer.break_fee_sek)
        : "",
    );
    setFieldValue(
      "greenFeeValue",
      selectedOffer.green_fee_value !== null
        ? String(selectedOffer.green_fee_value)
        : "",
    );
    setFieldValue(
      "bindingMonths",
      selectedOffer.default_binding_months !== null
        ? String(selectedOffer.default_binding_months)
        : "",
    );
    setFieldValue(
      "noticeMonths",
      !selectedOffer.default_notice_days && selectedOffer.default_notice_months !== null
        ? String(selectedOffer.default_notice_months)
        : "",
    );
    setFieldValue(
      "optionalFeeLines",
      formatOptionalFeeLines(selectedOffer.optional_fee_lines),
    );
    return () => area?.removeEventListener('change', syncArea)
  }, [selectedOffer]);

  useEffect(() => {
    if (Object.keys(values).length === 0 || pendingRestore.current !== values) return;

    for (const [name, value] of Object.entries(values)) {
      if (typeof value !== "string") continue;
      setFieldValue(name, value);
    }
    if (selectedOfferId === (values.contractOfferId ?? "")) pendingRestore.current = null;
  }, [selectedOfferId, values]);

  // The selected offer's terms are summarised next to the offer select in the
  // form itself; this component only keeps the hidden company binding.
  return <IntakeCompanyField />;
}
