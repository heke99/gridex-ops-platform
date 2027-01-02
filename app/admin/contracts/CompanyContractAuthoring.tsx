import Link from "next/link";
import ContractOfferAdminForm from "@/components/admin/contracts/ContractOfferAdminForm";
import CustomerDisclosurePanel from "@/components/admin/customers/CustomerDisclosurePanel";
import { publishContractVersionAction } from "./actions";
import CompanyReadinessNotice, { COMPANY_READINESS_ID } from "@/components/admin/contracts/CompanyReadinessNotice";
import { readCompanyGoLiveGaps } from "@/lib/contracts/companyReadiness";
import { CONTRACT_LIFECYCLE_LABELS, contractLifecycleAllows } from "@/lib/contracts/lifecycle";
import { CONTRACT_ADMIN_VIEW_LABELS, type ContractAdminView } from "@/lib/contracts/adminDto";
import { listTenantContractProducts } from "@/lib/contracts/adminRepository";
import { getContractOfferById } from "@/lib/customer-contracts/db";
import type { ContractOfferRow } from "@/lib/customer-contracts/types";
import { tenantSelect } from "@/lib/supabase/tenantQuery";

const VIEWS: ContractAdminView[] = ["draft", "active", "paused", "closed"];
const LINK = "rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700";

function ActivateForm({ companyId, offer, blocked }: { companyId: string; offer: ContractOfferRow; blocked: boolean }) {
  // Ett låst avtal med senare startdatum syns inte i kundregistreringen förrän det tas i bruk.
  const waiting = offer.lifecycle_status === "published" && !offer.internally_sellable_now;
  if (!waiting && !contractLifecycleAllows(offer.lifecycle_status, "publish_version")) return null;
  return (
    <form action={publishContractVersionAction}>
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="id" value={offer.id} />
      <button disabled={blocked} aria-describedby={blocked ? COMPANY_READINESS_ID : undefined}
        className="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400">
        {offer.lifecycle_status === "paused" ? "Ta i bruk igen" : "Kontrollera och ta i bruk"}
      </button>
    </form>
  );
}

/**
 * Bolagets ägare och bolagsansvariga skapar bolagets egna avtal (ägarbeslut 2027-01-02).
 * Alla läsningar är avgränsade till det valda bolaget. Åtgärderna kontrollerar bolaget på nytt.
 */
export default async function CompanyContractAuthoring({
  companyId, editOfferId, zeroInvoiceFee, view, page, canEdit, canActivate,
}: {
  companyId: string;
  editOfferId?: string;
  zeroInvoiceFee: boolean;
  view: ContractAdminView;
  page: number;
  /** Ändra utkast och skapa ny version. */
  canEdit: boolean;
  canActivate: boolean;
}) {
  const [list, editOffer, portfolios, gaps] = await Promise.all([
    listTenantContractProducts({ companyId, view, page, pageSize: 25 }),
    editOfferId && canEdit ? getContractOfferById(editOfferId, companyId) : null,
    tenantSelect(companyId, "portfolios", "id,name,code").eq("status", "active").order("name", { ascending: true }),
    canActivate ? readCompanyGoLiveGaps(companyId, false) : [],
  ]);
  const blocked = Boolean(gaps?.length);
  if (portfolios.error) throw portfolios.error;
  const href = (target: ContractAdminView, targetPage = 1) => `/admin/contracts?view=${target}&page=${targetPage}#own-contracts`;

  return (
    <>
      <CompanyReadinessNotice gaps={gaps} />
      <CustomerDisclosurePanel
        id="create-contract"
        title={editOffer ? `Ändra ${editOffer.name}` : "Skapa avtal"}
        defaultOpen={Boolean(editOffer)}
        className="min-w-0 scroll-mt-24 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
      >
        <p className="mt-1 text-sm text-slate-700">
          Spara först avtalet som utkast. Ta det sedan i bruk, så går det att välja när du registrerar en kund.
          Ett avtal som redan är i bruk ändras inte. Du skapar en ny version i stället.
        </p>
        {editOfferId && canEdit && !editOffer ? (
          <p role="alert" className="mt-3 text-sm font-semibold text-red-800">Avtalet hittades inte i det valda bolaget.</p>
        ) : null}
        {editOffer && canActivate ? <div className="mt-4"><ActivateForm companyId={companyId} offer={editOffer} blocked={blocked} /></div> : null}
        <ContractOfferAdminForm
          key={`${companyId}:${editOffer?.id ?? "new"}:${zeroInvoiceFee ? "0" : ""}`}
          companyId={companyId}
          offer={editOffer}
          zeroInvoiceFee={zeroInvoiceFee}
          portfolios={(portfolios.data as unknown as Array<{ id: string; name: string; code: string }> | null) ?? []}
        />
      </CustomerDisclosurePanel>

      <section id="own-contracts" className="scroll-mt-24 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-black text-slate-950">Bolagets avtal</h2>
        <nav aria-label="Visa avtal" className="mt-3 flex flex-wrap gap-2">
          {VIEWS.map((item) => (
            <Link key={item} href={href(item)} aria-current={item === view ? "page" : undefined}
              className={`${LINK} ${item === view ? "bg-slate-950 text-white" : ""}`}>
              {item === "active" ? "I bruk" : CONTRACT_ADMIN_VIEW_LABELS[item]}
            </Link>
          ))}
        </nav>
        {list.rows.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">Det finns inga avtal att visa här.</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {list.rows.map((offer) => (
              <li key={offer.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 p-4">
                <div>
                  <strong className="text-sm text-slate-950">{offer.name}</strong>
                  <p className="mt-1 text-xs text-slate-600">
                    {offer.lifecycle_status === "published" ? (offer.internally_sellable_now ? "I bruk" : "Kontrollerat, inte i bruk") : CONTRACT_LIFECYCLE_LABELS[offer.lifecycle_status ?? "draft"]}
                    {offer.version_number ? ` · version ${offer.version_number}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canEdit && (contractLifecycleAllows(offer.lifecycle_status, "edit_draft") || contractLifecycleAllows(offer.lifecycle_status, "create_version")) ? (
                    <Link href={`/admin/contracts?edit_offer=${offer.id}&view=${view}&page=${page}#create-contract`} className={LINK}>
                      {contractLifecycleAllows(offer.lifecycle_status, "edit_draft") ? "Ändra utkast" : "Skapa ny version"}
                    </Link>
                  ) : null}
                  {canActivate ? <ActivateForm companyId={companyId} offer={offer} blocked={blocked} /> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {page > 1 || list.hasNext ? (
          <nav aria-label="Avtalssidor" className="mt-4 flex gap-4 text-sm">
            {page > 1 ? <Link href={href(view, page - 1)} className="underline">Föregående sida</Link> : null}
            {list.hasNext ? <Link href={href(view, page + 1)} className="underline">Nästa sida</Link> : null}
          </nav>
        ) : null}
      </section>
    </>
  );
}
