"use client";

import { OWN_PRICE_DRAFT_ADVICE } from "@/lib/customer-contracts/ownPriceAuthor";
import { MeteringPointIdInput } from '@/components/metering/MeteringPointIdInput'
import { noticePeriodText } from "@/lib/customer-contracts/noticePeriod";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { InvoiceFeeNotice } from "@/components/admin/contracts/InvoiceFeeNotice";
import { INVOICE_FEE_NOTICE } from "@/lib/customer-contracts/invoiceFeeRule";
import { DynamicPriceConsentField } from "@/components/admin/customers/DynamicPriceConsentField";
import {
  CONTRACT_SIGNING_METHOD_LABELS,
  SIGNED_AGREEMENT_ACCEPT,
  parseContractSigningMethod,
  todayInStockholm,
} from "@/lib/customer-contracts/signingMethod";
import CustomerActionsMenu from "./CustomerActionsMenu";
import Link from "next/link";
import CustomerIntakeEnhancer from "@/components/admin/customers/CustomerIntakeEnhancer";
import { createCustomerAction } from "@/app/admin/customers/actions";
import { createCustomerDataRequestPackageAction } from "@/app/admin/customers/[id]/actions";
import {
  initialIntakeActionState,
  type IntakeActionState,
} from "@/app/admin/customers/actionState";

type GridOwnerOption = {
  id: string;
  name: string;
};

type PriceAreaOption = {
  code: string;
  name: string;
};

type ContractOfferOption = {
  id: string;
  name: string;
  contract_type:
    | "fixed"
    | "variable_monthly"
    | "variable_hourly"
    | "variable_quarterly"
    | "portfolio"
    | "mixed";
  /** Avtalstypen som kundens samtycke till tim- eller kvartspris prövas mot. */
  consent_contract_type?: string | null;
  fixed_price_ore_per_kwh: number | null;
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

type SupplierOption = {
  id: string;
  name: string;
  org_number: string | null;
  ediel_id: string | null;
  email: string | null;
};

type NextStepAccess = {
  canReadCustomer: boolean;
  canReadContracts: boolean;
  canReadInfoRequests: boolean;
  canRequestData: boolean;
  /** Saving an already signed agreement is accepted only for roles that may create contracts. */
  canUploadSignedContract?: boolean;
  /** Får göra klart ett avtal med eget pris och skicka det för underskrift. */
  canAuthorContract?: boolean;
  /** Utan den registrerar handläggaren nya kunder med avtal från prislistan, utan egna priser. */
  canChangeCustomers?: boolean;
};
const noNextStepAccess: NextStepAccess = {
  canReadCustomer: false, canReadContracts: false, canReadInfoRequests: false, canRequestData: false,
};

type Props = {
  nextStepAccess?: NextStepAccess;
  gridOwners: GridOwnerOption[];
  electricitySuppliers: SupplierOption[];
  priceAreas: PriceAreaOption[];
  contractOffers: ContractOfferOption[];
  /** Den första anmälan är mottagen. undefined när den inloggade inte får läsa beslutet. */
  firstSwitchDone?: boolean;
};

function inputClassName(
  state: IntakeActionState,
  fieldName: string,
  span?: "full",
) {
  const hasError = Boolean(
    state.fieldErrors[fieldName as keyof typeof state.fieldErrors],
  );

  return `min-w-0 w-full rounded-2xl border bg-white px-4 py-3 text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700 ${
    hasError ? "border-red-500 bg-red-50 text-red-950 " : "border-slate-300 "
  }${span === "full" ? " md:col-span-2" : ""}`;
}

const SIGNING_METHOD_ORDER = ["send_for_signing", "uploaded_signed", "draft"] as const;

const SIGNING_METHOD_HINTS: Record<(typeof SIGNING_METHOD_ORDER)[number], string> = {
  send_for_signing: "Kunden får en länk via e-post och signerar digitalt.",
  uploaded_signed: "Ladda upp avtalet som kunden redan har signerat (PDF).",
  draft: "Avtalet sparas och kan skickas senare från kundkortet.",
};

function ContractSigningMethodFields({
  state,
  offerTypes,
  customerEmail,
  canUploadSigned,
  firstSwitchDone,
  ownPrice,
  canAuthorContract,
}: {
  state: IntakeActionState;
  offerTypes: Record<string, string>;
  customerEmail: string;
  canUploadSigned: boolean;
  firstSwitchDone?: boolean;
  /** Avtalet får ett handskrivet pris i stället för prislistans. */
  ownPrice: boolean;
  canAuthorContract: boolean;
}) {
  const [method, setMethod] = useState<string>(
    parseContractSigningMethod(state.values.contractSigningMethod) ?? "",
  );
  const [syncedValues, setSyncedValues] = useState(state.values);
  if (syncedValues !== state.values) {
    setSyncedValues(state.values);
    setMethod(parseContractSigningMethod(state.values.contractSigningMethod) ?? "");
  }
  const email = customerEmail.trim();
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2 text-sm md:col-span-2">
      <legend className="mb-2 font-semibold text-slate-900">Hur ska kunden signera avtalet?</legend>
      <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-3">
        {SIGNING_METHOD_ORDER.filter((value) => canUploadSigned || value !== "uploaded_signed").map((value) => (
          <label
            key={value}
            className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-2xl border p-3 ${
              method === value ? "border-emerald-600 bg-emerald-50" : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <input
              type="radio"
              name="contractSigningMethod"
              value={value}
              defaultChecked={state.values.contractSigningMethod === value}
              onChange={() => setMethod(value)}
              className="mt-1"
            />
            <span className="min-w-0">
              <span className="block font-medium text-slate-950">{CONTRACT_SIGNING_METHOD_LABELS[value]}</span>
              <span className="mt-1 block text-xs leading-5 text-slate-600">{SIGNING_METHOD_HINTS[value]}</span>
            </span>
          </label>
        ))}
      </div>
      <FieldError state={state} name="contractSigningMethod" />
      {ownPrice && !canAuthorContract ? (
        <p role="status" className="rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">{OWN_PRICE_DRAFT_ADVICE}</p>
      ) : null}
      {ownPrice && canAuthorContract && method === "send_for_signing" ? (
        <p role="status" className="rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          Avtal med eget pris sparas först som utkast. Öppna avtalet på kundkortet när kunden är sparad och skicka det därifrån.
        </p>
      ) : null}
      {method === "send_for_signing" && !ownPrice ? (
        email ? (
          <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            Avtalet sparas som Väntar signering och signeringslänken skickas till <span className="font-semibold">{email}</span> när kunden skapas.
          </p>
        ) : (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            Fyll i kundens e-post under 1. Kund – signeringslänken skickas dit när kunden skapas. Läggs avtalet på en befintlig kund används kundens sparade e-post.
          </p>
        )
      ) : null}
      {method === "send_for_signing" && !ownPrice && firstSwitchDone !== true ? (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          {firstSwitchDone === false ? "Bolagets första anmälan om leverantörsbyte är inte klar än." : "Är det här bolagets första kund?"}{" "}
          Avtalet och signeringslänken skickas direkt när du skapar kunden. Ägaren ska godkänna den första anmälan innan kunden signerar.
          Välj då &quot;{CONTRACT_SIGNING_METHOD_LABELS.draft}&quot; i stället.
        </p>
      ) : null}
      {method === "uploaded_signed" ? (
        <div className="grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-slate-200 p-3 md:grid-cols-2">
          <label className="grid min-w-0 grid-cols-1 gap-1">
            <span className="text-slate-700">Signerat avtal (PDF, max 10 MiB)</span>
            <input
              type="file"
              name="signedAgreementFile"
              accept={SIGNED_AGREEMENT_ACCEPT}
              required
              className="min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3"
            />
            <FieldError state={state} name="signedAgreementFile" />
          </label>
          <label className="grid min-w-0 grid-cols-1 gap-1">
            <span className="text-slate-700">Signeringsdatum</span>
            <input
              type="date"
              name="contractSignedDate"
              defaultValue={state.values.contractSignedDate ?? todayInStockholm()}
              max={todayInStockholm()}
              required
              className={inputClassName(state, "contractSignedDate")}
            />
            <FieldError state={state} name="contractSignedDate" />
          </label>
          <DynamicPriceConsentField
            name="dynamicPriceConsent"
            value="true"
            typeFieldNames={["contractTypeOverride"]}
            offerFieldName="contractOfferId"
            offerTypes={offerTypes}
            error={state.fieldErrors.dynamicPriceConsent ?? null}
          />
        </div>
      ) : null}
    </fieldset>
  );
}

function formatAmount(value: number | null, unit: string): string {
  return value !== null ? `${value.toLocaleString("sv-SE")} ${unit}` : "–";
}

const CONTRACT_TYPE_LABELS: Record<ContractOfferOption["contract_type"], string> = {
  fixed: "Fast pris",
  variable_monthly: "Rörligt, månad",
  variable_hourly: "Rörligt, timme",
  variable_quarterly: "Rörligt, kvart",
  portfolio: "Portfölj",
  mixed: "Mix",
};

function ContractOfferSummary({ offer }: { offer: ContractOfferOption }) {
  const rows: Array<[string, string]> = [
    ["Avtalstyp", CONTRACT_TYPE_LABELS[offer.contract_type] ?? "Avtal"],
    ...(offer.fixed_price_ore_per_kwh !== null ? [["Fast pris", formatAmount(offer.fixed_price_ore_per_kwh, "öre/kWh")] as [string, string]] : []),
    ...(offer.spot_markup_ore_per_kwh !== null ? [["Påslag", formatAmount(offer.spot_markup_ore_per_kwh, "öre/kWh")] as [string, string]] : []),
    ...(offer.variable_fee_ore_per_kwh !== null ? [["Rörlig avgift", formatAmount(offer.variable_fee_ore_per_kwh, "öre/kWh")] as [string, string]] : []),
    ["Månadsavgift", formatAmount(offer.monthly_fee_sek, "kr")],
    ["Fakturaavgift", formatAmount(offer.invoice_fee_sek, "kr/faktura")],
    ["Bindningstid", offer.default_binding_months !== null ? `${offer.default_binding_months} mån` : "Ingen"],
    ["Uppsägningstid", noticePeriodText({ notice_months: offer.default_notice_months, notice_days: offer.default_notice_days }) ?? "–"],
  ];
  const oneOff: Array<[string, number | null]> = [
    ["Startavgift", offer.start_fee_sek],
    ["Administrationsavgift", offer.admin_fee_sek],
    ["Brytavgift", offer.break_fee_sek],
  ];
  for (const [label, amount] of oneOff) {
    if (amount !== null && amount > 0) rows.push([label, formatAmount(amount, "kr")]);
  }
  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950 md:col-span-2" data-offer-summary>
      <p className="font-semibold">{offer.name}</p>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-w-0 justify-between gap-3 border-b border-emerald-100 py-1 last:border-b-0">
            <dt className="text-emerald-900">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {offer.invoice_fee_sek !== null && offer.invoice_fee_sek > 0 ? <p className="mt-2 text-xs text-amber-900">{INVOICE_FEE_NOTICE}</p> : null}
      <p className="mt-2 text-xs text-emerald-800">
        Mallens villkor används. Behöver kunden ett annat pris eller andra villkor, öppna Ändra pris och villkor nedan.
      </p>
    </div>
  );
}

function FieldError({
  state,
  name,
}: {
  state: IntakeActionState;
  name: string;
}) {
  const error = state.fieldErrors[name as keyof typeof state.fieldErrors];
  if (!error) return null;

  return <span id={`intake-error-${name}`} role="alert" className="text-xs font-medium text-red-600">{error}</span>;
}

function postCreateActionLabel(
  value: IntakeActionState["postCreateAction"],
): string {
  switch (value) {
    case "request_data":
      return "Begär uppgifter direkt";
    case "create_new":
      return "Skapa ny kund efteråt";
    default:
      return "Öppna kundkort";
  }
}

function requestTargetLabel(
  value: IntakeActionState["postCreateRequestTarget"],
): string {
  switch (value) {
    case "grid_owner":
      return "Nätägare";
    case "current_supplier":
      return "Nuvarande leverantör";
    default:
      return "Nätägare och nuvarande leverantör";
  }
}

const SIGNING_STATUS_STYLES: Record<NonNullable<IntakeActionState["signingLinkStatus"]>, { label: string; className: string }> = {
  sent: { label: "Avtalet är skickat för signering", className: "border-emerald-200 bg-emerald-50 text-emerald-950" },
  queued: { label: "Avtalet skickas för signering", className: "border-emerald-200 bg-emerald-50 text-emerald-950" },
  needs_review: { label: "Signeringslänken behöver kontrolleras", className: "border-amber-200 bg-amber-50 text-amber-950" },
  skipped: { label: "Avtalet är inte skickat för signering", className: "border-amber-200 bg-amber-50 text-amber-950" },
  failed: { label: "Signeringslänken kunde inte skickas", className: "border-red-200 bg-red-50 text-red-950" },
};

function CreatedContractStatus({ state, access }: { state: IntakeActionState; access: NextStepAccess }) {
  if (!state.createdCustomerId || !state.createdContractId) return null;
  const method = state.createdContractSigningMethod ?? null;
  const linkActive = state.signingLinkStatus === "sent" || state.signingLinkStatus === "queued" ||
    state.signingLinkSkipReason === "active_request_exists";
  const status = method === "uploaded_signed"
    ? { label: "Signerat avtal uppladdat", className: "border-emerald-200 bg-emerald-50 text-emerald-950" }
    : method === "draft"
      ? { label: "Avtalet sparat som utkast", className: "border-slate-200 bg-slate-50 text-slate-900" }
      : state.signingLinkSkipReason === "active_request_exists"
        ? { label: "En signeringslänk är redan aktiv", className: "border-emerald-200 bg-emerald-50 text-emerald-950" }
        : state.signingLinkStatus ? SIGNING_STATUS_STYLES[state.signingLinkStatus] : null;
  const linkLabel = method === "uploaded_signed"
    ? "Öppna avtalet"
    : linkActive
      ? "Följ signeringen"
      : "Öppna avtalet och skicka för signering";
  const contractHref = `/admin/customers/${encodeURIComponent(state.createdCustomerId)}/contracts/${encodeURIComponent(state.createdContractId)}/signature`;
  return (
    <div className={`mt-4 rounded-2xl border p-4 ${status?.className ?? "border-slate-200 bg-slate-50 text-slate-900"}`} data-created-contract>
      <p className="font-semibold">{status?.label ?? "Avtal skapat"}</p>
      {state.signingLinkMessage && (!state.gridOwnerMissing || linkActive) ? <p className="mt-1">{state.signingLinkMessage}</p> : null}
      {access.canReadContracts && !state.gridOwnerMissing ? (
        <Link href={contractHref} className="mt-2 inline-flex font-semibold underline">
          {linkLabel}
        </Link>
      ) : null}
    </div>
  );
}

function CreatedCustomerNextSteps({ state, access }: { state: IntakeActionState; access: NextStepAccess }) {
  if (!state.createdCustomerId) return null;

  const customerHref = `/admin/customers/${encodeURIComponent(state.createdCustomerId)}`;
  const requestSelection = new URLSearchParams({ customer_id: state.createdCustomerId });
  if (state.createdSiteId) requestSelection.set("site_id", state.createdSiteId);
  if (state.createdMeteringPointId) requestSelection.set("metering_point_id", state.createdMeteringPointId);
  const dataRequestsHref = `/admin/customer-info-requests?${requestSelection}#create-info-request`;
  const defaultRequestTarget = state.postCreateRequestTarget ?? "both";
  const showRequestFirst = state.postCreateAction === "request_data";

  return (
    <div className="mt-4 rounded-2xl border border-emerald-200 bg-white p-4 text-sm text-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-950">Nästa steg</p>
          <p className="mt-1 text-slate-700">
            Valt flöde: {postCreateActionLabel(state.postCreateAction)}.
          </p>
        </div>
        <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
          Kund skapad
        </span>
      </div>

      <CreatedContractStatus state={state} access={access} />

      <div className="mt-4 flex flex-wrap gap-2">
        {access.canReadCustomer ? <Link
          href={customerHref}
          className="inline-flex rounded-xl border border-emerald-300 px-3 py-2 font-semibold text-emerald-900 hover:bg-emerald-50"
        >
          Öppna kundkort
        </Link> : null}
        <Link
          href="/admin/customers/intake?new=1"
          className="inline-flex rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50"
        >
          Skapa ny kund
        </Link>
        {access.canReadInfoRequests ? <Link
          href={dataRequestsHref}
          className="inline-flex rounded-xl border border-slate-300 px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50"
        >
          Gå till uppgiftsbegäran
        </Link> : null}
      </div>

      {access.canRequestData ? <div
        className={`mt-4 rounded-2xl border p-4 ${showRequestFirst ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}
      >
        <p className="font-semibold text-slate-950">Begär uppgifter direkt</p>
        <p className="mt-1 text-xs leading-5 text-slate-700">
          Välj mottagare och skicka begäran direkt. Saknas signerad fullmakt
          skickas inget – ladda upp fullmakten så kan du begära uppgifterna
          från kundkortet.
        </p>

        <form
          action={createCustomerDataRequestPackageAction}
          className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <input
            type="hidden"
            name="customer_id"
            value={state.createdCustomerId}
          />
          <input
            type="hidden"
            name="redirect_after_submit"
            value="customer_data_requests"
          />
          <input
            type="hidden"
            name="site_id"
            value={state.createdSiteId ?? ""}
          />
          <input
            type="hidden"
            name="metering_point_id"
            value={state.createdMeteringPointId ?? ""}
          />
          <input
            type="hidden"
            name="grid_owner_id"
            value={state.createdGridOwnerId ?? ""}
          />
          <input
            type="hidden"
            name="power_of_attorney_id"
            value={state.createdPowerOfAttorneyId ?? ""}
          />
          <input
            type="hidden"
            name="current_supplier_name"
            value={state.createdCurrentSupplierName ?? ""}
          />
          <input
            type="hidden"
            name="external_reference"
            value="Direkt efter kundskapande"
          />
          <input
            type="hidden"
            name="notes"
            value="Uppgiftsbegäran skapad direkt efter kundintag."
          />

          <label className="grid gap-1">
            <span className="text-xs font-semibold text-slate-700">
              Begär från
            </span>
            <select
              name="request_target"
              defaultValue={defaultRequestTarget}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950"
            >
              <option value="grid_owner">Nätägare</option>
              <option value="current_supplier">Nuvarande leverantör</option>
              <option value="both">Båda</option>
            </select>
            <span className="text-xs text-slate-600">
              Standard: {requestTargetLabel(defaultRequestTarget)}.
            </span>
          </label>

          <button
            type="submit"
            className="self-end rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Skapa begäran
          </button>
        </form>
      </div> : <p className="mt-4 text-sm text-slate-700">En behörig handläggare behöver begära uppgifterna. Kunden är sparad.</p>}
    </div>
  );
}

function LabeledInput({
  state,
  name,
  label,
  placeholder,
  type = "text",
  inputMode,
  span,
}: {
  state: IntakeActionState;
  name: keyof IntakeActionState["values"] & string;
  label: string;
  placeholder?: string;
  type?: "text" | "email" | "number";
  inputMode?: "decimal" | "numeric";
  span?: "full";
}) {
  return (
    <label className={`grid min-w-0 grid-cols-1 gap-1 text-sm${span === "full" ? " md:col-span-2" : ""}`}>
      <span className="text-slate-700">{label}</span>
      <input
        type={type}
        name={name}
        inputMode={inputMode}
        {...(type === "number" ? { min: "0", step: "0.01" } : {})}
        defaultValue={state.values[name] ?? ""}
        placeholder={placeholder}
        className={inputClassName(state, name)}
      />
      <FieldError state={state} name={name} />
    </label>
  );
}

function openFieldSections(field: HTMLElement) {
  let details = field.closest("details");
  while (details) {
    details.open = true;
    details = details.parentElement?.closest("details") ?? null;
  }
}

function Section({
  title,
  description,
  defaultOpen = false,
  children,
}: {
  title: string;
  description?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={defaultOpen} className="group min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
        {title}
      </summary>
      {description ? (
        <p className="mt-2 text-sm leading-6 text-slate-700">{description}</p>
      ) : null}
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">{children}</div>
    </details>
  );
}

export default function CustomerIntakeForm({
  gridOwners,
  electricitySuppliers,
  priceAreas,
  contractOffers,
  nextStepAccess = noNextStepAccess,
  firstSwitchDone,
}: Props) {
  const [state, formAction, isPending] = useActionState(
    createCustomerAction,
    initialIntakeActionState,
  );

  const formRef = useRef<HTMLFormElement>(null);
  const [flow, setFlow] = useState(state.values.intakeFlowType ?? "switch");
  const [startMode, setStartMode] = useState(state.values.requestedStartMode ?? "earliest_possible");
  const [selectedOfferId, setSelectedOfferId] = useState(state.values.contractOfferId ?? "");
  const [contractTypeOverride, setContractTypeOverride] = useState(state.values.contractTypeOverride ?? "");
  const [overrideReason, setOverrideReason] = useState(state.values.overrideReason ?? "");
  const [customerEmail, setCustomerEmail] = useState(state.values.email ?? "");
  // React resets the form after each submit; follow the values the action returned.
  const [syncedValues, setSyncedValues] = useState(state.values);
  if (syncedValues !== state.values) {
    setSyncedValues(state.values);
    setFlow(state.values.intakeFlowType ?? "switch");
    setStartMode(state.values.requestedStartMode ?? "earliest_possible");
    setSelectedOfferId(state.values.contractOfferId ?? "");
    setContractTypeOverride(state.values.contractTypeOverride ?? "");
    setOverrideReason(state.values.overrideReason ?? "");
    setCustomerEmail(state.values.email ?? "");
  }
  const selectedOffer = contractOffers.find((offer) => offer.id === selectedOfferId) ?? null;
  const hasContract = Boolean(selectedOfferId || contractTypeOverride);
  // Utan avtalsmall, eller med en angiven orsak till avvikelse, sparas avtalet med eget pris.
  const ownPrice = hasContract && (!selectedOfferId || Boolean(overrideReason.trim()));
  const canAuthorContract = nextStepAccess.canAuthorContract === true;
  const fieldErrors = state.fieldErrors;
  const missingOwner = state.gridOwnerMissing === true;
  const needsCommittedReview = state.status === "committed_review";
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]")) {
      const error = fieldErrors[field.name as keyof typeof fieldErrors];
      if (error) {
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", `intake-error-${field.name}`);
        openFieldSections(field);
      } else {
        field.removeAttribute("aria-invalid");
        field.removeAttribute("aria-describedby");
      }
    }
    form.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)')?.focus();
  }, [fieldErrors]);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-lg font-semibold text-slate-950">Registrera kund</h2>
      <p className="mt-1 text-sm leading-6 text-slate-700">
        Du kan spara kunden även om alla uppgifter inte finns ännu. Det som
        saknas visas på kundkortet så att du enkelt kan komplettera senare.
      </p>

      {state.status === "success" && state.message ? (
        <div role="status" className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${missingOwner
          ? "border-amber-300 bg-amber-50 text-amber-950" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
          <p className="font-semibold">{missingOwner ? "Kunden är sparad. En verifierad nätägare saknas." : "Klart."}</p>
          {missingOwner ? (
            <div className="mt-2 space-y-1">
              <p>Anmälan till nätägaren får vänta. Skapa inte kunden igen.</p>
              <p>Be Gridex kontrollera nätägarens sändväg så att bolaget kan skicka anmälan.</p>
              <p>{nextStepAccess.canReadCustomer
                ? "Öppna sedan kundkortet och kontrollera nätägaren på rätt anläggning och mätpunkt."
                : "Be en kollega med åtkomst till kundkortet kontrollera nätägaren på rätt anläggning och mätpunkt."}</p>
              {state.createdContractSigningMethod === "draft" ? (
                <p>Om det här är bolagets första leverantörsbyte behöver ägaren godkänna anmälan under Byten och flyttar innan du skickar avtalet för signering.</p>
              ) : null}
            </div>
          ) : null}
          <p className="mt-1">{state.message}</p>
          {state.duplicateReviewRequired && state.duplicateWarnings?.length ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs text-amber-900">
              <div className="font-semibold">
                Uppgifter som behöver granskas
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {state.duplicateWarnings.slice(0, 3).map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <CreatedCustomerNextSteps state={state} access={nextStepAccess} />
        </div>
      ) : null}

      {needsCommittedReview ? (
        <div role="alert" className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Kunden är registrerad – efterföljande steg behöver granskas.</p>
          <p className="mt-1">{state.message}</p>
          {state.correlationId ? <p className="mt-2">Referens: {state.correlationId}</p> : null}
          {state.createdCustomerId && nextStepAccess.canReadCustomer ? <Link className="mt-3 inline-flex underline" href={`/admin/customers/${encodeURIComponent(state.createdCustomerId)}${nextStepAccess.canReadContracts ? '?tab=contracts#contracts' : ''}`}>Öppna befintligt kundkort och kontrollera uppgifterna</Link> : null}
        </div>
      ) : null}

      <form
        ref={formRef}
        action={formAction}
        onSubmitCapture={(event) => {if (needsCommittedReview) event.preventDefault()}}
        onInvalidCapture={(event) => openFieldSections(event.target as HTMLElement)}
        className="mt-4 space-y-3"
        data-customer-intake-form
      >
        {state.status === "error" && state.message ? (
          <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p className="font-semibold">
              Registreringen kunde inte bekräftas.
            </p>
            <p className="mt-1">{state.message}</p>
          </div>
        ) : null}

        <Section
          title="1. Kund"
          defaultOpen
          description="Fyll i det du har. Saknade uppgifter kan kompletteras senare på kundkortet."
        >
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Kundtyp</span>
            <select
              name="customerType"
              defaultValue={state.values.customerType ?? "private"}
              className={inputClassName(state, "customerType")}
            >
              <option value="private">Privatkund</option>
              <option value="business">Företagskund</option>
              <option value="association">Förening</option>
            </select>
            <FieldError state={state} name="customerType" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Flöde</span>
            <select
              name="intakeFlowType"
              value={flow}
              onChange={(event) => setFlow(event.target.value)}
              className={inputClassName(state, "intakeFlowType")}
            >
              <option value="switch">Byte av leverantör</option>
              <option value="move_in">Inflytt / flytt</option>
              <option value="move_out_takeover">Övertag vid utflytt</option>
            </select>
            <FieldError state={state} name="intakeFlowType" />
          </label>

          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm"
            data-customer-section="private business association"
          >
            <span
              className="text-slate-700"
              data-label-for-customer
              data-label-private="Förnamn"
              data-label-business="Kontaktperson förnamn"
              data-label-association="Kontaktperson förnamn"
            >
              Förnamn
            </span>
            <input
              name="firstName"
              defaultValue={state.values.firstName ?? ""}
              placeholder="Förnamn"
              className={inputClassName(state, "firstName")}
            />
            <FieldError state={state} name="firstName" />
          </label>

          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm"
            data-customer-section="private business association"
          >
            <span
              className="text-slate-700"
              data-label-for-customer
              data-label-private="Efternamn"
              data-label-business="Kontaktperson efternamn"
              data-label-association="Kontaktperson efternamn"
            >
              Efternamn
            </span>
            <input
              name="lastName"
              defaultValue={state.values.lastName ?? ""}
              placeholder="Efternamn"
              className={inputClassName(state, "lastName")}
            />
            <FieldError state={state} name="lastName" />
          </label>

          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2"
            data-customer-section="business association"
          >
            <span
              className="text-slate-700"
              data-label-for-customer
              data-label-business="Företagsnamn"
              data-label-association="Föreningsnamn"
            >
              Företags- / föreningsnamn
            </span>
            <input
              name="companyName"
              defaultValue={state.values.companyName ?? ""}
              placeholder="Företags- eller föreningsnamn"
              className={inputClassName(state, "companyName", "full")}
            />
            <FieldError state={state} name="companyName" />
          </label>

          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm"
            data-customer-section="business association"
          >
            <span className="text-slate-700">Kontaktperson titel</span>
            <input
              name="contactTitle"
              defaultValue={state.values.contactTitle ?? ""}
              placeholder="Ex. VD, administratör, ordförande"
              className={inputClassName(state, "contactTitle")}
            />
            <FieldError state={state} name="contactTitle" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm" data-customer-section="private">
            <span className="text-slate-700">Lägenhetsnummer</span>
            <input
              name="apartmentNumber"
              defaultValue={state.values.apartmentNumber ?? ""}
              placeholder="Lägenhetsnummer"
              className={inputClassName(state, "apartmentNumber")}
            />
            <FieldError state={state} name="apartmentNumber" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm" data-customer-section="private">
            <span className="text-slate-700">Personnummer</span>
            <input
              name="personalNumber"
              defaultValue={state.values.personalNumber ?? ""}
              placeholder="Personnummer"
              className={inputClassName(state, "personalNumber")}
            />
            <FieldError state={state} name="personalNumber" />
          </label>

          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm"
            data-customer-section="business association"
          >
            <span className="text-slate-700">Organisationsnummer</span>
            <input
              name="orgNumber"
              defaultValue={state.values.orgNumber ?? ""}
              placeholder="Organisationsnummer"
              className={inputClassName(state, "orgNumber")}
            />
            <FieldError state={state} name="orgNumber" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">E-post</span>
            <input
              type="email"
              name="email"
              defaultValue={state.values.email ?? ""}
              onChange={(event) => setCustomerEmail(event.currentTarget.value)}
              placeholder="kund@exempel.se"
              className={inputClassName(state, "email")}
            />
            <FieldError state={state} name="email" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Telefon</span>
            <input
              name="phone"
              defaultValue={state.values.phone ?? ""}
              placeholder="0701234567"
              className={inputClassName(state, "phone")}
            />
            <FieldError state={state} name="phone" />
          </label>
        </Section>

        <Section
          title="2. Anläggning"
          description="Fyll i anläggningsuppgifter om du har dem. Det som saknas kan kompletteras senare."
        >
          <label
            className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2"
            data-flow-section="switch move_in move_out_takeover"
          >
            <span
              className="text-slate-700"
              data-label-for-flow
              data-label-switch="Anläggningsadress"
              data-label-move_in="Ny adress kunden flyttar till"
              data-label-move_out_takeover="Adress som tas över"
            >
              Anläggningsadress
            </span>
            <input
              name="street"
              defaultValue={state.values.street ?? ""}
              placeholder="Gatuadress"
              className={inputClassName(state, "street", "full")}
            />
            <FieldError state={state} name="street" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Postnummer</span>
            <input
              name="postalCode"
              defaultValue={state.values.postalCode ?? ""}
              placeholder="123 45"
              className={inputClassName(state, "postalCode")}
            />
            <FieldError state={state} name="postalCode" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Ort</span>
            <input
              name="city"
              defaultValue={state.values.city ?? ""}
              placeholder="Ort"
              className={inputClassName(state, "city")}
            />
            <FieldError state={state} name="city" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Land</span>
            <select
              name="country"
              defaultValue={state.values.country ?? "SE"}
              className={inputClassName(state, "country")}
            >
              <option value="SE">Sverige</option>
            </select>
            <FieldError state={state} name="country" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">c/o</span>
            <input
              name="careOf"
              defaultValue={state.values.careOf ?? ""}
              placeholder="c/o"
              className={inputClassName(state, "careOf")}
            />
            <FieldError state={state} name="careOf" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Anläggningsnamn</span>
            <input
              name="siteName"
              defaultValue={state.values.siteName ?? ""}
              placeholder="Ex. Hem, kontor, butik"
              className={inputClassName(state, "siteName")}
            />
            <FieldError state={state} name="siteName" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Anläggningstyp</span>
            <select
              name="siteType"
              defaultValue={state.values.siteType ?? "consumption"}
              className={inputClassName(state, "siteType")}
            >
              <option value="consumption">Förbrukning</option>
              <option value="production">Produktion</option>
              <option value="mixed">Förbrukning och produktion</option>
            </select>
            <FieldError state={state} name="siteType" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Nätägare</span>
            <select
              name="gridOwnerId"
              disabled={gridOwners.length === 0}
              defaultValue={state.values.gridOwnerId ?? ""}
              className={inputClassName(state, "gridOwnerId")}
            >
              <option value="">
                {gridOwners.length ? "Välj nätägare (eller lämna tomt om du inte vet)" : "Ingen verifierad nätägare tillgänglig"}
              </option>
              {gridOwners.map((owner) => (
                <option key={owner.id} value={owner.id}>
                  {owner.name}
                </option>
              ))}
            </select>
            {!gridOwners.length && <span className="text-sm text-amber-900">
              Ingen verifierad nätägare kan väljas för bolaget. Be Gridex kontrollera att nätägaren kan ta emot meddelanden.
            </span>}
            <FieldError state={state} name="gridOwnerId" />
          </label>

          <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 md:col-span-2 text-sm text-sky-950">
            <p className="font-semibold">
              Hittar du inte nätägaren?
            </p>
            <p className="mt-1 text-xs leading-5 text-sky-900">
              Lämna fältet tomt och spara kunden. Kontakta supporten så lägger vi
              till nätägaren. Leverantörsbytet kan starta när nätägaren finns i
              listan.
            </p>
          </div>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Anläggnings-ID</span>
            <MeteringPointIdInput
              name="facilityId"
              defaultValue={state.values.facilityId ?? ""}
              placeholder="735999..."
              className={inputClassName(state, "facilityId")}
            />
            <FieldError state={state} name="facilityId" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Mätpunkts-ID</span>
            <MeteringPointIdInput
              name="meterPointId"
              defaultValue={state.values.meterPointId ?? ""}
              placeholder="Mätpunkts-ID"
              className={inputClassName(state, "meterPointId")}
            />
            <FieldError state={state} name="meterPointId" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Elområde</span>
            <select
              name="priceAreaCode"
              disabled={priceAreas.length === 0}
              defaultValue={state.values.priceAreaCode ?? ""}
              className={inputClassName(state, "priceAreaCode")}
            >
              <option value="">{priceAreas.length ? "Välj elområde" : "Inget elområde tillgängligt"}</option>
              {priceAreas.map((area) => (
                <option key={area.code} value={area.code}>
                  {area.code} — {area.name}
                </option>
              ))}
            </select>
            {!priceAreas.length && <span className="text-sm text-amber-900">
              Elområden saknas. Be en plattformsadministratör kontrollera registret för elområden.
            </span>}
            <FieldError state={state} name="priceAreaCode" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Nätområde</span>
            <input
              name="gridAreaCode"
              defaultValue={state.values.gridAreaCode ?? ""}
              placeholder="Nätområdeskod"
              className={inputClassName(state, "gridAreaCode")}
            />
            <FieldError state={state} name="gridAreaCode" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Beräknad årsförbrukning</span>
            <input
              name="annualConsumptionKwh"
              defaultValue={state.values.annualConsumptionKwh ?? ""}
              placeholder="kWh/år"
              className={inputClassName(state, "annualConsumptionKwh")}
            />
            <FieldError state={state} name="annualConsumptionKwh" />
          </label>

          {flow !== "switch" || !hasContract ? (
            <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
              <span className="text-slate-700">Önskat startdatum</span>
              <input
                type="date"
                name="moveInDate"
                defaultValue={state.values.moveInDate ?? ""}
                className={inputClassName(state, "moveInDate")}
              />
              <FieldError state={state} name="moveInDate" />
            </label>
          ) : null}

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Nuvarande leverantör</span>
            <select
              name="currentSupplierId"
              defaultValue={state.values.currentSupplierId ?? ""}
              className={inputClassName(state, "currentSupplierId")}
            >
              <option value="">Välj verifierad leverantör</option>
              <option value="__unknown__">Okänd nuvarande leverantör</option>
              {electricitySuppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                  {supplier.org_number ? ` · ${supplier.org_number}` : ""}
                </option>
              ))}
            </select>
            <span className="text-xs text-slate-600">
              Okänd leverantör stoppar inte registreringen, men kontrollen inför bytet påminner om uppgiften.
            </span>
            <FieldError state={state} name="currentSupplierId" />
          </label>


          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">
              Nuvarande leverantör enligt kund/faktura
            </span>
            <input
              name="currentSupplierName"
              defaultValue={state.values.currentSupplierName ?? ""}
              placeholder="Om leverantören inte finns i listan"
              className={inputClassName(state, "currentSupplierName")}
            />
            <FieldError state={state} name="currentSupplierName" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Nuvarande leverantör org.nr</span>
            <input
              name="currentSupplierOrgNumber"
              defaultValue={state.values.currentSupplierOrgNumber ?? ""}
              placeholder="Organisationsnummer"
              className={inputClassName(state, "currentSupplierOrgNumber")}
            />
            <FieldError state={state} name="currentSupplierOrgNumber" />
          </label>

          <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 md:col-span-2 text-sm text-sky-950">
            <p className="font-semibold">
              Leverantörer skapas inte från kundintaget
            </p>
            <p className="mt-1 text-xs leading-5 text-sky-900">
              Välj elleverantören i listan om den finns. Finns den inte kan du
              skriva namnet i fritextfältet ovan – kontakta supporten om
              leverantören behöver läggas till.
            </p>
          </div>

          <div
            className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 md:col-span-2 md:grid-cols-2"
            data-flow-section="move_in move_out_takeover"
          >
            <p className="text-sm font-semibold text-slate-900 md:col-span-2">
              Flyttar från
            </p>
            <LabeledInput state={state} name="movedFromStreet" label="Tidigare adress" span="full" />
            <LabeledInput state={state} name="movedFromPostalCode" label="Postnummer, tidigare adress" placeholder="123 45" />
            <LabeledInput state={state} name="movedFromCity" label="Ort, tidigare adress" />
            <LabeledInput state={state} name="movedFromSupplierName" label="Elhandlare på tidigare adress" span="full" />
          </div>
        </Section>

        <Section
          title="3. Avtal"
          defaultOpen
          description="Välj avtal och hur kunden ska signera. Utan avtal sparas bara kunden – avtal kan läggas till senare på kundkortet."
        >
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">Avtalsmall</span>
            <select
              name="contractOfferId"
              defaultValue={state.values.contractOfferId ?? ""}
              onChange={(event) => setSelectedOfferId(event.currentTarget.value)}
              className={inputClassName(state, "contractOfferId", "full")}
            >
              <option value="">Inget avtal just nu</option>
              {contractOffers.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.name}
                </option>
              ))}
            </select>
            <FieldError state={state} name="contractOfferId" />
            {contractOffers.length === 0 ? (
              <span className="text-xs text-slate-600">Det finns inga aktiva avtalsmallar för bolaget ännu.</span>
            ) : null}
          </label>

          {selectedOffer ? <ContractOfferSummary offer={selectedOffer} /> : null}

          {hasContract ? (
            <>
              {flow === "switch" ? (
                <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                  <span className="text-slate-700">Önskad start för leverantörsbytet</span>
                  <select
                    name="requestedStartMode"
                    value={startMode}
                    onChange={(event) => setStartMode(event.target.value)}
                    className={inputClassName(state, "requestedStartMode")}
                  >
                    <option value="earliest_possible">Snarast möjligt</option>
                    <option value="specific_date">Valt datum</option>
                  </select>
                  <span className="text-xs text-slate-600">
                    {startMode === "earliest_possible"
                      ? "Det tidigaste möjliga datumet beräknas när du sparar."
                      : "Ange önskat datum i Avtalsstart."} Nätägaren bekräftar startdatumet för bytet.
                  </span>
                  <FieldError state={state} name="requestedStartMode" />
                </label>
              ) : null}
              {flow !== "switch" || startMode === "specific_date" ? (
                <label key={flow} className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                  <span className="text-slate-700">Avtalsstart</span>
                  <input
                    type="date"
                    name="contractStartDate"
                    required={flow === "switch"}
                    defaultValue={flow === state.values.intakeFlowType ? state.values.contractStartDate ?? "" : ""}
                    className={inputClassName(state, "contractStartDate")}
                  />
                  <FieldError state={state} name="contractStartDate" />
                </label>
              ) : null}

              <ContractSigningMethodFields
                state={state}
                customerEmail={customerEmail}
                canUploadSigned={nextStepAccess.canUploadSignedContract === true}
                firstSwitchDone={firstSwitchDone}
                ownPrice={ownPrice}
                canAuthorContract={canAuthorContract}
                offerTypes={Object.fromEntries(contractOffers.map((offer) => [offer.id, offer.consent_contract_type ?? offer.contract_type]))}
              />
            </>
          ) : null}

          <details className="min-w-0 rounded-2xl border border-slate-200 p-3 md:col-span-2">
            <summary className="cursor-pointer text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
              Startdatum från nätägare eller leverantör
            </summary>
            <p className="mt-2 text-xs leading-5 text-slate-600">Fylls normalt i automatiskt när svar kommer. Ange bara om du redan har ett besked.</p>
            <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Förväntat startdatum</span>
                <input
                  type="date"
                  name="expectedStartDate"
                  defaultValue={state.values.expectedStartDate ?? ""}
                  className={inputClassName(state, "expectedStartDate")}
                />
                <FieldError state={state} name="expectedStartDate" />
              </label>

              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Bekräftat startdatum</span>
                <input
                  type="date"
                  name="confirmedStartDate"
                  defaultValue={state.values.confirmedStartDate ?? ""}
                  className={inputClassName(state, "confirmedStartDate")}
                />
                <FieldError state={state} name="confirmedStartDate" />
              </label>

              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Faktiskt startdatum</span>
                <input
                  type="date"
                  name="actualStartDate"
                  defaultValue={state.values.actualStartDate ?? ""}
                  className={inputClassName(state, "actualStartDate")}
                />
                <FieldError state={state} name="actualStartDate" />
              </label>

              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Källa för startdatum</span>
                <select
                  name="startDateSource"
                  defaultValue={state.values.startDateSource ?? "customer_expected"}
                  className={inputClassName(state, "startDateSource")}
                >
                  <option value="customer_expected">
                    Kundens önskemål/preliminärt
                  </option>
                  <option value="current_supplier_response">
                    Svar från gammal leverantör
                  </option>
                  <option value="grid_owner_response">Svar från nätägare</option>
                  <option value="ediel_prodat">Bekräftat av nätägaren</option>
                  <option value="manual_override">Manuell justering</option>
                </select>
                <FieldError state={state} name="startDateSource" />
              </label>
            </div>
          </details>

          {nextStepAccess.canChangeCustomers ? <details className="min-w-0 rounded-2xl border border-slate-200 p-3 md:col-span-2" data-contract-overrides
            onInput={(event) => {
              if (event.target instanceof HTMLInputElement && event.target.name === "overrideReason") setOverrideReason(event.target.value);
            }}>
            <summary className="cursor-pointer text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
              Ändra pris och villkor för den här kunden
            </summary>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Fälten fylls i från vald avtalsmall. Ändra bara det som ska avvika för just den här kunden och ange orsaken.
            </p>
            {canAuthorContract ? null : (
              <p className="mt-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">{OWN_PRICE_DRAFT_ADVICE}</p>
            )}
            <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Avtalstyp</span>
                <select
                  name="contractTypeOverride"
                  defaultValue={state.values.contractTypeOverride ?? ""}
                  onChange={(event) => setContractTypeOverride(event.currentTarget.value)}
                  className={inputClassName(state, "contractTypeOverride")}
                >
                  <option value="">Samma som avtalsmallen</option>
                  <option value="fixed">Fast</option>
                  <option value="variable_monthly">Rörlig månad</option>
                  <option value="variable_hourly">Rörlig tim</option>
                  <option value="variable_quarterly">Rörlig kvart</option>
                  <option value="portfolio">Portfölj</option>
                </select>
                <FieldError state={state} name="contractTypeOverride" />
              </label>

              <LabeledInput state={state} name="overrideReason" label="Orsak till avvikelse" placeholder="Ex. Kampanjpris enligt offert" />
              <LabeledInput state={state} name="fixedPriceOrePerKwh" label="Fast pris (öre/kWh)" inputMode="decimal" />
              <LabeledInput state={state} name="spotMarkupOrePerKwh" label="Påslag på spotpris (öre/kWh)" inputMode="decimal" />
              <LabeledInput state={state} name="variableFeeOrePerKwh" label="Rörlig avgift (öre/kWh)" inputMode="decimal" />
              <LabeledInput state={state} name="monthlyFeeSek" label="Månadsavgift (kr)" inputMode="decimal" />
              <LabeledInput state={state} name="invoiceFeeSek" label="Fakturaavgift (kr/faktura)" type="number"
                placeholder={selectedOfferId ? "Enligt avtalsmallen" : "Signerat avtal utan avgift? Skriv 0"} />
              <InvoiceFeeNotice field="invoiceFeeSek" />
              <LabeledInput state={state} name="startFeeSek" label="Startavgift (kr)" type="number" placeholder="0" />
              <LabeledInput state={state} name="adminFeeSek" label="Administrationsavgift (kr)" type="number" placeholder="0" />
              <LabeledInput state={state} name="breakFeeSek" label="Brytavgift (kr)" type="number" placeholder="0" />

              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
                <span className="text-slate-700">Grön el-avgift</span>
                <select
                  name="greenFeeMode"
                  defaultValue={state.values.greenFeeMode ?? ""}
                  className={inputClassName(state, "greenFeeMode")}
                >
                  <option value="">Samma som avtalsmallen</option>
                  <option value="none">Ingen</option>
                  <option value="sek_month">kr/mån</option>
                  <option value="ore_per_kwh">öre/kWh</option>
                </select>
                <FieldError state={state} name="greenFeeMode" />
              </label>
              <LabeledInput state={state} name="greenFeeValue" label="Grön el-avgift (belopp)" inputMode="decimal" />
              <LabeledInput state={state} name="bindingMonths" label="Bindningstid (månader)" inputMode="numeric" />
              <LabeledInput state={state} name="noticeMonths" label="Uppsägningstid (månader)" inputMode="numeric" />

              <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
                <span className="text-slate-700">Extra avgifter</span>
                <textarea
                  name="optionalFeeLines"
                  defaultValue={state.values.optionalFeeLines ?? ""}
                  rows={3}
                  placeholder={"Etablering | 395 | sek"}
                  className={inputClassName(state, "optionalFeeLines", "full")}
                />
                <span className="text-xs text-slate-600">En avgift per rad: namn | belopp | enhet.</span>
                <FieldError state={state} name="optionalFeeLines" />
              </label>
            </div>
          </details> : null}
        </Section>

        <Section
          title="4. Faktura"
          description="Fakturaadress kan kopieras från anläggning eller anges separat."
        >
          <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm md:col-span-2">
            <input
              type="checkbox"
              name="billingAddressSameAsSite"
              defaultChecked={
                state.values.billingAddressSameAsSite === "on" ||
                state.values.billingAddressSameAsSite === "true"
              }
              className="mt-1"
              data-copy-billing-address
            />
            <span>
              <span className="block font-semibold text-slate-900">
                Fakturaadress samma som eladress
              </span>
              <span className="mt-1 block text-slate-700">
                Kopierar adress, postnummer, ort och land från anläggningen.
              </span>
            </span>
          </label>

          <LabeledInput state={state} name="invoiceRecipient" label="Fakturamottagare" placeholder="Om annan än kunden" />
          <LabeledInput state={state} name="invoiceEmail" label="E-post för faktura" type="email" placeholder="faktura@kund.se" />
          <LabeledInput state={state} name="invoiceReference" label="Fakturareferens" span="full" />
          <LabeledInput state={state} name="billingStreet" label="Fakturaadress" span="full" />
          <LabeledInput state={state} name="billingPostalCode" label="Postnummer för faktura" placeholder="123 45" />
          <LabeledInput state={state} name="billingCity" label="Ort för faktura" />

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Land faktura</span>
            <select
              name="billingCountry"
              defaultValue={
                state.values.billingCountry ?? state.values.country ?? "SE"
              }
              className={inputClassName(state, "billingCountry")}
            >
              <option value="SE">Sverige</option>
            </select>
            <FieldError state={state} name="billingCountry" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Faktureringsnivå</span>
            <select
              name="billingLevel"
              defaultValue={state.values.billingLevel ?? "customer"}
              className={inputClassName(state, "billingLevel")}
            >
              <option value="customer">Samlingsfaktura per kund</option>
              <option value="contract">Faktura per avtal</option>
              <option value="site">Faktura per anläggning</option>
              <option value="metering_point">Faktura per mätpunkt</option>
            </select>
            <FieldError state={state} name="billingLevel" />
          </label>

          <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm md:col-span-2">
            <input
              type="checkbox"
              name="consolidatedInvoice"
              defaultChecked={
                state.values.consolidatedInvoice === "on" ||
                state.values.consolidatedInvoice === "true"
              }
              className="mt-1"
            />
            <span>
              <span className="block font-semibold text-slate-900">
                Samlingsfaktura
              </span>
              <span className="mt-1 block text-slate-700">
                Samla flera anläggningar och mätpunkter på samma fakturaadress.
              </span>
            </span>
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="font-medium text-slate-900">Fakturaleveranssätt</span>
            <select
              name="invoiceDeliveryMethod"
              defaultValue={state.values.invoiceDeliveryMethod ?? ""}
              className={inputClassName(state, "invoiceDeliveryMethod")}
            >
              <option value="">Välj leveranssätt</option>
              <option value="email">E-post</option>
              <option value="paper">Papper</option>
            </select>
            <span className="text-xs text-slate-600">Krävs för samlingsfaktura. Väljs uttryckligen, härleds aldrig från adress.</span>
            <FieldError state={state} name="invoiceDeliveryMethod" />
          </label>
        </Section>

        <Section
          title="5. Dokument och fullmakt"
          description="Ladda upp signerad fullmakt och elnätsfaktura direkt vid kundskapande. Signerat avtal laddas upp under avtalsval."
        >
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">Signerad fullmakt</span>
            <input
              type="file"
              name="signedPowerOfAttorneyFile"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3"
            />
            <span className="text-xs text-slate-600">
              Spara kunden med fullmakten.{" "}
              {nextStepAccess.canRequestData
                ? "Du kan sedan välja Begär uppgifter direkt."
                : "En behörig handläggare kan sedan begära uppgifter."}{" "}
              Fullmakten ersätter inte kundens underskrift på avtalet.
              Här registreras bara rätten att begära uppgifter. För ett leverantörsbyte behöver du även registrera
              fullmakten för rätt anläggning under Dokument på kundkortet. Välj Leverantörsbyte under Fullmaktens
              omfattning bara om det ingår i den undertecknade fullmakten.
            </span>
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">
              Elnätsfaktura / anläggningsunderlag
            </span>
            <input
              type="file"
              name="gridInvoiceFile"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="min-w-0 w-full rounded-2xl border border-slate-300 px-4 py-3"
            />
            <span className="text-xs text-slate-600">
              Uppgifterna i fakturan används som förslag. Anläggnings-ID,
              nätägare och nätområde bekräftas sedan med nätägaren.
            </span>
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Fullmaktsstatus</span>
            <select
              name="authorizationStatus"
              defaultValue={state.values.authorizationStatus ?? "missing"}
              className={inputClassName(state, "authorizationStatus")}
            >
              <option value="missing">Fullmakt saknas</option>
              <option value="draft">Fullmakt skapad</option>
              <option value="sent">Fullmakt skickad</option>
              <option value="signed">Fullmakt signerad</option>
              <option value="expired">Fullmakt utgången</option>
              <option value="revoked">Fullmakt avvisad/återkallad</option>
            </select>
            <FieldError state={state} name="authorizationStatus" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Kundbekräftelse</span>
            <select
              name="customerConfirmationStatus"
              defaultValue={
                state.values.customerConfirmationStatus ?? "pending"
              }
              className={inputClassName(state, "customerConfirmationStatus")}
            >
              <option value="pending">Väntar</option>
              <option value="confirmed">Bekräftad</option>
              <option value="rejected">Nekad</option>
            </select>
            <FieldError state={state} name="customerConfirmationStatus" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Fullmakt giltig från</span>
            <input
              type="date"
              name="authorizationValidFrom"
              defaultValue={state.values.authorizationValidFrom ?? ""}
              className={inputClassName(state, "authorizationValidFrom")}
            />
            <FieldError state={state} name="authorizationValidFrom" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Fullmakt giltig till</span>
            <input
              type="date"
              name="authorizationValidTo"
              defaultValue={state.values.authorizationValidTo ?? ""}
              className={inputClassName(state, "authorizationValidTo")}
            />
            <FieldError state={state} name="authorizationValidTo" />
          </label>
        </Section>

        {nextStepAccess.canChangeCustomers ? <Section
          title="6. Dubblett och granskning"
          description="Om kunden kanske redan finns sparas den ändå – du får en påminnelse att kontrollera."
        >
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">
              Åtgärd vid möjlig/befintlig kund
            </span>
            <select
              name="duplicateResolution"
              defaultValue={
                state.values.duplicateResolution ?? "create_new_pending_review"
              }
              className={inputClassName(state, "duplicateResolution", "full")}
            >
              <option value="create_new_pending_review">
                Skapa kund och flagga möjlig dubblett
              </option>
              <option value="add_site_to_existing">
                Lägg till anläggning på befintlig kund
              </option>
              <option value="add_contract_to_existing">
                Lägg till avtal på befintlig kund
              </option>
              <option value="update_existing">
                Uppdatera befintlig kund och lägg till data
              </option>
              <option value="create_separate_confirmed">
                Skapa separat kund trots varning
              </option>
            </select>
            <FieldError state={state} name="duplicateResolution" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">Befintligt kund-ID</span>
            <input
              name="existingCustomerId"
              defaultValue={state.values.existingCustomerId ?? ""}
              placeholder="Används bara om du väljer att koppla till befintlig kund"
              className={inputClassName(state, "existingCustomerId", "full")}
            />
            <FieldError state={state} name="existingCustomerId" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm md:col-span-2">
            <span className="text-slate-700">
              Kommentar till dubblettbeslut
            </span>
            <textarea
              name="duplicateOverrideReason"
              defaultValue={state.values.duplicateOverrideReason ?? ""}
              rows={3}
              placeholder="Ex. Kunden ska skapas separat trots match på telefonnummer."
              className={inputClassName(
                state,
                "duplicateOverrideReason",
                "full",
              )}
            />
            <FieldError state={state} name="duplicateOverrideReason" />
          </label>
        </Section> : <Section
          title="6. Dubblett och granskning"
          description="Finns kunden redan sparas inget. Be då en ansvarig lägga till avtalet."
        >
          <FieldError state={state} name="duplicateResolution" />
          <FieldError state={state} name="existingCustomerId" />
        </Section>}

        <Section
          title="7. Nästa steg"
          defaultOpen
          description="Välj vad handläggaren ska göra direkt efter att kunden sparats. Det här ändrar bara arbetsflödet efter skapande, inte själva kundsparningen."
        >
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">Efter kundskapande</span>
            <select
              name="postCreateAction"
              defaultValue={state.values.postCreateAction === 'request_data' && nextStepAccess.canRequestData ? 'request_data' : state.values.postCreateAction === 'open_customer' && nextStepAccess.canReadCustomer ? 'open_customer' : 'create_new'}
              className={inputClassName(state, "postCreateAction")}
            >
              {nextStepAccess.canReadCustomer ? <option value="open_customer">Öppna kundkort</option> : null}
              {nextStepAccess.canRequestData ? <option value="request_data">
                Skapa kund och begär uppgifter direkt
              </option> : null}
              <option value="create_new">
                Skapa kund och registrera ny kund
              </option>
            </select>
            <FieldError state={state} name="postCreateAction" />
          </label>

          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            <span className="text-slate-700">
              Standardval för uppgiftsbegäran
            </span>
            <select
              name="postCreateRequestTarget"
              defaultValue={state.values.postCreateRequestTarget ?? "both"}
              className={inputClassName(state, "postCreateRequestTarget")}
            >
              <option value="grid_owner">Nätägare</option>
              <option value="current_supplier">Nuvarande leverantör</option>
              <option value="both">Båda</option>
            </select>
            <FieldError state={state} name="postCreateRequestTarget" />
          </label>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 md:col-span-2">
            <p className="font-semibold text-slate-950">Så fungerar det</p>
            <p className="mt-1">
              Kunden sparas alltid först. Vill du begära uppgifter direkt behöver
              kunden ha en signerad fullmakt. Saknas den visas det på kundkortet
              och du kan ladda upp fullmakten där.
            </p>
          </div>
        </Section>

        <CustomerIntakeEnhancer offers={contractOffers} values={state.values} />

        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <p className="text-xs text-slate-600">Ofullständiga uppgifter kan kompletteras senare.</p>
          <div className="ml-auto flex items-center gap-2">
            <button type="submit" name="intakeCreateMode" value="create" disabled={isPending || needsCommittedReview} className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
              {isPending ? "Skapar…" : "Skapa kund"}
            </button>
            <CustomerActionsMenu label="Alternativ" disabled={isPending || needsCommittedReview} placement="top">
              {nextStepAccess.canRequestData ? <button type="submit" name="postCreateActionOverride" value="request_data" disabled={isPending || needsCommittedReview}>Skapa och begär uppgifter</button> : null}
              <button type="submit" name="intakeCreateMode" value="create_blocked" disabled={isPending || needsCommittedReview}>Skapa och markera som blockerad</button>
            </CustomerActionsMenu>
          </div>
        </div>
      </form>
    </div>
  );
}
