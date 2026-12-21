"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  COMPONENT_SELECTION_POLICIES,
  INVOICE_DELIVERY_METHODS,
  commercialModelFromSnapshot,
  isReservedStandardComponentCode,
  type CanonicalContractType,
  type CommercialPriceComponent,
  type ContractPriceOption,
  type InvoiceDeliveryMethod,
} from "@/lib/pricing/commercialModel";
import {
  CUSTOMER_TYPE_LABELS,
  DELIVERY_METHOD_LABELS,
  LIFECYCLE_LABELS,
  SELECTION_POLICY_LABELS,
  UNIT_LABELS,
  calculationTypeForUnit,
  componentRowKind,
  lifecycleForUnit,
  lifecyclesForUnit,
  priceOptionMatchesSimpleDefaults,
  unitsForRow,
  rowKindPatch,
  signedAmountForKind,
} from "@/lib/pricing/commercialComponentLabels";
import { exampleInvoiceForRows } from "@/lib/pricing/exampleInvoice";

const AREAS = ["SE1", "SE2", "SE3", "SE4"] as const;
type PriceArea = (typeof AREAS)[number];

function RequiredBadge({ conditional = false }: { conditional?: boolean }) {
  return (
    <span className="ml-1 inline-flex rounded-full bg-rose-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-rose-700">
      {conditional ? "Krävs i detta läge" : "Obligatoriskt"}
    </span>
  );
}

const editorControlClass =
  "w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";

const kronor = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
});

function ExampleInvoice({
  components,
  contractType,
}: {
  components: CommercialPriceComponent[];
  contractType: CanonicalContractType;
}) {
  const [quantityKwh, setQuantityKwh] = useState(1000);
  const [energyPrice, setEnergyPrice] = useState(100);
  const container = useRef<HTMLDivElement>(null);
  const [standardFees, setStandardFees] = useState<{
    monthlyFeeSek: number | null;
  }>({ monthlyFeeSek: null });
  const [shares, setShares] = useState<{
    spotWeightPercent: number | null;
    portfolioWeightPercent: number | null;
  }>({ spotWeightPercent: null, portfolioWeightPercent: null });

  // The contract's monthly fee is a plain form field above this editor; read
  // it from the surrounding form so the example is complete. There is no
  // invoice fee (9 kap. 27 § ellagen).
  useEffect(() => {
    const form = container.current?.closest("form");
    if (!form) return;
    const fee = (name: string) => {
      const value = new FormData(form).get(name);
      if (typeof value !== "string" || value.trim() === "") return null;
      const amount = Number(value.replace(",", "."));
      return Number.isFinite(amount) ? amount : null;
    };
    const read = () => {
      setStandardFees({
        monthlyFeeSek: fee("monthly_fee_sek"),
      });
      // A mix contract's shares decide which percent rows billing can price.
      setShares({
        spotWeightPercent: fee("spot_weight_percent"),
        portfolioWeightPercent: fee("portfolio_weight_percent"),
      });
    };
    read();
    form.addEventListener("input", read);
    return () => form.removeEventListener("input", read);
  }, []);

  const result = useMemo(() => {
    try {
      return exampleInvoiceForRows({
        components,
        quantityKwh,
        energyPriceOrePerKwh: energyPrice,
        standardFees,
        contractType,
        shares,
      });
    } catch {
      return null;
    }
  }, [components, quantityKwh, energyPrice, standardFees, contractType, shares]);

  return (
    <div
      ref={container}
      className="mt-6 rounded-2xl border border-emerald-200 bg-white p-4"
    >
      <h4 className="font-black text-slate-950">Exempelfaktura, första månaden</h4>
      <p className="mt-1 text-xs leading-5 text-slate-600">
        Ett ungefärligt exempel räknat med samma motor som faktureringen. Visar
        raderna som är förvalda; villkor som faktureringssätt och kundtyp
        tillämpas inte här, och rader per händelse kommer bara med när händelsen
        inträffar. Månadsavgiften ovan ingår; övriga avtalsavgifter och avtalets
        kampanjrabatt ingår inte. Elavtal har ingen fakturaavgift.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs font-bold text-slate-700">
          Förbrukning, kWh
          {/* Not part of the contract form: a preview value must never block saving. */}
          <input
            type="number"
            step="any"
            form="exempelfaktura-utanfor-avtalsformularet"
            value={quantityKwh}
            onChange={(event) =>
              setQuantityKwh(Math.max(0, Number(event.target.value) || 0))
            }
            className={`${editorControlClass} w-32`}
          />
        </label>
        <label className="grid gap-1 text-xs font-bold text-slate-700">
          Antaget elpris, öre/kWh ex moms
          <input
            type="number"
            step="any"
            form="exempelfaktura-utanfor-avtalsformularet"
            value={energyPrice}
            onChange={(event) =>
              setEnergyPrice(Math.max(0, Number(event.target.value) || 0))
            }
            className={`${editorControlClass} w-32`}
          />
        </label>
      </div>
      {result === null ? (
        <p role="alert" className="mt-3 text-sm text-rose-700">
          Exemplet kan inte räknas förrän raderna är ifyllda.
        </p>
      ) : (
        <>
          <table className="mt-3 w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="py-1 font-bold">Rad</th>
                <th className="py-1 text-right font-bold">Ex moms</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr
                  key={`${line.sortOrder}-${line.description}`}
                  className="border-t border-slate-100"
                >
                  <td className="py-1">{line.description}</td>
                  <td className="py-1 text-right tabular-nums">
                    {kronor.format(line.amountExVat)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-bold">
              <tr className="border-t border-slate-300">
                <td className="py-1">Summa ex moms</td>
                <td className="py-1 text-right tabular-nums">
                  {kronor.format(result.totalExVat)}
                </td>
              </tr>
              <tr>
                <td className="py-1">Moms</td>
                <td className="py-1 text-right tabular-nums">
                  {kronor.format(result.vatAmount)}
                </td>
              </tr>
              <tr>
                <td className="py-1">Att betala</td>
                <td className="py-1 text-right tabular-nums">
                  {kronor.format(result.totalIncVat)}
                </td>
              </tr>
            </tfoot>
          </table>
          {result.errors.length > 0 ? (
            <ul role="alert" className="mt-2 list-disc pl-5 text-xs text-rose-700">
              {result.errors.map((error, index) => (
                <li key={`${index}-${error}`}>{error}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

const RESERVED_COMPONENT_CODE_MESSAGE =
  "Den här komponentkoden tillhör ett avtalsgemensamt fält ovan och får inte skapas som ett extra tillval.";

function stableReference(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
}

function nextAvailableIndex(codes: string[], prefix: string): number {
  const existing = new Set(codes);
  let index = codes.length;
  while (existing.has(`${prefix}_${index + 1}`)) {
    index += 1;
  }
  return index;
}

function newOption(
  contractType: CanonicalContractType,
  index: number,
  applicableAreas: readonly PriceArea[] = AREAS,
  requiresAreaPrices = contractType === "fixed",
): ContractPriceOption {
  const reference = stableReference("price_option");
  return {
    price_option_reference: reference,
    option_code: `option_${index + 1}`,
    customer_name: `Prisalternativ ${index + 1}`,
    customer_type: "both",
    default: index === 0,
    selection_required: index > 0,
    internal_description: null,
    contract_type: contractType,
    binding_months: 0,
    notice_months: 1,
    auto_renew_enabled: false,
    renewal_term_months: null,
    valid_from: null,
    valid_to: null,
    earliest_start_date: null,
    latest_start_date: null,
    status: "active",
    sort_order: index * 10,
    version_number: 1,
    area_prices:
      requiresAreaPrices
        ? applicableAreas.map((area) => ({
            price_row_reference: stableReference(`area_${area.toLowerCase()}`),
            price_area: area,
            amount: 0,
            unit: "ore_per_kwh" as const,
            vat_treatment: "standard" as const,
            valid_from: null,
            valid_to: null,
            metadata: {},
          }))
        : [],
    metadata: {},
  };
}

function newComponent(index: number): CommercialPriceComponent {
  const reference = stableReference("component");
  return {
    component_reference: reference,
    component_code: `component_${index + 1}`,
    internal_name: `Komponent ${index + 1}`,
    customer_name: `Komponent ${index + 1}`,
    internal_description: null,
    customer_description: null,
    component_type: "commercial_fee",
    amount: 0,
    unit: "sek_month",
    calculation_type: "per_month",
    calculation_base: null,
    vat_treatment: "standard",
    selection_policy: "mandatory",
    default_selected: true,
    customer_can_deselect: false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: "recurring",
    periodization_rule: "full_month",
    invoice_line_name: `Komponent ${index + 1}`,
    accounting_classification: "electricity_revenue",
    sort_order: 500 + index,
    valid_from: null,
    valid_to: null,
    conditions: {
      contract_types: [],
      price_option_references: [],
      price_areas: [],
      customer_types: [],
      invoice_delivery_methods: [],
      sales_channels: [],
      minimum_site_count: null,
      maximum_site_count: null,
      minimum_annual_consumption_kwh: null,
      maximum_annual_consumption_kwh: null,
      valid_from: null,
      valid_to: null,
    },
    website_published: true,
    metadata: {},
  };
}

export default function CommercialPricingEditor({
  contractType,
  applicableAreas = AREAS,
  requiresAreaPrices = contractType === "fixed",
  snapshot,
  simpleDefaults: offerDefaults,
}: {
  contractType: CanonicalContractType;
  applicableAreas?: readonly PriceArea[];
  requiresAreaPrices?: boolean;
  snapshot: Record<string, unknown> | null;
  simpleDefaults?: {
    customerName: string;
    customerType: ContractPriceOption["customer_type"];
    bindingMonths: number;
    noticeMonths: number;
    /** Set when the offer states its notice period in days; options then carry no months. */
    noticeDays: number | null;
    autoRenewEnabled: boolean;
    renewalTermMonths: number | null;
  };
}) {
  const noticeDays = offerDefaults?.noticeDays ?? null;
  const simpleDefaults =
    offerDefaults && noticeDays !== null
      ? { ...offerDefaults, noticeMonths: 0 }
      : offerDefaults;
  const existing = useMemo(
    () => commercialModelFromSnapshot(snapshot),
    [snapshot],
  );
  const [options, setOptions] = useState<ContractPriceOption[]>(() => {
    const matching =
      existing?.price_options.filter(
        (option) => option.contract_type === contractType,
      ) ?? [];
    return matching.length
      ? matching
      : [newOption(contractType, 0, applicableAreas, requiresAreaPrices)];
  });
  const [components, setComponents] = useState<CommercialPriceComponent[]>(
    () =>
      (existing?.components ?? []).filter(
        (component) =>
          !isReservedStandardComponentCode(component.component_code),
      ),
  );
  const [deliveryMethods, setDeliveryMethods] = useState<
    InvoiceDeliveryMethod[]
  >(() => existing?.invoice_delivery_methods ?? ["email", "e_invoice", "paper"]);
  // Standard mode saves one option rebuilt from the contract fields. Open in
  // advanced mode when that would change a stored option, so saving never
  // silently rewrites it.
  const [advancedOpen, setAdvancedOpen] = useState(() => {
    const stored =
      existing?.price_options.filter(
        (option) => option.contract_type === contractType,
      ) ?? [];
    if (stored.length > 1) return true;
    return (
      stored.length === 1 &&
      simpleDefaults !== undefined &&
      !priceOptionMatchesSimpleDefaults(stored[0], simpleDefaults)
    );
  });
  const hasAdvancedConfiguration = options.length > 1;

  const [blockedOptionRemoval, setBlockedOptionRemoval] = useState<string | null>(
    null,
  );
  const referencedOptions = new Set(
    components.flatMap((component) => component.conditions.price_option_references),
  );
  const standardOption = simpleDefaults
    ? {
        ...options[0],
        customer_name: simpleDefaults.customerName.trim() || "Standardpris",
        customer_type: simpleDefaults.customerType,
        contract_type: contractType,
        binding_months: simpleDefaults.bindingMonths,
        notice_months: simpleDefaults.noticeMonths,
        auto_renew_enabled: simpleDefaults.autoRenewEnabled,
        renewal_term_months: simpleDefaults.autoRenewEnabled
          ? simpleDefaults.renewalTermMonths ?? 12
          : null,
        default: true,
        selection_required: false,
      }
    : options[0];

  useEffect(() => {
    setOptions((current) =>
      current.map((option) => {
        if (!requiresAreaPrices) {
          return option.area_prices.length > 0
            ? { ...option, area_prices: [] }
            : option;
        }
        const currentByArea = new Map(
          option.area_prices.map((row) => [row.price_area, row]),
        );
        return {
          ...option,
          area_prices: applicableAreas.map((area) =>
            currentByArea.get(area) ?? {
              price_row_reference: stableReference(`area_${area.toLowerCase()}`),
              price_area: area,
              amount: 0,
              unit: "ore_per_kwh" as const,
              vat_treatment: "standard" as const,
              valid_from: null,
              valid_to: null,
              metadata: {},
            },
          ),
        };
      }),
    );
  }, [applicableAreas, requiresAreaPrices]);

  function patchOption(index: number, patch: Partial<ContractPriceOption>) {
    setOptions((current) =>
      current.map((option, optionIndex) =>
        optionIndex === index ? { ...option, ...patch } : option,
      ),
    );
  }

  function removeOption(reference: string) {
    if (referencedOptions.has(reference)) {
      setBlockedOptionRemoval(reference);
      return;
    }

    setBlockedOptionRemoval(null);
    setOptions((current) => {
      if (current.length <= 1) return current;
      const remaining = current.filter(
        (option) => option.price_option_reference !== reference,
      );
      if (remaining.length === 1) {
        return [{ ...remaining[0], default: true, selection_required: false }];
      }
      if (!remaining.some((option) => option.default)) {
        remaining[0] = { ...remaining[0], default: true };
      }
      return remaining;
    });
  }

  function addOption() {
    setOptions((current) => {
      const index = nextAvailableIndex(
        current.map((option) => option.option_code),
        "option",
      );
      return [
        ...current.map((option) => ({ ...option, selection_required: true })),
        newOption(contractType, index, applicableAreas, requiresAreaPrices),
      ];
    });
  }

  function patchComponent(
    index: number,
    patch: Partial<CommercialPriceComponent>,
  ) {
    setComponents((current) =>
      current.map((component, componentIndex) =>
        componentIndex === index ? { ...component, ...patch } : component,
      ),
    );
  }

  function moveComponent(index: number, direction: -1 | 1) {
    setComponents((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((component, sortIndex) => ({
        ...component,
        sort_order: 500 + sortIndex,
      }));
    });
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-3xl border border-indigo-200 bg-indigo-50 p-4 sm:p-5">
      <input
        type="hidden"
        name="price_options_json"
        value={JSON.stringify(
          !advancedOpen
            ? [standardOption]
            : noticeDays === null
              ? options
              : options.map((option) => ({ ...option, notice_months: 0 })),
        )}
      />
      <input
        type="hidden"
        name="commercial_components_json"
        value={JSON.stringify(components)}
      />
      <input
        type="hidden"
        name="invoice_delivery_methods_json"
        value={JSON.stringify(deliveryMethods)}
      />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-black text-indigo-950">Prisalternativ</h3>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-indigo-900">
            Standardläget skapar ett komplett prisalternativ automatiskt från
            avtalsnamn, kundtyp och villkor ovan. Öppna avancerat läge endast
            när avtalet ska ha flera valbara prisalternativ. Egna avgifter och
            rabatter lägger du till längre ned i båda lägena.
          </p>
        </div>
        <button
          type="button"
          disabled={advancedOpen && hasAdvancedConfiguration}
          title={
            advancedOpen && hasAdvancedConfiguration
              ? "Ta bort extra prisalternativ innan standardläget kan användas."
              : undefined
          }
          onClick={() => {
            if (!advancedOpen) setOptions([standardOption]);
            setAdvancedOpen(!advancedOpen);
          }}
          className="rounded-xl border border-indigo-300 bg-white px-4 py-2 text-xs font-black text-indigo-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {advancedOpen
            ? hasAdvancedConfiguration
              ? "Avancerat läge krävs"
              : "Använd standardläge"
            : "Avancerade prisalternativ"}
        </button>
      </div>

      {!advancedOpen ? (
        <div className="mt-4 rounded-2xl border border-emerald-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-black text-slate-950">
                {standardOption.customer_name || "Standardpris"}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Ett standardalternativ · {standardOption.binding_months ?? 0} mån bindning · {noticeDays === null ? `${standardOption.notice_months ?? 0} mån` : `${noticeDays} dagar`} uppsägning
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-black text-emerald-800">
              Komplett automatiskt
            </span>
          </div>
          {requiresAreaPrices ? (
            <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {standardOption.area_prices.map((row, rowIndex) => (
                <label
                  key={row.price_row_reference}
                  className="grid min-w-0 gap-1 rounded-xl bg-indigo-50 p-3 text-xs font-bold text-indigo-950"
                >
                  <span>{row.price_area}, öre/kWh <RequiredBadge /></span>
                  <input
                    required
                    type="number"
                    min="0.0001"
                    step="0.0001"
                    value={row.amount}
                    onChange={(event) => {
                      const areaPrices = standardOption.area_prices.map(
                        (candidate, candidateIndex) =>
                          candidateIndex === rowIndex
                            ? { ...candidate, amount: Number(event.target.value) }
                            : candidate,
                      );
                      patchOption(0, { area_prices: areaPrices });
                    }}
                    className={editorControlClass}
                  />
                </label>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-600">
              Energipriset beräknas av OPS från vald rörlig, portfölj- eller mixmodell.
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="mt-5 rounded-2xl border border-indigo-200 bg-indigo-100/60 p-4">
            <h4 className="font-black text-indigo-950">Avancerad modell</h4>
            <p className="mt-1 text-xs leading-5 text-indigo-900">
              Referenserna följer offert, signering, snapshot och fakturarad.
              Ändra dem bara när flera valbara prisalternativ verkligen behövs.
            </p>
          </div>
          <p className="mt-3 text-xs font-semibold text-indigo-950">
            Fält med <RequiredBadge /> måste vara kompletta för varje prisalternativ.
          </p>

          <div className="mt-4 space-y-4">
        {options.map((option, optionIndex) => (
          <fieldset
            key={option.price_option_reference}
            className="min-w-0 overflow-hidden rounded-2xl border border-indigo-200 bg-white p-3 sm:p-4"
          >
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Kundnamn <RequiredBadge /></span>
                <input
                  required
                  value={option.customer_name}
                  onChange={(event) =>
                    patchOption(optionIndex, {
                      customer_name: event.target.value,
                    })
                  }
                  className={editorControlClass}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Stabil kod <RequiredBadge /></span>
                <input
                  required
                  value={option.option_code}
                  onChange={(event) =>
                    patchOption(optionIndex, {
                      option_code: event.target.value.toLowerCase(),
                    })
                  }
                  className={`${editorControlClass} font-mono`}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Bindning, månader <RequiredBadge /></span>
                <input
                  required
                  type="number"
                  min="0"
                  value={option.binding_months}
                  onChange={(event) =>
                    patchOption(optionIndex, {
                      binding_months: Number(event.target.value),
                    })
                  }
                  className={editorControlClass}
                />
              </label>
              {noticeDays === null ? (
                <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                  <span>Uppsägning, månader <RequiredBadge /></span>
                  <input
                    required
                    type="number"
                    min="0"
                    value={option.notice_months}
                    onChange={(event) =>
                      patchOption(optionIndex, {
                        notice_months: Number(event.target.value),
                      })
                    }
                    className={editorControlClass}
                  />
                </label>
              ) : (
                <p className="text-xs font-bold text-slate-700">
                  Uppsägning: {noticeDays} dagar (gäller hela avtalet)
                </p>
              )}
            </div>
            <div className="mt-3 flex min-w-0 flex-wrap gap-4 text-xs font-semibold text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="default_price_option"
                  checked={option.default}
                  onChange={() =>
                    setOptions((current) =>
                      current.map((candidate, candidateIndex) => ({
                        ...candidate,
                        default: candidateIndex === optionIndex,
                      })),
                    )
                  }
                />
                Standardalternativ
              </label>
              <label className="flex items-center gap-2">
                Kundtyp
                <select
                  value={option.customer_type}
                  onChange={(event) =>
                    patchOption(optionIndex, {
                      customer_type: event.target
                        .value as ContractPriceOption["customer_type"],
                    })
                  }
                  className="min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1"
                >
                  <option value="both">Privat och företag</option>
                  <option value="private">Privat</option>
                  <option value="business">Företag</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={option.selection_required}
                  onChange={(event) =>
                    setOptions((current) =>
                      current.map((candidate) => ({
                        ...candidate,
                        selection_required: event.target.checked,
                      })),
                    )
                  }
                />
                Kunden måste välja
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={option.auto_renew_enabled}
                  onChange={(event) =>
                    patchOption(optionIndex, {
                      auto_renew_enabled: event.target.checked,
                      renewal_term_months: event.target.checked
                        ? option.renewal_term_months ?? 12
                        : null,
                    })
                  }
                />
                Automatisk förlängning
              </label>
              {option.auto_renew_enabled && (
                <label className="flex min-w-0 flex-wrap items-center gap-2">
                  <span>Förlängning <RequiredBadge conditional /></span>
                  <input
                    required
                    type="number"
                    min="1"
                    value={option.renewal_term_months ?? 12}
                    onChange={(event) =>
                      patchOption(optionIndex, {
                        renewal_term_months: Number(event.target.value),
                      })
                    }
                    className="w-24 min-w-0 rounded-lg border border-slate-300 px-2 py-1"
                  />
                  månader
                </label>
              )}
              <code className="max-w-full break-all text-[11px] text-slate-500">
                {option.price_option_reference}
              </code>
            </div>

            {requiresAreaPrices && (
              <div className="mt-4 grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {option.area_prices.map((row, rowIndex) => (
                  <label
                    key={row.price_row_reference}
                  className="grid min-w-0 gap-1 overflow-hidden rounded-xl bg-indigo-50 p-3 text-xs font-bold text-indigo-950"
                  >
                    <span>{row.price_area}, öre/kWh <RequiredBadge /></span>
                    <input
                      required
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      value={row.amount}
                      onChange={(event) => {
                        const areaPrices = option.area_prices.map(
                          (candidate, candidateIndex) =>
                            candidateIndex === rowIndex
                              ? {
                                  ...candidate,
                                  amount: Number(event.target.value),
                                }
                              : candidate,
                        );
                        patchOption(optionIndex, {
                          area_prices: areaPrices,
                        });
                      }}
                      className="w-full min-w-0 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                    />
                    <code className="max-w-full break-all text-[9px] font-normal text-indigo-600">
                      {row.price_row_reference}
                    </code>
                  </label>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={options.length === 1}
              onClick={() => removeOption(option.price_option_reference)}
              className="mt-3 rounded-lg border border-rose-200 px-3 py-1 text-xs font-bold text-rose-700 disabled:opacity-40"
            >
              Ta bort alternativ
            </button>
            {blockedOptionRemoval === option.price_option_reference &&
            referencedOptions.has(option.price_option_reference) ? (
              <p role="alert" className="mt-2 text-sm text-rose-700">
                Ändra villkoren eller ta bort komponenterna som använder detta
                prisalternativ innan du tar bort alternativet.
              </p>
            ) : null}
          </fieldset>
        ))}
      </div>
      <button
        type="button"
        onClick={addOption}
        className="mt-3 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black text-white"
      >
        Lägg till prisalternativ
      </button>
        </>
      )}

      <h3 className="mt-8 font-black text-indigo-950">
        Faktureringssätt
      </h3>
      <p className="mt-1 text-xs font-semibold text-indigo-950">
        Välj minst ett sätt <RequiredBadge />
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        {INVOICE_DELIVERY_METHODS.map((method) => (
          <label
            key={method}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            <input
              type="checkbox"
              checked={deliveryMethods.includes(method)}
              onChange={(event) =>
                setDeliveryMethods((current) =>
                  event.target.checked
                    ? [...new Set([...current, method])]
                    : current.filter((candidate) => candidate !== method),
                )
              }
            />
            {DELIVERY_METHOD_LABELS[method]}
          </label>
        ))}
      </div>

      <h3 className="mt-8 font-black text-indigo-950">
        Egna rader på fakturan
      </h3>
      <p className="mt-1 text-xs leading-5 text-indigo-900">
        Månadsavgift, miljöavgift, startavgift, administrationsavgift och
        brytavgift hanteras i de avtalsgemensamma fälten ovan. Här lägger du
        till egna avgifter eller rabatter med valfritt namn, till exempel ett
        kundvalbart tillägg. Avgift för fakturan eller för pappersfaktura får
        inte tas ut (9 kap. 27 § ellagen). Namnet syns på kundens faktura. En
        rabatt sänker aldrig fakturan under
        0 kr, och en månadsrad debiteras alltid för hel månad.
      </p>
      <div className="mt-4 space-y-4">
        {components.map((component, index) => (
          <fieldset
            key={component.component_reference}
            className="min-w-0 overflow-hidden rounded-2xl border border-indigo-200 bg-white p-3 sm:p-4"
          >
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Typ <RequiredBadge /></span>
                <select
                  required
                  value={componentRowKind(component)}
                  onChange={(event) =>
                    patchComponent(
                      index,
                      rowKindPatch(
                        component,
                        event.target.value === "discount" ? "discount" : "fee",
                      ),
                    )
                  }
                  className={editorControlClass}
                >
                  <option value="fee">Avgift</option>
                  <option value="discount">Rabatt</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700 2xl:col-span-2">
                <span>Namn på fakturan <RequiredBadge /></span>
                <input
                  required
                  value={component.invoice_line_name}
                  onChange={(event) => {
                    const name = event.target.value;
                    patchComponent(index, {
                      invoice_line_name: name,
                      // Keep the customer-facing and internal names in step
                      // until someone has given them their own wording.
                      ...(component.customer_name === component.invoice_line_name
                        ? { customer_name: name }
                        : {}),
                      ...(component.internal_name === component.invoice_line_name
                        ? { internal_name: name }
                        : {}),
                    });
                  }}
                  className={editorControlClass}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>
                  {componentRowKind(component) === "discount"
                    ? "Rabatt"
                    : "Belopp"}{" "}
                  <RequiredBadge />
                </span>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.0001"
                  value={Math.abs(component.amount)}
                  onChange={(event) =>
                    patchComponent(index, {
                      amount: signedAmountForKind(
                        Number(event.target.value),
                        componentRowKind(component),
                      ),
                    })
                  }
                  className={editorControlClass}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Enhet <RequiredBadge /></span>
                <select
                  required
                  value={component.unit}
                  onChange={(event) => {
                    const unit = event.target
                      .value as CommercialPriceComponent["unit"];
                    patchComponent(index, {
                      unit,
                      calculation_type: calculationTypeForUnit(unit),
                      lifecycle: lifecycleForUnit(unit),
                    });
                  }}
                  className={editorControlClass}
                >
                  {unitsForRow(component.unit).map((unit) => (
                    <option key={unit} value={unit}>
                      {UNIT_LABELS[unit]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>Hur ofta <RequiredBadge /></span>
                <select
                  required
                  value={component.lifecycle}
                  onChange={(event) =>
                    patchComponent(index, {
                      lifecycle: event.target
                        .value as CommercialPriceComponent["lifecycle"],
                    })
                  }
                  className={editorControlClass}
                >
                  {[
                    ...new Set([
                      ...lifecyclesForUnit(component.unit),
                      component.lifecycle,
                    ]),
                  ].map((lifecycle) => (
                    <option key={lifecycle} value={lifecycle}>
                      {LIFECYCLE_LABELS[lifecycle]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                <span>När raden kommer med <RequiredBadge /></span>
                <select
                  required
                  value={component.selection_policy}
                  onChange={(event) => {
                    const policy = event.target
                      .value as CommercialPriceComponent["selection_policy"];
                    patchComponent(index, {
                      selection_policy: policy,
                      default_selected:
                        policy === "mandatory" || policy === "conditional",
                      customer_can_deselect: policy === "customer_optional",
                      admin_must_select: policy === "admin_optional",
                    });
                  }}
                  className={editorControlClass}
                >
                  {COMPONENT_SELECTION_POLICIES.map((policy) => (
                    <option key={policy} value={policy}>
                      {SELECTION_POLICY_LABELS[policy]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <summary className="cursor-pointer font-bold text-slate-700">
                Tekniska fält
              </summary>
              <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-3">
                <label className="grid min-w-0 gap-1 font-bold text-slate-700">
                  <span>Kundnamn i offert <RequiredBadge /></span>
                  <input
                    required
                    value={component.customer_name}
                    onChange={(event) =>
                      patchComponent(index, {
                        customer_name: event.target.value,
                      })
                    }
                    className={editorControlClass}
                  />
                </label>
                <label className="grid min-w-0 gap-1 font-bold text-slate-700">
                  <span>Komponentkod <RequiredBadge /></span>
                  <input
                    required
                    value={component.component_code}
                    ref={(node) => {
                      if (!node) return;
                      node.setCustomValidity(
                        isReservedStandardComponentCode(component.component_code)
                          ? RESERVED_COMPONENT_CODE_MESSAGE
                          : "",
                      );
                    }}
                    onChange={(event) => {
                      const componentCode = event.target.value.toLowerCase();
                      event.currentTarget.setCustomValidity(
                        isReservedStandardComponentCode(componentCode)
                          ? RESERVED_COMPONENT_CODE_MESSAGE
                          : "",
                      );
                      patchComponent(index, {
                        component_code: componentCode,
                      });
                    }}
                    aria-invalid={isReservedStandardComponentCode(
                      component.component_code,
                    )}
                    className={`${editorControlClass} font-mono`}
                  />
                  {isReservedStandardComponentCode(component.component_code) ? (
                    <span className="text-[11px] font-semibold leading-4 text-rose-700">
                      {RESERVED_COMPONENT_CODE_MESSAGE}
                    </span>
                  ) : null}
                </label>
                <label className="grid min-w-0 gap-1 font-bold text-slate-700">
                  <span>Bokföringsklass <RequiredBadge /></span>
                  <input
                    required
                    value={component.accounting_classification}
                    onChange={(event) =>
                      patchComponent(index, {
                        accounting_classification: event.target.value,
                      })
                    }
                    className={editorControlClass}
                  />
                </label>
              </div>
            </details>
            {component.unit === "percent" && (
              <label className="mt-3 grid min-w-0 gap-1 text-xs font-bold text-slate-700 md:max-w-sm">
                <span>Beräkningsbas <RequiredBadge conditional /></span>
                <select
                  required
                  value={component.calculation_base ?? ""}
                  onChange={(event) =>
                    patchComponent(index, {
                      calculation_base:
                        (event.target
                          .value as CommercialPriceComponent["calculation_base"]) ||
                        null,
                    })
                  }
                  className={editorControlClass}
                >
                  <option value="">Välj bas</option>
                  <option value="energy_cost_ex_vat">Energikostnad ex moms</option>
                  <option value="spot_cost">Spotkostnad</option>
                  <option value="portfolio_cost">Portföljkostnad</option>
                  <option value="invoice_subtotal">Fakturasumma</option>
                </select>
              </label>
            )}
            <div className="mt-3 grid min-w-0 gap-3 rounded-xl bg-slate-50 p-3 lg:grid-cols-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-700">
                  Villkor: faktureringssätt
                </div>
                {deliveryMethods.map((method) => (
                  <label
                    key={method}
                    className="mr-3 mt-2 inline-flex items-center gap-1 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={component.conditions.invoice_delivery_methods.includes(
                        method,
                      )}
                      onChange={(event) =>
                        patchComponent(index, {
                          conditions: {
                            ...component.conditions,
                            invoice_delivery_methods: event.target.checked
                              ? [
                                  ...new Set([
                                    ...component.conditions
                                      .invoice_delivery_methods,
                                    method,
                                  ]),
                                ]
                              : component.conditions.invoice_delivery_methods.filter(
                                  (candidate) => candidate !== method,
                                ),
                          },
                        })
                      }
                    />
                    {DELIVERY_METHOD_LABELS[method]}
                  </label>
                ))}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-700">
                  Villkor: kundtyp
                </div>
                {(["private", "business"] as const).map((customerType) => (
                  <label
                    key={customerType}
                    className="mr-3 mt-2 inline-flex items-center gap-1 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={component.conditions.customer_types.includes(
                        customerType,
                      )}
                      onChange={(event) =>
                        patchComponent(index, {
                          conditions: {
                            ...component.conditions,
                            customer_types: event.target.checked
                              ? [
                                  ...new Set([
                                    ...component.conditions.customer_types,
                                    customerType,
                                  ]),
                                ]
                              : component.conditions.customer_types.filter(
                                  (candidate) =>
                                    candidate !== customerType,
                                ),
                          },
                        })
                      }
                    />
                    {CUSTOMER_TYPE_LABELS[customerType]}
                  </label>
                ))}
              </div>
              {advancedOpen ? (
              <label className="grid min-w-0 gap-1 text-xs font-bold text-slate-700">
                Villkor: prisalternativ
                <select
                  multiple
                  value={component.conditions.price_option_references}
                  onChange={(event) =>
                    patchComponent(index, {
                      conditions: {
                        ...component.conditions,
                        price_option_references: Array.from(
                          event.currentTarget.selectedOptions,
                          (entry) => entry.value,
                        ),
                      },
                    })
                  }
                  className="min-h-20 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  {options.map((option) => (
                    <option
                      key={option.price_option_reference}
                      value={option.price_option_reference}
                    >
                      {option.customer_name}
                    </option>
                  ))}
                </select>
              </label>
              ) : null}
            </div>
            <div className="mt-3 flex min-w-0 flex-wrap gap-4 text-xs font-semibold text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={component.website_published}
                  onChange={(event) =>
                    patchComponent(index, {
                      website_published: event.target.checked,
                    })
                  }
                />
                Publicerad för kund
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={component.informational_only}
                  onChange={(event) =>
                    patchComponent(index, {
                      informational_only: event.target.checked,
                    })
                  }
                />
                Endast information
              </label>
              <code className="max-w-full break-all text-[11px] text-slate-500">
                {component.component_reference}
              </code>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => moveComponent(index, -1)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
              >
                Upp
              </button>
              <button
                type="button"
                onClick={() => moveComponent(index, 1)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
              >
                Ned
              </button>
              <button
                type="button"
                onClick={() =>
                  setComponents((current) =>
                    current.filter(
                      (candidate) =>
                        candidate.component_reference !==
                        component.component_reference,
                    ),
                  )
                }
                className="rounded-lg border border-rose-200 px-2 py-1 text-xs font-bold text-rose-700"
              >
                Ta bort
              </button>
            </div>
          </fieldset>
        ))}
      </div>
      <button
        type="button"
        onClick={() =>
          setComponents((current) => [
            ...current,
            newComponent(
              nextAvailableIndex(
                current.map((component) => component.component_code),
                "component",
              ),
            ),
          ])
        }
        className="mt-3 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black text-white"
      >
        Lägg till rad
      </button>
      <ExampleInvoice components={components} contractType={contractType} />
    </section>
  );
}
