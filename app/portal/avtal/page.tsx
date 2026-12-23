import {
  formatStockholmTime,
  listPortalOpenWithdrawals,
  portalCustomerName,
  readPortalWithdrawalReceipt,
  type PortalWithdrawalOpenRequest,
  type ReceiptEmailState,
} from "@/lib/customer-legal/portalWithdrawal";
import { readWithdrawalLateNotice } from "@/lib/email/withdrawalLateNotice";
import { stockholmDateForInstant } from "@/lib/time/stockholm";
import { isUuid } from "@/lib/validation/uuid";
import Link from "next/link";
import { contractCommitment, isVariableOrSpotContractType } from "@/lib/customer-contracts/commitment";
import { renewingLastBindingDay } from "@/lib/customer-contracts/contractDocumentTerms";
import { contractNoticePeriod, noticePeriodLabel } from "@/lib/customer-contracts/contractTerm";
import { contractCalendarDate } from "@/lib/customer-contracts/operationalDates";
import { listPortalContractDeliveryEnds } from "@/lib/customer-portal/contractDeliveryEnds";
import { portalContractStatus, portalContractTypeLabel } from "@/lib/customer-portal/labels";
import {
  getCustomerPortalContext,
  getPortalSelectedSite,
  listPortalContractHistory,
  listPortalSites,
} from "@/lib/customer-portal/db";
import { listPortalContractNoticeDates } from "@/lib/customer-portal/contractNoticeDates";
import { listPortalContractsWithTerms } from "@/lib/customer-portal/signedContractDocument";
import { formatSek } from "@/lib/customer-portal/format";
import { PortalCursorError } from "@/lib/customer-portal/keysetPagination";
import type { CustomerPortalSiteRow } from "@/lib/customer-portal/types";
import { listPortalWithdrawalOffers } from "@/lib/customer-legal/withdrawalRequests";
import { resendPortalWithdrawalReceiptAction, submitPortalWithdrawalAction } from "./actions";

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

/** "30 dagar" or "1 mån", in the unit the contract states; "—" without a stated notice period. */
function portalNoticeText(contract: { notice_days?: number | null; notice_months: number | null }): string {
  const period = contractNoticePeriod({ noticeDays: contract.notice_days, noticeMonths: contract.notice_months });
  if (!period) return "—";
  return period.unit === "days" ? noticePeriodLabel(period) : `${period.months} mån`;
}

function siteLabel(site: CustomerPortalSiteRow) {
  return [site.street, site.postal_code, site.city].filter(Boolean).join(", ")
    || site.site_name || site.facility_id || "Anläggning";
}

type WithdrawalNotice = { tone: "success" | "warning" | "error"; message: string };

function receiptEmailText(state: ReceiptEmailState | null): string {
  if (state === "queued") return " Vi skickar också kvittot till din e-post.";
  if (state === "failed") return " Vi kunde inte skicka kvittot till din e-post just nu. Du kan be om det igen vid avtalet nedan.";
  if (state === "no_email") return " Vi har ingen e-postadress till dig, så spara kvittonumret.";
  return "";
}

/**
 * G2-ANGERFUNKTION: the outcome after the withdrawal action. A receipt is shown
 * only when it is stored for this customer; the URL alone never proves one.
 */
/**
 * A late attempt is refused only when the right is shown to have ended (lag
 * 2005:59 2 kap. 12 §). The page says an e-mail
 * with the customer service contact was sent only when that e-mail is stored
 * for one of the customer's own customers, this contract and this day.
 */
async function lateWithdrawalNotice(
  context: Awaited<ReturnType<typeof getCustomerPortalContext>>,
  contractId: string | string[] | undefined,
  day: string | string[] | undefined,
): Promise<WithdrawalNotice> {
  const passed = "Rätten att ångra avtalet har upphört, så din ånger har inte registrerats.";
  let stored: Awaited<ReturnType<typeof readWithdrawalLateNotice>> = null;
  if (typeof contractId === "string" && isUuid(contractId) && typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    stored = await readWithdrawalLateNotice({
      companyId: context.companyId, customerIds: context.requestResponseCustomerIds ?? [], contractId, attemptDay: day,
    }).catch(() => null);
  }
  const lastDay = stored?.lastWithdrawalDay
    ? `Rätten att ångra avtalet gällde till och med ${stored.lastWithdrawalDay}, så din ånger har inte registrerats.`
    : passed;
  if (stored?.state === "sent") {
    return { tone: "warning", message: `${lastDay} Vi har skickat ett mejl till dig med kundtjänstens kontaktuppgifter. Kontakta kundtjänst om du vill avsluta avtalet eller har frågor.` };
  }
  return { tone: "warning", message: `${lastDay} Kontakta kundtjänst om du vill avsluta avtalet eller har frågor.` };
}

async function withdrawalNotice(
  context: Awaited<ReturnType<typeof getCustomerPortalContext>>,
  outcome: string | string[] | undefined,
  receipt: string | string[] | undefined,
  late: { contractId: string | string[] | undefined; day: string | string[] | undefined },
): Promise<WithdrawalNotice | null> {
  if (outcome === "forsent") return lateWithdrawalNotice(context, late.contractId, late.day);
  if (outcome === "fel") {
    return { tone: "error", message: "Vi kunde inte registrera din begäran om att ångra avtalet. Försök igen eller kontakta kundtjänst." };
  }
  if (outcome === "bekrafta") {
    return { tone: "error", message: "Kryssa i rutan för att bekräfta att du vill ångra avtalet." };
  }
  if (outcome === "saknas") {
    return { tone: "warning", message: "Det här avtalet kan inte ångras här. Kontakta kundtjänst om du har frågor." };
  }
  if (outcome === "avslutat") {
    return { tone: "warning", message: "Avtalet är redan avslutat, så det finns inget att ångra. Kontakta kundtjänst om du har frågor." };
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
  const receiptText = ` Ditt kvittonummer är ${stored.reference}. Spara det om du behöver kontakta oss.`
    + (stored.receivedAt ? ` Vi tog emot den ${formatStockholmTime(stored.receivedAt)}.` : "")
    + receiptEmailText(stored.receiptEmail);
  if (stored.withinDeadline === true) {
    return { tone: "success", message: `Vi har tagit emot din begäran om att ångra avtalet.${receiptText}` };
  }
  if (stored.withinDeadline === null) {
    return {
      tone: "success",
      message: `Vi har tagit emot din begäran om att ångra avtalet.${receiptText} Vi går igenom den och kontaktar dig om vad som gäller.`,
    };
  }
  return {
    tone: "warning",
    message: `Vi har tagit emot din begäran, men den kom in efter sista dagen för att ångra avtalet. Vi kontaktar dig om vad som gäller.${receiptText}`,
  };
}

const fieldClass = "grid gap-1 sm:grid-cols-[10rem_1fr]";

/**
 * AVT-046: the withdrawal function on a contract. The owner sees who and what
 * the withdrawal is about and where the receipt goes, and confirms explicitly.
 * An open request shows its receipt instead of a new form.
 */
function WithdrawalSection({ contract, lastDay, review, owner, customerName, customerEmail, siteText, open }: {
  contract: { id: string; contract_name: string | null; signed_at: string | null };
  lastDay: string | null;
  /** After the ordinary period, without proof that the right has ended: staff assess it. */
  review: boolean;
  owner: boolean;
  customerName: string | null;
  customerEmail: string | null;
  siteText: string | null;
  open: PortalWithdrawalOpenRequest | null;
}) {
  const period = review
    ? `${lastDay ? `Den ordinarie ångerfristen gällde till och med ${lastDay}. ` : ""}Har du inte fått fullständig information om ångerrätten kan du ha rätt att ångra avtalet även senare. Skicka din ånger, så går vi igenom den och kontaktar dig.`
    : lastDay
    ? `Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med ${lastDay}.`
    : "Du kan ångra avtalet inom 14 dagar från att du tecknade det.";
  if (!owner) {
    return <p className="mt-4 text-sm text-slate-600">{period} Bara kontots ägare kan ångra avtalet.</p>;
  }
  if (open) {
    return (
      <div className="mt-4 space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        <p>
          Du har ångrat avtalet. Vi tog emot det {open.receivedAt ? formatStockholmTime(open.receivedAt) : open.receivedOn}. Ditt kvittonummer är {open.reference}.
        </p>
        {open.receiptEmail === "failed" ? (
          <form action={resendPortalWithdrawalReceiptAction}>
            <input type="hidden" name="contract_id" value={contract.id} />
            <button type="submit" className="rounded-full border border-slate-900 px-4 py-2 font-semibold text-slate-900">
              Skicka kvittot igen
            </button>
          </form>
        ) : null}
      </div>
    );
  }
  const signedOn = contract.signed_at ? stockholmDateForInstant(contract.signed_at) : null;
  return (
    <details className="mt-4 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700">
      <summary className="cursor-pointer font-semibold text-slate-900">{period} Ångra avtalet här</summary>
      <form action={submitPortalWithdrawalAction} className="mt-4 space-y-4">
        <input type="hidden" name="contract_id" value={contract.id} />
        <dl className="space-y-2">
          <div className={fieldClass}><dt className="text-slate-500">Namn</dt><dd className="font-semibold">{customerName ?? "—"}</dd></div>
          <div className={fieldClass}><dt className="text-slate-500">Avtal</dt><dd className="font-semibold">{contract.contract_name ?? "Elavtal"}</dd></div>
          {siteText ? <div className={fieldClass}><dt className="text-slate-500">Anläggning</dt><dd className="font-semibold">{siteText}</dd></div> : null}
          {signedOn ? <div className={fieldClass}><dt className="text-slate-500">Tecknat</dt><dd className="font-semibold">{signedOn}</dd></div> : null}
          <div className={fieldClass}>
            <dt className="text-slate-500">Kvittot skickas till</dt>
            <dd className="font-semibold">{customerEmail ?? "Vi har ingen e-postadress till dig. Du får kvittot här på sidan."}</dd>
          </div>
        </dl>
        <p className="text-slate-600">Stämmer inte uppgifterna? Kontakta kundtjänst innan du skickar.</p>
        <label className="flex items-center gap-2 font-semibold text-slate-900">
          <input type="checkbox" name="confirm" value="ja" required />
          Jag vill ångra avtalet
        </label>
        <button type="submit" className="rounded-full border border-slate-900 px-4 py-2 font-semibold text-slate-900">
          Bekräfta ånger
        </button>
      </form>
    </details>
  );
}

export default async function PortalContractsPage({
  searchParams,
}: {
  searchParams?: Promise<{
    site_id?: string | string[]; cursor?: string | string[]; anger?: string | string[]; kvitto?: string | string[];
    avtal?: string | string[]; dag?: string | string[];
  }>;
} = {}) {
  const context = await getCustomerPortalContext();
  const { site_id: selection, cursor, anger, kvitto, avtal, dag } = await searchParams ?? {};
  const withdrawal = await withdrawalNotice(context, anger, kvitto, { contractId: avtal, day: dag });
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
  const [contractsWithTerms, noticeDates, deliveryEnds, sites] = await Promise.all([
    listPortalContractsWithTerms(context, contracts.map((contract) => contract.id)).catch(() => null),
    listPortalContractNoticeDates(context, contracts).catch(() => null),
    listPortalContractDeliveryEnds(context, contracts).catch(() => null),
    selectedSite ? [selectedSite] : listPortalSites(
      context,
      Array.from(new Set(contracts.flatMap((contract) => contract.site_id ? [contract.site_id] : []))),
    ),
  ]);
  const siteById = new Map(sites.map((site) => [site.id, site]));
  const ownerIds = context.requestResponseCustomerIds ?? [];
  const customerById = new Map((context.customers ?? []).map((customer) => [customer.id, customer]));
  const today = stockholmDateForInstant(new Date());
  // AVT-031: the same shifted last day as the receipt, PDF and e-mails; only
  // consumers and sole traders have the right (owner decision 2026-12-19).
  const withdrawalWindows = await listPortalWithdrawalOffers({
    companyId: context.companyId, customerIds: context.customerIds ?? [], knownCustomers: context.customers ?? [], contracts, today,
  }).catch(() => null);
  const cards = contracts.map((contract) => {
    const site = contract.site_id ? siteById.get(contract.site_id) : undefined;
    const rolling = isVariableOrSpotContractType(contract.contract_type) && (contract.binding_months ?? 0) <= 0;
    const customer = customerById.get(contract.customer_id) ?? null;
    const bindingEndsOn = rolling ? null : contractCommitment(contract).bindingEndsOn;
    return {
      contract, site: site?.customer_id === contract.customer_id ? site : null, notice: noticeDates?.get(contract.id), rolling,
      bindingEndsOn, lastBoundDay: renewingLastBindingDay(contract, bindingEndsOn),
      withdrawal: withdrawalWindows?.get(contract.id) ?? null,
      owner: ownerIds.includes(contract.customer_id),
      customer,
    };
  });
  const withdrawalContractIds = cards.flatMap((card) => card.withdrawal && card.owner ? [card.contract.id] : []);
  let openWithdrawals: Map<string, PortalWithdrawalOpenRequest> | null = new Map();
  if (withdrawalContractIds.length) {
    openWithdrawals = await listPortalOpenWithdrawals({ companyId: context.companyId, customerIds: ownerIds, contractIds: withdrawalContractIds })
      .catch(() => null);
  }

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
        {withdrawalWindows === null ? (
          <p role="status" className="text-sm text-slate-600">Uppgifterna om ångerrätt kunde inte hämtas. Försök igen.</p>
        ) : null}
        {noticeDates === null ? (
          <p role="status" className="text-sm text-slate-600">Uppsägningsuppgifterna kunde inte hämtas. Försök igen.</p>
        ) : null}
        {deliveryEnds === null ? (
          <p role="status" className="text-sm text-slate-600">Verifierade leveransslut kunde inte hämtas. Försök igen.</p>
        ) : null}
        {cards.map(({ contract, site, notice, rolling, bindingEndsOn, lastBoundDay, withdrawal: right, owner, customer }) => (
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
                  {contractCalendarDate(contract.starts_at) ?? "—"}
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

            {/* QB23: the archived signed contract, ended contracts included. The route
                serves only the customer's own contract in this company after the hash
                check, and says so in Swedish when no archive exists. */}
            {contract.signed_at ? (
              <a
                href={`/portal/avtal/${encodeURIComponent(contract.id)}/pdf`}
                download
                className="mt-3 inline-block text-sm font-semibold text-emerald-800 underline underline-offset-4"
              >
                Ladda ner avtal (PDF)
              </a>
            ) : null}
            {contract.signed_at && (contractsWithTerms === null || contractsWithTerms.has(contract.id)) ? (
              <a
                href={`/portal/avtal/${encodeURIComponent(contract.id)}/villkor`}
                download
                className="mt-3 block text-sm font-semibold text-emerald-800 underline underline-offset-4"
              >
                Ladda ner villkoren (PDF)
              </a>
            ) : null}

            <Link
              href={`/portal/avtal/${encodeURIComponent(contract.id)}/sammanfattning`}
              prefetch={false}
              className="mt-3 block text-sm font-semibold text-emerald-800 underline underline-offset-4"
            >
              Sammanfattning av avtalet
            </Link>

            {right ? (
              <WithdrawalSection
                contract={contract}
                lastDay={right.lastDay}
                review={right.review}
                owner={owner}
                customerName={portalCustomerName(customer)}
                customerEmail={customer?.email?.trim() || null}
                siteText={site ? siteLabel(site) : null}
                open={openWithdrawals?.get(contract.id) ?? null}
              />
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

            <p className="mt-5 text-xs text-slate-500">
              Beloppen här visas exklusive moms.{customer?.customer_type === "private" ? " Priserna inklusive moms finns i sammanfattningen av avtalet." : null}
            </p>
            <div className="mt-2 grid gap-3 text-sm text-slate-600 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                Månadsavgift:{" "}
                <strong>{formatSek(contract.monthly_fee_sek)}</strong>
              </div>
              {/* AVT-038: a contract can have both a spot markup and a variable fee; both are charged. */}
              {contract.spot_markup_ore_per_kwh != null || contract.variable_fee_ore_per_kwh == null ? (
                <div>
                  Påslag:{" "}
                  <strong>{contract.spot_markup_ore_per_kwh ?? "—"} öre/kWh</strong>
                </div>
              ) : null}
              {contract.variable_fee_ore_per_kwh != null ? (
                <div>
                  Rörlig avgift:{" "}
                  <strong>{contract.variable_fee_ore_per_kwh} öre/kWh</strong>
                </div>
              ) : null}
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
                  {lastBoundDay
                    ? <> · Bindning till och med <strong>{lastBoundDay}</strong></>
                    : bindingEndsOn ? <> · Bindning till <strong>{bindingEndsOn}</strong></> : null}
                </div>
              ) : null}
              <div>
                Uppsägningstid:{" "}
                <strong>
                  {portalNoticeText(contract)}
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
