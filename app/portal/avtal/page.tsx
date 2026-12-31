import { noticePeriodText } from '@/lib/customer-contracts/noticePeriod'
import { portalDisplayBranding } from "@/lib/customer-portal/displayBranding";
import { withdrawalLastDayForDisplay } from "@/lib/time/withdrawalDeadline";
import { readPortalWithdrawalReceipt } from "@/lib/customer-legal/portalWithdrawal";
import Link from "next/link";
import { contractCommitment, isVariableOrSpotContractType } from "@/lib/customer-contracts/commitment";
import { contractCalendarDate, resolveContractStartDate } from "@/lib/customer-contracts/operationalDates";
import { listPortalContractDeliveryEnds } from "@/lib/customer-portal/contractDeliveryEnds";
import { portalContractStatus, portalContractTypeLabel } from "@/lib/customer-portal/labels";
import {
  getCustomerPortalContext,
  getPortalSelectedSite,
  listPortalContractHistory,
  listPortalSites,
} from "@/lib/customer-portal/db";
import { listPortalContractNoticeDates } from "@/lib/customer-portal/contractNoticeDates";
import { formatSek } from "@/lib/customer-portal/format";
import { PortalCursorError } from "@/lib/customer-portal/keysetPagination";
import type { CustomerPortalSiteRow } from "@/lib/customer-portal/types";
import { submitPortalWithdrawalAction } from "./actions";

export const dynamic = "force-dynamic";

const stockholmStopTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm", dateStyle: "short", timeStyle: "short",
});

const statusClasses = {
  neutral: "border-slate-200 bg-slate-50 text-slate-700",
  pending: "border-amber-200 bg-amber-50 text-amber-900",
  positive: "border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border-rose-200 bg-rose-50 text-rose-900",
};

function ContractStatusBadge({ status }: { status: string | null }) {
  const { label, tone } = portalContractStatus(status);
  return (
    <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusClasses[tone]}`}>
      {label}
    </span>
  );
}

function siteLabel(site: CustomerPortalSiteRow) {
  return [site.street, site.postal_code, site.city].filter(Boolean).join(", ")
    || site.site_name || site.facility_id || "Anläggning";
}

type WithdrawalNotice = { tone: "success" | "warning" | "error"; message: string };

/**
 * G2-ANGERFUNKTION: the outcome after the withdrawal action. A receipt is shown
 * only when it is stored for this customer; the URL alone never proves one.
 */
async function withdrawalNotice(
  context: Awaited<ReturnType<typeof getCustomerPortalContext>>,
  outcome: string | string[] | undefined,
  receipt: string | string[] | undefined,
): Promise<WithdrawalNotice | null> {
  if (outcome === "fel") {
    return { tone: "error", message: "Vi kunde inte registrera din begäran om att ångra avtalet. Försök igen eller kontakta kundtjänst." };
  }
  if (outcome === "finns") {
    return { tone: "warning", message: "Det finns redan en begäran om att ångra avtalet. Kontakta kundtjänst om du har frågor." };
  }
  if ((outcome !== "mottagen" && outcome !== "sen") || typeof receipt !== "string") return null;
  let stored: Awaited<ReturnType<typeof readPortalWithdrawalReceipt>> = null;
  try {
    stored = await readPortalWithdrawalReceipt({ companyId: context.companyId, customerIds: context.customerIds, reference: receipt });
  } catch {
    return { tone: "warning", message: "Kvittot för din begäran kunde inte visas just nu. Kontakta kundtjänst om du är osäker på om begäran kom fram." };
  }
  if (!stored) return null;
  const received = stored.receivedAt ? ` Mottaget ${stockholmStopTime.format(new Date(stored.receivedAt))} svensk tid.` : "";
  const receiptText = `${received} Ditt kvittonummer är ${stored.reference}. Spara det om du behöver kontakta oss.`;
  if (stored.withinDeadline === null) {
    return { tone: "success", message: `Vi har tagit emot din begäran om att ångra avtalet. Vi prövar den manuellt.${receiptText}` };
  }
  return stored.withinDeadline
    ? { tone: "success", message: `Vi har tagit emot din begäran om att ångra avtalet.${receiptText}` }
    : {
        tone: "warning",
        message: `Vi har tagit emot din begäran, men den kom in efter sista dagen för att ångra avtalet. Vi kontaktar dig om vad som gäller.${receiptText}`,
      };
}

export default async function PortalContractsPage({
  searchParams,
}: {
  searchParams?: Promise<{ site_id?: string | string[]; cursor?: string | string[]; anger?: string | string[]; kvitto?: string | string[] }>;
} = {}) {
  const context = await getCustomerPortalContext();
  const { site_id: selection, cursor, anger, kvitto } = await searchParams ?? {};
  const { supportHref } = portalDisplayBranding(context);
  const withdrawal = await withdrawalNotice(context, anger, kvitto);
  const selectedSite = await getPortalSelectedSite(context, selection);
  const invalidSite = selection !== undefined && !selectedSite;
  let invalidCursor = cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 1024);
  let page: Awaited<ReturnType<typeof listPortalContractHistory>> | null = null;
  if (!invalidSite && !invalidCursor) {
    try {
      page = await listPortalContractHistory(context, selectedSite ?? undefined, typeof cursor === "string" ? cursor : undefined);
    } catch (error) {
      invalidCursor = error instanceof PortalCursorError;
    }
  }
  const contracts = page?.contracts ?? [];
  const [noticeDates, deliveryEnds, sites] = await Promise.all([
    listPortalContractNoticeDates(context, contracts).catch(() => null),
    listPortalContractDeliveryEnds(context, contracts).catch(() => null),
    selectedSite ? [selectedSite] : listPortalSites(
      context,
      Array.from(new Set(contracts.flatMap((contract) => contract.site_id ? [contract.site_id] : []))),
    ),
  ]);
  const siteById = new Map(sites.map((site) => [site.id, site]));
  const cards = contracts.map((contract) => {
    const site = contract.site_id ? siteById.get(contract.site_id) : undefined;
    const customer = context.customers?.find((row) => row.id === contract.customer_id);
    const customerName = customer?.company_name || customer?.full_name || [customer?.first_name, customer?.last_name].filter(Boolean).join(" ");
    const canRequest = !!contract.withdrawal_deadline_at || ["signed", "active", "terminated", "expired", "cancelled"].includes(contract.status ?? "");
    const rolling = isVariableOrSpotContractType(contract.contract_type) && (contract.binding_months ?? 0) <= 0;
    return {
      contract, customerName, canRequest, site: site?.customer_id === contract.customer_id ? site : null, notice: noticeDates?.get(contract.id), rolling,
      bindingEndsOn: rolling ? null : contractCommitment(contract).bindingEndsOn,
    };
  });

  function pageHref(next?: string) {
    const params = new URLSearchParams();
    if (selectedSite) params.set("site_id", selectedSite.id);
    if (next) params.set("cursor", next);
    return params.size ? `/portal/avtal?${params}` : "/portal/avtal";
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">
          Mina avtal
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Här ser du elavtal som är kopplade till ditt kundkonto. Statusen
          uppdateras löpande och kan användas som underlag vid frågor till kundtjänst.
        </p>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          Vill du säga upp ett avtal? {supportHref
            ? <a href={supportHref} className="font-semibold underline underline-offset-4">Kontakta din elhandlare</a>
            : "Kontakta din elhandlare"} och ange vilket avtal det gäller.
        </p>
        {selectedSite ? (
          <p className="mt-3 text-sm font-semibold text-slate-900">{siteLabel(selectedSite)}</p>
        ) : null}
        {selection !== undefined ? (
          <Link href={selectedSite ? "/portal/avtal" : "/portal/anlaggningar"} className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4">
            {selectedSite ? "Visa alla avtal" : "Visa alla anläggningar"}
          </Link>
        ) : null}
      </section>

      {withdrawal ? (
        <p
          role={withdrawal.tone === "error" ? "alert" : "status"}
          className={`rounded-2xl border p-4 text-sm leading-6 ${withdrawal.tone === "error" ? "border-red-200 bg-red-50 text-red-900" : withdrawal.tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}
        >
          {withdrawal.message}
        </p>
      ) : null}

      <section className="space-y-4">
        {noticeDates === null ? (
          <p role="status" className="text-sm text-slate-600">Uppsägningsuppgifterna kunde inte hämtas. Försök igen.</p>
        ) : null}
        {deliveryEnds === null ? (
          <p role="status" className="text-sm text-slate-600">Verifierade leveransslut kunde inte hämtas. Försök igen.</p>
        ) : null}
        {cards.map(({ contract, customerName, canRequest, site, notice, rolling, bindingEndsOn }) => (
          <article
            key={contract.id}
            className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-950">
                  {contract.contract_name ?? "Elavtal"}
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {portalContractTypeLabel(contract.contract_type)}
                  {rolling ? " · Tillsvidare" : null} · Start{" "}
                  {resolveContractStartDate(contract, "planning") ?? "—"}
                  {contract.ends_at ? <> · Avtalat slut {contractCalendarDate(contract.ends_at) ?? "—"}</> : null}
                </p>
                {notice ? (
                  <div className="mt-1 text-sm text-slate-600">
                    <p>Uppsägning mottagen {contractCalendarDate(notice.receivedOn) ?? "—"}</p>
                    {notice.plannedEndOn ? <p>Planerat avtalsavslut {contractCalendarDate(notice.plannedEndOn) ?? "—"}</p> : null}
                  </div>
                ) : null}
                {site ? (
                  <Link href={`/portal/anlaggningar?site_id=${encodeURIComponent(site.id)}`} prefetch={false} className="mt-2 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4">
                    {siteLabel(site)}
                  </Link>
                ) : null}
              </div>
              <ContractStatusBadge status={contract.status} />
            </div>

            {contract.withdrawal_deadline_at && !(context.withdrawalCustomerIds ?? context.requestResponseCustomerIds ?? []).includes(contract.customer_id) ? (
              <p className="mt-4 text-sm text-slate-600">
                Ångerrätt till och med {withdrawalLastDayForDisplay(contract.withdrawal_deadline_at) || "—"}. Bara kontots ägare kan ångra avtalet.
              </p>
            ) : null}
            {canRequest && (context.withdrawalCustomerIds ?? context.requestResponseCustomerIds ?? []).includes(contract.customer_id) ? (
              <form action={submitPortalWithdrawalAction} className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                <input type="hidden" name="contract_id" value={contract.id} />
                <span className="text-slate-600">
                  {customerName ? `${customerName}. ` : ""}
                  {contract.withdrawal_deadline_at
                    ? `Ångerrätt till och med ${withdrawalLastDayForDisplay(contract.withdrawal_deadline_at) || "—"}.`
                    : "Vi prövar din begäran manuellt."}
                  {" "}Du får ett kvitto här och via e-post om vi har din e-postadress.
                </span>
                <button type="submit" className="rounded-full border border-slate-900 px-4 py-2 font-semibold text-slate-900">
                  Bekräfta ånger
                </button>
              </form>
            ) : null}

            {deliveryEnds?.get(contract.id)?.map(delivery => (
              <dl key={delivery.period_id} className="mt-4 grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
                <div>
                  <dt>{delivery.supply_status === "ending" ? "Planerad sista leveransdag" : "Sista leveransdag"}</dt>
                  <dd className="font-semibold">{delivery.last_delivery_date}</dd>
                </div>
                <div>
                  <dt>Bekräftad stopptid (svensk tid)</dt>
                  <dd className="font-semibold">{stockholmStopTime.format(new Date(delivery.market_end_at))}</dd>
                </div>
              </dl>
            ))}

            <div className="mt-5 grid gap-3 text-sm text-slate-600 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                Månadsavgift:{" "}
                <strong>{formatSek(contract.monthly_fee_sek)}</strong>
              </div>
              <div>
                Fakturaavgift:{" "}
                <strong>{(contract.invoice_fee_sek ?? 0) > 0 && contract.energy_direction !== "production" ? "tas inte ut" : formatSek(contract.invoice_fee_sek)}</strong>
              </div>
              <div>
                Påslag på spotpris:{" "}
                <strong>{contract.spot_markup_ore_per_kwh == null ? "—" : `${contract.spot_markup_ore_per_kwh} öre/kWh exkl. moms`}</strong>
              </div>
              <div>
                Rörlig avgift:{" "}
                <strong>{contract.variable_fee_ore_per_kwh == null ? "—" : `${contract.variable_fee_ore_per_kwh} öre/kWh exkl. moms`}</strong>
              </div>
              <div>
                Fast pris:{" "}
                <strong>
                  {contract.fixed_price_ore_per_kwh ?? "—"} öre/kWh
                </strong>
              </div>
              <div>
                Startavgift: <strong>{formatSek(contract.start_fee_sek)}</strong>
              </div>
              <div>
                Administrationsavgift:{" "}
                <strong>{formatSek(contract.admin_fee_sek)}</strong>
              </div>
              <div>
                Brytavgift: <strong>{formatSek(contract.break_fee_sek)}</strong>
              </div>
              {!rolling ? (
                <div>
                  Bindningstid:{" "}
                  <strong>{contract.binding_months ?? "—"} mån</strong>
                  {bindingEndsOn ? <> · Bindning till <strong>{bindingEndsOn}</strong></> : null}
                </div>
              ) : null}
              <div>
                Uppsägningstid:{" "}
                <strong>
                  {noticePeriodText(contract) ?? "—"}
                </strong>
              </div>
            </div>
          </article>
        ))}

        {contracts.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            {invalidSite ? "Anläggningen kunde inte öppnas. Välj en anläggning från listan."
              : invalidCursor ? "Länken till äldre avtal är inte giltig."
              : !page ? "Avtalen kunde inte hämtas. Ladda om sidan för att försöka igen."
              : page.continued ? "Inga fler äldre avtal."
              : selectedSite ? "Inga avtal visas för den valda anläggningen."
                : "Inga avtal är kopplade till ditt kundkonto ännu. Har du nyss tecknat ett avtal kan det ta en liten stund innan det syns här."}
          </div>
        ) : null}
        {!invalidSite && (cursor !== undefined || page?.nextCursor) ? (
          <nav aria-label="Avtalssidor" className="flex flex-wrap gap-4 text-sm font-semibold text-emerald-800">
            {cursor !== undefined ? <Link href={pageHref()} prefetch={false} className="underline">Visa senaste avtal</Link> : null}
            {page?.nextCursor ? <Link href={pageHref(page.nextCursor)} prefetch={false} className="underline">Visa äldre avtal</Link> : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
