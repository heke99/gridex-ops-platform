import { isInvoiceFeeComponent } from "@/lib/customer-contracts/invoiceFeeRule";
import { isReservedStandardComponentCode } from "@/lib/pricing/commercialModel";
import type { PriceComponent } from "@/lib/pricing/types";
import { supabaseService } from "@/lib/supabase/service";
import { tenantSelect } from "@/lib/supabase/tenantQuery";

type Row = Record<string, unknown>;
const isObject = (value: unknown): value is Row => Boolean(value && typeof value === "object" && !Array.isArray(value));

/** Tillägget som raden kommer från. Vanliga avgifter har ingen egen rad i mallen. */
function templateReference(component: PriceComponent): string | null {
  const metadata = component.metadata ?? {};
  if (!(component.amount > 0) || isObject(metadata.conditions) || isInvoiceFeeComponent(component)) return null;
  if ([component.componentCode, metadata.component_code, component.componentType].some(isReservedStandardComponentCode)) return null;
  const stated = metadata.component_reference ?? (component.componentReference === metadata.component_key ? null : component.componentReference);
  return typeof stated === "string" && stated.trim() ? stated.trim() : null;
}

/** Säger att ett tillägg ska kontrolleras av en person innan fakturan godkänns. */
export const additionReviewMessage = (names: string[]): string =>
  `Kontrollera om tillägget är en avgift för faktura på papper. Den får inte tas ut. Mallens villkor saknas för: ${names.join(", ")}.`;

/**
 * Samma kontroll för ett pris som redan är låst. Priset ändras inte. En rad som enligt mallen bara gäller faktura på papper
 * får med mallens villkor, så att spärren för låst fakturaavgift stoppar den. Finns villkoren ingenstans säger svaret till.
 */
export async function checkLockedAdditions<Line extends Row>(input: { companyId: string; underlay: Row; lines: Line[] }): Promise<{ lines: Line[]; warnings: string[] }> {
  const unchanged = { lines: input.lines, warnings: [] };
  if (input.underlay.energy_direction === "production") return unchanged;
  const components = input.lines.map((line) => {
    const metadata = isObject(line.metadata) ? line.metadata : {};
    return {
      componentType: String(line.line_type ?? line.componentType ?? ""),
      name: String(line.description ?? line.componentLabel ?? ""),
      calculationType: String(metadata.calculation_type ?? ""),
      amount: Number(line.amount_ex_vat ?? line.amountSekExVat ?? 0),
      metadata,
    } satisfies PriceComponent;
  });
  if (!components.some(templateReference)) return unchanged;
  const contractId = input.underlay.customer_contract_id ?? input.underlay.contract_id;
  let contract: Row = {};
  if (typeof contractId === "string") {
    const { data, error } = await tenantSelect(input.companyId, "customer_contracts", "price_snapshot,price_plan_version_id").eq("id", contractId)
      .maybeSingle<{ price_snapshot: unknown; price_plan_version_id: string | null }>();
    if (error) throw error;
    contract = isObject(data) ? data : {};
  }
  const version = input.underlay.price_plan_version_id ?? contract.price_plan_version_id;
  const known = await withTemplateConditions({
    companyId: input.companyId,
    pricePlanVersionId: typeof version === "string" ? version : null,
    snapshot: isObject(contract.price_snapshot) ? contract.price_snapshot : {},
    components,
  });
  return {
    lines: input.lines.map((line, index) => isInvoiceFeeComponent(known.components[index]) && !isInvoiceFeeComponent(components[index])
      ? { ...line, metadata: known.components[index].metadata }
      : line),
    warnings: known.unknown.length > 0 ? [additionReviewMessage(known.unknown)] : [],
  };
}

/**
 * Frysta rader från före 25.18c saknar tilläggets villkor, och utan dem syns inte att ett tillägg bara gäller faktura på
 * papper. Villkoren läses från avtalets egna sparade tillägg och annars från avtalets prisversion i samma bolag. De frysta
 * raderna ändras inte. `unknown` är tillägg vars villkor inte finns någonstans, och de ska kontrolleras av en person.
 */
export async function withTemplateConditions(input: {
  companyId: string;
  pricePlanVersionId?: string | null;
  snapshot: Row;
  components: PriceComponent[];
}): Promise<{ components: PriceComponent[]; unknown: string[] }> {
  const references = new Map(input.components.flatMap((component): Array<[PriceComponent, string]> => {
    const reference = templateReference(component);
    return reference ? [[component, reference]] : [];
  }));
  if (references.size === 0) return { components: input.components, unknown: [] };

  const templates = new Map<string, Row>();
  const add = (rows: unknown) => {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (isObject(row) && typeof row.component_reference === "string" && isObject(row.conditions) && !templates.has(row.component_reference))
        templates.set(row.component_reference, row);
    }
  };
  add(input.snapshot.commercial_components);
  const missing = [...new Set(references.values())].filter((reference) => !templates.has(reference));
  if (missing.length > 0 && input.pricePlanVersionId) {
    const { data, error } = await supabaseService
      .from("price_components")
      .select("component_reference,conditions,customer_name")
      .eq("company_id", input.companyId)
      .eq("price_plan_version_id", input.pricePlanVersionId)
      .in("component_reference", missing);
    if (error) throw error;
    add(data);
  }

  const unknown: string[] = [];
  const components = input.components.map((component) => {
    const reference = references.get(component);
    if (!reference) return component;
    const template = templates.get(reference);
    if (!template) {
      unknown.push(component.name);
      return component;
    }
    return { ...component, metadata: { customer_name: template.customer_name ?? null, ...component.metadata, conditions: template.conditions } };
  });
  return { components, unknown };
}
