import { mapSettledWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { noticePeriodText } from "@/lib/customer-contracts/noticePeriod";
import { formatSwedishTime } from "@/lib/time/swedishTime"
import { readContractRegisterPage } from "@/lib/customer-contracts/register";
import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { requireAdminPageAccess } from "@/lib/admin/guards";
import {
  getContractOfferById,
  getPreviousContractOfferVersion,
} from "@/lib/customer-contracts/db";
import {
  cleanupUnusedContractDraftsAction,
  closeContractOfferAction,
  copyContractOfferAction,
  publishContractVersionAction,
  updateTenantContractChannelAction,
} from "./actions";
import { listPlatformCompanies } from "@/lib/tenant/scope";
import { resolveAdminSelectedCompanyReadScope } from "@/lib/tenant/adminScope";
import type {
  ContractChannelReadiness,
  ContractChannelStatus,
  ContractOfferRow,
  CustomerContractRow,
} from "@/lib/customer-contracts/types";
import {
  getTenantLegalProfile,
  listCanonicalContractCatalog,
  listPublicationReadiness,
  listTenantLegalOverrides,
} from "@/lib/contracts/canonical";
import { legalProfileMissingFieldDetail } from "@/lib/tenant/companyLegalProfile";
import {
  LEGAL_PROFILE_HEADING,
  LEGAL_PROFILE_REVIEW_LABEL,
  legalProfileState,
} from "@/lib/tenant/legalProfileStatus";
import {
  CUSTOMER_DETAIL_PAGE_READ,
  getAdminPageRequirement,
  hasPermissionRequirement,
} from "@/lib/admin/accessModel";
import { contractFormAdvice } from "@/lib/admin/formAdvice";
import CompanyReadinessNotice, { COMPANY_READINESS_ID } from "@/components/admin/contracts/CompanyReadinessNotice";
import { readCompanyGoLiveGaps } from "@/lib/contracts/companyReadiness";
import { contractBlockerMessage } from "@/lib/contracts/lifecycleErrors";
import { toSafeContractError } from "@/lib/errors/safeActionErrors";
import { OFFER_INVOICE_FEE_MESSAGE, offerHasInvoiceFee, zeroInvoiceFeeVersionHref } from "@/lib/customer-contracts/invoiceFeeRule";
import ContractOfferAdminForm from "@/components/admin/contracts/ContractOfferAdminForm";
import CustomerDisclosurePanel from "@/components/admin/customers/CustomerDisclosurePanel";
import ContractDeleteControl from "@/components/admin/contracts/ContractDeleteControl";
import ContractChannelControl from "@/components/admin/contracts/ContractChannelControl";
import { contractLifecycleAllows } from "@/lib/contracts/lifecycle";
import {
  listTenantContractProducts,
  previewContractDelete,
} from "@/lib/contracts/adminRepository";
import {
  CONTRACT_ADMIN_VIEW_LABELS,
  parseContractAdminView,
  type ContractAdminView,
} from "@/lib/contracts/adminDto";
import { formatStatusLabel } from '@/lib/ui/format'
import { canPresentAdminAction, canPresentOperationalAction } from "@/lib/admin/actionPresentation";
import { hasDelegatableContractRole } from "@/lib/contracts/permissions";
import CompanyContractAuthoring from "./CompanyContractAuthoring";

export const dynamic = "force-dynamic";

type ContractDiagnosticBlocker = {
  code?: string;
  field?: string;
  message?: string;
  resource_type?: string;
  count?: number;
  reason?: string;
};

function diagnosticBlockers(
  value: Record<string, unknown> | null | undefined,
): ContractDiagnosticBlocker[] {
  if (!value) return [];

  const objectItems = (candidate: unknown): ContractDiagnosticBlocker[] =>
    Array.isArray(candidate)
      ? candidate.filter(
          (item): item is ContractDiagnosticBlocker =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        )
      : [];

  const direct = objectItems(value.blockers);
  if (direct.length > 0) return direct;

  // Legacy readiness returned string codes in blockers and structured objects
  // in blocker_details. Never stop at an empty object-filtered blockers array.
  const detailed = objectItems(value.blocker_details);
  if (detailed.length > 0) return detailed;

  const readiness = value.readiness;
  if (readiness && typeof readiness === "object" && !Array.isArray(readiness)) {
    const nested = readiness as Record<string, unknown>;
    const nestedDirect = objectItems(nested.blockers);
    if (nestedDirect.length > 0) return nestedDirect;
    return objectItems(nested.blocker_details);
  }

  return [];
}

type ForeignKeyBlocker = {
  constraint?: string;
  relation?: string;
  referenced_columns?: string[];
  rows?: number;
};

function diagnosticObject(
  value: Record<string, unknown> | null | undefined,
  key: string,
): Record<string, unknown> | null {
  const nested = value?.[key];
  return nested && typeof nested === "object" && !Array.isArray(nested)
    ? (nested as Record<string, unknown>)
    : null;
}

function foreignKeyBlockers(
  value: Record<string, unknown> | null | undefined,
): ForeignKeyBlocker[] {
  const foreign_key_blockers = diagnosticObject(value, "foreign_key_blockers");
  const items = foreign_key_blockers?.items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is ForeignKeyBlocker =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
}

type TenantCustomerSummary = {
  id: string;
  customer_number: string | null;
  full_name: string | null;
  company_name: string | null;
  email: string | null;
};

function customerDisplayName(
  customer: TenantCustomerSummary | undefined,
): string {
  return (
    customer?.full_name?.trim() ||
    customer?.company_name?.trim() ||
    customer?.email?.trim() ||
    "Kund"
  );
}

function tenantContractStatusLabel(status: string): string {
  switch (status) {
    case "draft":
      return "Utkast";
    case "pending_signature":
      return "Väntar signering";
    case "signature_failed":
      return "Signering misslyckades";
    case "signed":
      return "Signerat";
    case "active":
      return "Aktivt";
    case "terminated":
      return "Avslutat";
    case "cancelled":
      return "Makulerat";
    case "expired":
      return "Utgånget";
    default:
      return status;
  }
}

const TENANT_CONTRACT_STATUSES = ["draft", "pending_signature", "signature_failed", "signed", "active", "terminated", "cancelled", "expired"] as const;
const TENANT_CONTRACT_PAGE_SIZE = 50;

type TenantContractRegisterQuery = { q: string; status: string | null; page: number };

// OPS-1711-07: search text is used inside a PostgREST or() filter; keep it to plain characters.
function tenantContractSearchText(value: string | undefined): string {
  return (value ?? "").replace(/[^\p{L}\p{N}@ ._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

function parseTenantContractRegisterQuery(params: ContractsSearchParams): TenantContractRegisterQuery {
  const status = firstSearchValue(params.contract_status);
  const page = Number(firstSearchValue(params.contract_page) ?? "1");
  return {
    q: tenantContractSearchText(firstSearchValue(params.contract_q)),
    status: status && (TENANT_CONTRACT_STATUSES as readonly string[]).includes(status) ? status : null,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

function tenantContractRegisterHref(query: TenantContractRegisterQuery, page: number): string {
  const search = new URLSearchParams();
  if (query.q) search.set("contract_q", query.q);
  if (query.status) search.set("contract_status", query.status);
  search.set("contract_page", String(page));
  return `/admin/contracts?${search.toString()}#customer-contracts`;
}

type TenantChannelStatus = "active" | "paused" | "ended";

async function TenantCustomerContracts({
  companyId,
  companyName,
  userEmail,
  register,
  actionSuccess,
  actionError,
  permissions,
  roles = [],
  isPlatformAdmin,
  authoring,
}: {
  companyId: string;
  companyName: string | null;
  userEmail: string | null;
  register: TenantContractRegisterQuery;
  actionSuccess?: string;
  actionError?: string;
  permissions: string[];
  roles?: string[];
  isPlatformAdmin: boolean;
  authoring: { editOfferId?: string; zeroInvoiceFee: boolean; view: ContractAdminView; page: number };
}) {
  // OPS-1711-09: offer a link only when its target page admits the reader, and
  // label it after read or edit rights on that page.
  const canOpenCustomer =
    isPlatformAdmin || hasPermissionRequirement(permissions, CUSTOMER_DETAIL_PAGE_READ);
  const canReadCompanySettings =
    isPlatformAdmin ||
    hasPermissionRequirement(permissions, getAdminPageRequirement("company.settings"));
  const canEditCompanySettings =
    isPlatformAdmin ||
    permissions.some((permission) => permission === "tenants.invite" || permission === "users.write");
  const supabase = await createSupabaseServerClient();
  // OPS-1711-08: offer only the channel transitions this user may perform for this company.
  const hasContractChannelRole = isPlatformAdmin || hasDelegatableContractRole(roles);
  const [catalog, legalProfile, legalOverrides, readiness, contractResult, canPauseChannel, canActivateInternal, canActivateWebsite, canCreateContract] =
    await Promise.all([
      listCanonicalContractCatalog(companyId),
      getTenantLegalProfile(companyId),
      listTenantLegalOverrides(companyId),
      listPublicationReadiness(companyId),
      readContractRegisterPage<CustomerContractRow>(supabase, {
        companyId, search: register.q, status: register.status, page: register.page, pageSize: TENANT_CONTRACT_PAGE_SIZE,
      }),
      // updateTenantContractChannelAction requires a pricing/contract manager role and the exact channel permission.
      hasContractChannelRole ? canPresentAdminAction(["contracts.pause"]) : false,
      hasContractChannelRole ? canPresentOperationalAction({ allOf: ["contracts.publish.internal", "pricing.publish"] }, companyId) : false,
      hasContractChannelRole ? canPresentOperationalAction({ allOf: ["contracts.publish.website", "pricing.publish"] }, companyId) : false,
      // Samma roll, rättigheter och bolagsläge som när avtalet sparas.
      hasContractChannelRole ? canPresentOperationalAction({ allOf: ["contracts.create", "pricing.write"] }, companyId) : false,
    ]);
  const contracts = contractResult.rows;
  const contractTotal = contractResult.total;
  const offset = (register.page - 1) * TENANT_CONTRACT_PAGE_SIZE;
  const allowedChannelStatuses = (channel: string): Set<TenantChannelStatus> => new Set<TenantChannelStatus>([
    ...((channel === "website" ? canActivateWebsite : canActivateInternal) ? (["active"] as const) : []),
    ...(canPauseChannel ? (["paused", "ended"] as const) : []),
  ]);
  const customerIds = Array.from(
    new Set(contracts.map((contract) => contract.customer_id).filter(Boolean)),
  );
  const customersById = new Map<string, TenantCustomerSummary>();
  if (customerIds.length > 0) {
    const { data, error } = await supabase
      .from("customers")
      .select("id,customer_number,full_name,company_name,email")
      .eq("company_id", companyId)
      .in("id", customerIds);
    if (error) throw error;
    for (const customer of (data ?? []) as TenantCustomerSummary[])
      customersById.set(customer.id, customer);
  }
  const readinessByAssignment = new Map(
    (readiness as Array<Record<string, unknown>>).map((row) => [
      String(row.assignment_id),
      row,
    ]),
  );

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Avtal, juridik och kundavtal"
        subtitle={`Samma låsta avtalsversion används internt, på hemsidan och när kunden tecknar hos ${companyName ?? "det valda bolaget"}.`}
        userEmail={userEmail}
      />
      <div className="space-y-4 p-4 sm:p-6">
        {/* OPS-1711-13: the channel action reports both outcomes back to this view. */}
        <ActionBanner success={actionSuccess} error={actionError} />
        <Link href="/admin/contracts/grid-owners" className="inline-block text-emerald-800 underline">Nätägaravtal och ombud</Link>
        {canCreateContract ? (
          <CompanyContractAuthoring
            companyId={companyId}
            {...authoring}
            canEdit={hasPermissionRequirement(permissions, { allOf: ["contracts.edit_draft", "contracts.create_version"] })}
            canActivate={hasPermissionRequirement(permissions, { allOf: ["contracts.publish", "pricing.publish"] })}
          />
        ) : null}
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
            Avtalsutbud
          </p>
          <h2 className="mt-2 text-xl font-black text-slate-950">
            Tilldelade avtalsversioner
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            {canPauseChannel || canActivateInternal || canActivateWebsite
              ? "Här väljer du i vilka säljkanaler avtalen erbjuds och under vilken period."
              : "Här ser du vilka avtalsversioner bolaget har."}{" "}
            {canCreateContract
              ? "Bolagets egna avtal och priser ändrar du under Bolagets avtal. Lagkrav och juridiska texter sätts av Gridex."
              : "Pris, lagkrav och avtalsversion sätts av Gridex."}
          </p>
          <div className="mt-6 grid gap-4">
            {catalog.length === 0 ? (
              <p className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">
                Inga avtalsversioner har tilldelats bolaget.
              </p>
            ) : (
              catalog.map((item) => {
                const website = item.channels.find(
                  (channel) => channel.channel === "website",
                );
                const internal = item.channels.find(
                  (channel) => channel.channel === "internal",
                );
                const ready = readinessByAssignment.get(item.assignment_id);
                const blockers = Array.isArray(ready?.blockers)
                  ? (ready?.blockers as string[])
                  : [];
                return (
                  <article
                    key={item.assignment_id}
                    className="rounded-3xl border border-slate-200 p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h3 className="text-lg font-bold text-slate-950">
                          {item.product_name}
                        </h3>
                        <p className="mt-1 text-sm text-slate-600">
                          Version {item.version_number} ·{" "}
                          {typeLabel(item.contract_type)} · {customerTypeLabel(item.customer_type)}{" "}
                          · juridik: {legalModeLabel(item.legal_mode)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${blockers.length === 0 ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}
                      >
                        {blockers.length === 0
                          ? "Publiceringsklar"
                          : `${blockers.length} blockerare`}
                      </span>
                    </div>
                    {blockers.length > 0 ? (
                      <p className="mt-3 text-xs text-amber-800">
                        {[...new Set(blockers.map(publicationBlockerLabel))].join(" · ")}
                      </p>
                    ) : null}
                    {item.relation_status !== "ok" ? (
                      <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">
                        Avtalet kan inte publiceras. Be en administratör koppla det till rätt avtalsmall.
                      </p>
                    ) : null}
                    <p className="mt-3 text-xs text-slate-600">Internt: {formatStatusLabel(internal?.status ?? "paused")} · Hemsida: {formatStatusLabel(website?.status ?? "paused")}</p>
                    {[allowedChannelStatuses("internal"), allowedChannelStatuses("website")].every((allowed) => allowed.size === 0) ? null : (
                    <details className="mt-3 rounded-xl border border-slate-200 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Hantera försäljningskanaler</summary>
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      {[
                        {
                          channel: "internal",
                          row: internal,
                          allowed: item.internal_sales_allowed,
                          label: "Intern försäljning",
                        },
                        {
                          channel: "website",
                          row: website,
                          allowed: item.website_publication_allowed,
                          label: "Hemsida",
                        },
                      ].filter((entry) => entry.allowed && allowedChannelStatuses(entry.channel).size > 0).map((entry) => (
                        <form
                          key={entry.channel}
                          action={updateTenantContractChannelAction}
                          className="rounded-2xl bg-slate-50 p-4"
                        >
                          <input
                            type="hidden"
                            name="company_id"
                            value={companyId}
                          />
                          <input
                            type="hidden"
                            name="assignment_id"
                            value={item.assignment_id}
                          />
                          <input
                            type="hidden"
                            name="channel"
                            value={entry.channel}
                          />
                          <div className="flex items-center justify-between gap-3">
                            <strong className="text-sm text-slate-900">
                              {entry.label}
                            </strong>
                            <select
                              name="status"
                              aria-label={`${entry.label}: status`}
                              defaultValue={entry.row?.status ?? "paused"}
                              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                            >
                              {([["active", "Aktiv"], ["paused", "Pausad"], ["ended", "Avslutad"]] as const).map(([value, label]) => (
                                <option key={value} value={value} disabled={!allowedChannelStatuses(entry.channel).has(value)}>{label}</option>
                              ))}
                            </select>
                          </div>
                          <p className="mt-3 text-xs leading-5 text-slate-600">
                            Kanalens giltighet följer den låsta avtalsversionens datum. Aktiv status publicerar avtalet i kanalen; pausad eller avslutad status tar bara bort det från denna kanal.
                          </p>
                          <button
                            className="mt-3 rounded-xl bg-slate-950 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Spara kanal
                          </button>
                        </form>
                      ))}
                    </div>
                    </details>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>

        <section className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-600">
              Juridikprofil · endast läsning
            </p>
            <h2 className="mt-2 text-xl font-black text-slate-950">
              {LEGAL_PROFILE_HEADING[legalProfileState(legalProfile)]}
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Bolagets juridiska profil genereras från bolagsuppgifterna i bolagsinställningar.
              Avtalssidan har ingen separat skrivväg.
            </p>
            <div className="mt-4 grid gap-2 text-sm text-slate-700">
              <p>
                <strong>Status:</strong>{" "}
                {LEGAL_PROFILE_HEADING[legalProfileState(legalProfile)]}
              </p>
              <p>
                <strong>Granskning krävs:</strong>{" "}
                {LEGAL_PROFILE_REVIEW_LABEL[legalProfileState(legalProfile)]}
              </p>
              <p>
                <strong>Senast synkroniserad:</strong>{" "}
                {legalProfile?.last_synced_at
                  ? formatSwedishTime(legalProfile.last_synced_at)
                  : legalProfile?.updated_at
                    ? formatSwedishTime(legalProfile.updated_at)
                    : "–"}
              </p>
              <p>
                <strong>Tvistlösning:</strong> Gridex standardvillkor
              </p>
            </div>
            {(legalProfile?.missing_fields ?? []).length > 0 ? (
              <div className="mt-4 space-y-2">
                {(legalProfile?.missing_fields ?? []).map((code) => {
                  const detail = legalProfileMissingFieldDetail(
                    companyId,
                    code,
                  );
                  return (
                    <p
                      key={code}
                      className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900"
                    >
                      <strong>{detail.label}:</strong> {detail.message}
                    </p>
                  );
                })}
              </div>
            ) : null}
            {canReadCompanySettings ? (
              <Link
                href="/admin/company-settings#company-profile"
                className="mt-5 inline-flex rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800"
              >
                {canEditCompanySettings ? "Redigera bolagsuppgifter" : "Visa bolagsuppgifter"}
              </Link>
            ) : (
              <p className="mt-5 text-sm text-slate-600">
                Bolagsuppgifterna hanteras av den som har behörighet till bolagsinställningar.
              </p>
            )}
          </section>
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black text-slate-950">
              Egna juridiska tillägg
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Endast godkända och versionslåsta tillägg kan ingå i ett
              publicerat juridikpaket.
            </p>
            <div className="mt-5 space-y-3">
              {legalOverrides.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
                  Inga egna tillägg har skickats in.
                </p>
              ) : (
                legalOverrides.map(
                  (row: {
                    id: string;
                    title: string;
                    module_key: string;
                    legal_mode: string;
                    status: string;
                    review_notes?: string | null;
                  }) => (
                    <div
                      key={row.id}
                      className="rounded-2xl border border-slate-200 p-4"
                    >
                      <strong className="text-sm text-slate-900">
                        {row.title}
                      </strong>
                      <p className="mt-1 text-xs text-slate-600">
                        {legalModeLabel(row.legal_mode)} · {formatStatusLabel(row.status)}
                      </p>
                      {row.review_notes ? (
                        <p className="mt-2 text-xs text-slate-700">
                          {row.review_notes}
                        </p>
                      ) : null}
                    </div>
                  ),
                )
              )}
            </div>
          </section>
        </section>

        <section id="customer-contracts" className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-semibold text-slate-950">
              Kundavtal
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {register.status
                ? `Avtal med status ${tenantContractStatusLabel(register.status)}, nyast först.`
                : "Avtal i alla statusar (även utkast och avslutade), nyast först."}{" "}
              Signerade avtal är låsta och visas separat från avtalsutbudet.
            </p>
            <form method="get" action="/admin/contracts" className="mt-4 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm font-medium text-slate-700">
                Sök kund, kundnummer eller avtal
                <input name="contract_q" defaultValue={register.q} maxLength={100} className="h-10 rounded-xl border border-slate-300 px-3 text-sm" />
              </label>
              <label className="grid gap-1 text-sm font-medium text-slate-700">
                Status
                <select name="contract_status" defaultValue={register.status ?? ""} className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm">
                  <option value="">Alla statusar</option>
                  {TENANT_CONTRACT_STATUSES.map((status) => (
                    <option key={status} value={status}>{tenantContractStatusLabel(status)}</option>
                  ))}
                </select>
              </label>
              <button className="h-10 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800">Visa</button>
            </form>
            <p className="mt-3 text-sm text-slate-700" role="status">
              {contractTotal === null
                ? "Totalt antal avtal kunde inte räknas."
                : contractTotal === 0
                  ? "Inga avtal matchar urvalet."
                  : `Visar ${Math.min(offset + 1, contractTotal)}–${Math.min(offset + contracts.length, contractTotal)} av ${contractTotal} avtal`}
            </p>
          </div>
          {contracts.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-600">
              {register.q || register.status ? "Inga kundavtal matchar sökningen." : "Inga kundavtal har registrerats."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-6 py-3">Kund</th>
                    <th className="px-6 py-3">Avtal</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Signerat</th>
                    <th className="px-6 py-3 text-right">Öppna</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {contracts.map((contract) => {
                    const customer = customersById.get(contract.customer_id);
                    return (
                      <tr key={contract.id}>
                        <td className="px-6 py-4">
                          <div className="font-semibold">
                            {customerDisplayName(customer)}
                          </div>
                          <div className="text-xs text-slate-500">
                            {customer?.customer_number ?? "—"}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          {contract.contract_name}
                          <div className="text-xs text-slate-500">
                            {typeLabel(contract.contract_type)}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          {tenantContractStatusLabel(contract.status)}
                        </td>
                        <td className="px-6 py-4">
                          {contract.signed_at
                            ? formatSwedishTime(contract.signed_at)
                            : "—"}
                        </td>
                        <td className="px-6 py-4 text-right">
                          {canOpenCustomer ? (
                            <Link
                              href={`/admin/customers/${contract.customer_id}?tab=contracts#contract-${contract.id}`}
                              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                            >
                              Visa avtalet
                            </Link>
                          ) : (
                            <span className="text-xs text-slate-500">Kundkortet kräver kundbehörighet</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {register.page > 1 || (contractTotal !== null && offset + contracts.length < contractTotal) ? (
            <nav aria-label="Kundavtalssidor" className="flex gap-4 border-t border-slate-200 px-6 py-4 text-sm">
              {register.page > 1 ? <Link href={tenantContractRegisterHref(register, register.page - 1)} className="underline">Föregående sida</Link> : null}
              {contractTotal !== null && offset + contracts.length < contractTotal ? <Link href={tenantContractRegisterHref(register, register.page + 1)} className="underline">Nästa sida</Link> : null}
            </nav>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function formatNumber(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("sv-SE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  }).format(value);
}

function customerTypeLabel(value: string): string {
  if (value === "private") return "Privat";
  if (value === "business") return "Företag";
  if (value === "association") return "Förening";
  if (value === "both" || value === "all") return "Alla kundtyper";
  return value;
}

const PUBLICATION_BLOCKER_LABELS: Record<string, string> = {
  tenant_legal_profile_missing: "Bolagets juridiska profil saknas",
  tenant_legal_profile_incomplete: "Bolagets juridiska profil är ofullständig",
  tenant_legal_profile_review_required: "Bolagets juridiska profil väntar på granskning",
  tenant_legal_override_not_publishable: "Bolagets egna villkor är inte godkända",
  price_book_not_locked: "Prislistan är inte låst",
  price_plan_not_active: "Prisplanen är inte aktiv",
  price_plan_version_missing: "Prisversion saknas",
  price_plan_version_not_locked: "Prisversionen är inte låst",
  price_areas_missing: "Elområden saknas",
  invoice_fee_missing: "Fakturaavgift saknas",
  legal_bundle_not_locked: "Avtalsvillkoren är inte låsta",
  legal_template_version_not_publishable: "Villkorsmallen är inte godkänd",
  canonical_legal_template_missing: "Villkorsmall saknas",
  contract_version_not_approved: "Avtalsversionen är inte godkänd",
  email_settings_missing: "E-postinställningar saknas",
  email_sender_not_ready: "Avsändaradressen är inte klar",
  active_email_templates_missing: "E-postmallar saknas",
  publication_not_ready: "Publiceringen är inte klar",
};

function publicationBlockerLabel(code: string): string {
  return PUBLICATION_BLOCKER_LABELS[code] ?? "Avtalet behöver kompletteras innan publicering";
}

function legalModeLabel(value: string): string {
  if (value === "ops_standard") return "standardvillkor";
  if (value === "ops_standard_with_addendum") return "standardvillkor med tillägg";
  if (value === "tenant_legal") return "egna villkor";
  if (value === "tenant_override" || value === "tenant_replacement") return "eget tillägg";
  if (value === "tenant_customized" || value === "tenant_explicit") return "anpassade villkor";
  return "villkor";
}

function typeLabel(value: string): string {
  switch (value) {
    case "fixed":
      return "Fast";
    case "variable_monthly":
      return "Rörlig månad";
    case "variable_hourly":
      return "Rörlig tim";
    case "variable_quarterly":
      return "Rörlig kvart";
    case "portfolio":
      return "Portfölj";
    case "mixed":
      return "Mix";
    default:
      return value;
  }
}

function contractCustomerPreview(
  offer: ContractOfferRow,
): Array<[string, string]> {
  const discount = offer.discount_value
    ? `${formatNumber(offer.discount_value)} ${offer.discount_unit ?? ""}`.trim() +
      (offer.discount_months ? ` i ${offer.discount_months} mån` : "")
    : "Ingen rabatt";
  const validity = `${offer.valid_from ?? "omedelbart"} – ${offer.valid_to ?? "tills vidare"}`;
  const renewal = offer.automatic_renewal
    ? `Ja, ${offer.automatic_renewal_term_months ?? "—"} mån`
    : "Nej";
  const poa =
    offer.power_of_attorney_mode === "always_required"
      ? "Alltid"
      : offer.power_of_attorney_mode === "not_required"
        ? "Krävs inte"
        : "När uppgifter saknas";
  const otherFees =
    (offer.optional_fee_lines ?? [])
      .filter((fee) => fee.website_visibility !== false)
      .map((fee) =>
        `${String(fee.label ?? "Avgift")}: ${formatNumber(Number(fee.amount ?? 0))} ${String(fee.unit ?? "")}`.trim(),
      )
      .join(" · ") || "Inga synliga extraavgifter";

  return [
    ["Avtal", offer.name],
    ["Typ", typeLabel(offer.contract_type)],
    ["Fast pris", `${formatNumber(offer.fixed_price_ore_per_kwh)} öre/kWh`],
    ["Spotpåslag", `${formatNumber(offer.spot_markup_ore_per_kwh)} öre/kWh`],
    [
      "Rörlig avgift",
      `${formatNumber(offer.variable_fee_ore_per_kwh)} öre/kWh`,
    ],
    ["Månadsavgift", `${formatNumber(offer.monthly_fee_sek)} kr/mån`],
    [
      "Fakturaavgift",
      `${formatNumber(offer.invoice_fee_sek ?? null)} kr/faktura`,
    ],
    ["Rabatt", discount],
    [
      "Bindning / uppsägning",
      `${offer.default_binding_months ?? 0} mån / ${noticePeriodText({ notice_months: offer.default_notice_months, notice_days: offer.default_notice_days }) ?? "—"}`,
    ],
    ["Automatisk förlängning", renewal],
    ["Fullmakt", poa],
    ["Giltighet", validity],
    ["Extraavgifter", otherFees],
  ];
}

function contractVersionDiff(
  current: ContractOfferRow,
  previous: ContractOfferRow | null,
): string[] {
  if (!previous) return ["Första versionen i produktserien."];
  const fields: Array<[keyof ContractOfferRow, string]> = [
    ["name", "Namn"],
    ["contract_type", "Avtalstyp"],
    ["fixed_price_ore_per_kwh", "Fast pris"],
    ["spot_markup_ore_per_kwh", "Spotpåslag"],
    ["variable_fee_ore_per_kwh", "Rörlig avgift"],
    ["monthly_fee_sek", "Månadsavgift"],
    ["invoice_fee_sek", "Fakturaavgift"],
    ["discount_value", "Rabatt"],
    ["discount_months", "Rabattperiod"],
    ["default_binding_months", "Bindningstid"],
    ["default_notice_months", "Uppsägningstid, månader"],
    ["default_notice_days", "Uppsägningstid, dagar"],
    ["automatic_renewal", "Automatisk förlängning"],
    ["power_of_attorney_mode", "Fullmaktsregel"],
    ["valid_from", "Giltig från"],
    ["valid_to", "Giltig till"],
  ];
  const changes = fields.flatMap(([field, label]) => {
    const before = previous[field];
    const after = current[field];
    return JSON.stringify(before) === JSON.stringify(after)
      ? []
      : [`${label}: ${String(before ?? "—")} → ${String(after ?? "—")}`];
  });
  if (
    JSON.stringify(previous.optional_fee_lines ?? []) !==
    JSON.stringify(current.optional_fee_lines ?? [])
  ) {
    changes.push("Extraavgifter eller deras synlighet har ändrats.");
  }
  return changes.length
    ? changes
    : ["Inga kommersiella skillnader mot föregående version."];
}

function statusTone(status: string, isActive: boolean): string {
  if (!isActive) {
    return "border-slate-200 bg-slate-50 text-slate-700 ";
  }

  if (status === "active") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 ";
  }

  if (status === "draft") {
    return "border-amber-200 bg-amber-50 text-amber-700 ";
  }

  return "border-slate-200 bg-slate-50 text-slate-700 ";
}

function publicContractChannelStateLabel(
  status: ContractChannelStatus,
  availableNow: boolean,
): string {
  if (availableNow) return "Publicerat nu";
  switch (status) {
    case "active":
      return "Aktivt men inte tillgängligt nu";
    case "draft":
      return "Utkast";
    case "paused":
      return "Pausat";
    case "unpublished":
      return "Inte publicerat";
    case "ended":
      return "Avslutat";
    case "archived":
      return "Arkiverat";
    case "missing":
    default:
      return "Saknas";
  }
}

function publicContractReadinessBlockers(
  readiness: ContractChannelReadiness,
): string[] {
  return readiness.blockers.map((blocker) =>
    blocker.message?.trim() || blocker.code,
  );
}

function firstSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function ActionBanner({
  success,
  error,
}: {
  success?: string;
  error?: string;
}) {
  if (!success && !error) return null;
  const tone = success
    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : "border-red-200 bg-red-50 text-red-900";
  return (
    <section className={`rounded-3xl border p-5 text-sm font-semibold ${tone}`}>
      {success ?? (error && contractFormAdvice(error))}
    </section>
  );
}

type ContractsSearchParams = Record<string, string | string[] | undefined>;

export default async function AdminContractsPage({
  searchParams,
}: {
  searchParams?: Promise<ContractsSearchParams>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const admin = await requireAdminPageAccess({ anyOf: ["contracts.read"] });
  const isPlatformAdmin = admin.isPlatformAdmin;

  const supabase = await createSupabaseServerClient();
  const { data: authResult } = await supabase.auth.getUser();
  const user = authResult.user;
  const membershipScope = {
    ...(await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })),
    message: null,
  };
  const platformCompanies = isPlatformAdmin
    ? (await listPlatformCompanies()).filter(
        (company) => company.status !== "archived",
      )
    : [];
  const requestedCompanyId = firstSearchValue(resolvedSearchParams.company_id);
  const editOfferId = firstSearchValue(resolvedSearchParams.edit_offer);
  const zeroInvoiceFee = Boolean(editOfferId) && firstSearchValue(resolvedSearchParams.invoice_fee) === "0";
  const diagnoseOfferId = firstSearchValue(
    resolvedSearchParams.diagnose_offer,
  );
  const contractView = parseContractAdminView(
    firstSearchValue(resolvedSearchParams.view),
  );
  const requestedPage = Number(
    firstSearchValue(resolvedSearchParams.page) ?? "1",
  );
  const currentPage =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const pageSize = 25;
  const requestedCompanyIsInvalid = Boolean(
    isPlatformAdmin &&
      requestedCompanyId &&
      !platformCompanies.some((company) => company.id === requestedCompanyId),
  );
  const selectedPlatformCompany =
    isPlatformAdmin && requestedCompanyId
      ? (platformCompanies.find(
          (company) => company.id === requestedCompanyId,
        ) ?? null)
      : null;
  const scope = isPlatformAdmin
    ? {
        ...membershipScope,
        companyId: selectedPlatformCompany?.id ?? null,
        companyName: selectedPlatformCompany?.name ?? null,
        requiresCompany: !selectedPlatformCompany,
        message: requestedCompanyIsInvalid
          ? "Det uttryckligen valda bolaget finns inte eller får inte administreras."
          : selectedPlatformCompany
            ? null
            : "Välj ett bolag innan du läser eller skapar avtal.",
        selectedByPlatformAdmin: true,
      }
    : membershipScope;

  if (!admin.isPlatformAdmin) {
    if (!scope.companyId) {
      return (
        <div className="p-8">
          <ActionBanner error={scope.message ?? "Bolagskoppling saknas."} />
        </div>
      );
    }
    return TenantCustomerContracts({
      companyId: scope.companyId,
      companyName: scope.companyName,
      userEmail: admin.email,
      register: parseTenantContractRegisterQuery(resolvedSearchParams),
      actionSuccess: firstSearchValue(resolvedSearchParams.success),
      actionError: firstSearchValue(resolvedSearchParams.error),
      permissions: admin.permissions,
      roles: admin.roles,
      isPlatformAdmin: admin.isPlatformAdmin,
      authoring: {
        editOfferId,
        zeroInvoiceFee,
        // Ett nytt avtal är först ett utkast. Börja därför där om inget annat är valt.
        view: parseContractAdminView(firstSearchValue(resolvedSearchParams.view) ?? "draft"),
        page: currentPage,
      },
    });
  }
  let offers: ContractOfferRow[] = [];
  let editOffer: ContractOfferRow | null = null;
  let portfolioOptions: Array<{ id: string; name: string; code: string }> = [];
  let hasNextPage = false;
  let listError: string | undefined;
  let diagnostic:
    | {
        offerId: string;
        readiness: Record<string, unknown> | null;
        deletionPreview: Record<string, unknown> | null;
        error?: string;
      }
    | null = null;
  if (scope.companyId) {
    try {
      const pagedOffers = await listTenantContractProducts({
        companyId: scope.companyId,
        view: contractView,
        page: currentPage,
        pageSize,
      });
      hasNextPage = pagedOffers.hasNext;
      offers = pagedOffers.rows;
      editOffer = editOfferId
        ? (offers.find((offer) => offer.id === editOfferId) ??
          (await getContractOfferById(editOfferId, scope.companyId)))
        : null;
      const portfolioResult = await supabase
        .from("portfolios")
        .select("id,name,code")
        .eq("company_id", scope.companyId)
        .eq("status", "active")
        .order("name", { ascending: true });
      if (portfolioResult.error) throw portfolioResult.error;
      portfolioOptions = (portfolioResult.data ?? []).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        code: String(row.code),
      }));
    } catch (error) {
      listError = toSafeContractError(error, {
        action: "list_contract_offers",
        companyId: scope.companyId,
        userId: user?.id ?? null,
      });
    }
  }
  if (scope.companyId && diagnoseOfferId) {
    try {
      const offer = await getContractOfferById(
        diagnoseOfferId,
        scope.companyId,
      );
      if (!offer) throw new Error("Avtalet hittades inte för valt bolag.");
      const readinessOperation = ["published", "paused"].includes(
        String(offer.lifecycle_status),
      )
        ? "activate_channel"
        : "publish_version";
      const [readinessResult, deletionResult] = await Promise.all([
        supabaseService.rpc("gridex_validate_contract_readiness_v2", {
          p_company_id: scope.companyId,
          p_contract_offer_id: diagnoseOfferId,
          p_operation: readinessOperation,
          p_channel: readinessOperation === "activate_channel" ? "website" : null,
        }),
        previewContractDelete({
          companyId: scope.companyId,
          offerId: diagnoseOfferId,
          actorUserId: user?.id ?? admin.userId,
        }).then((data) => ({ data, error: null })),
      ]);
      if (readinessResult.error) throw readinessResult.error;
      if (deletionResult.error) throw deletionResult.error;
      diagnostic = {
        offerId: diagnoseOfferId,
        readiness:
          readinessResult.data &&
          typeof readinessResult.data === "object" &&
          !Array.isArray(readinessResult.data)
            ? (readinessResult.data as Record<string, unknown>)
            : null,
        deletionPreview:
          deletionResult.data &&
          typeof deletionResult.data === "object" &&
          !Array.isArray(deletionResult.data)
            ? (deletionResult.data as Record<string, unknown>)
            : null,
      };
    } catch (error) {
      diagnostic = {
        offerId: diagnoseOfferId,
        readiness: null,
        deletionPreview: null,
        error: toSafeContractError(error, {
          action: "diagnose_contract_offer",
          companyId: scope.companyId,
          userId: user?.id ?? null,
        }),
      };
    }
  }
  // Visas före knappen. Samma fem villkor kontrolleras på nytt i databasen vid trycket.
  const companyGaps = scope.companyId ? await readCompanyGoLiveGaps(scope.companyId, true) : [];
  const companyBlocked = Boolean(companyGaps?.length);
  const previousOfferById = new Map<string, ContractOfferRow | null>();
  if (scope.companyId && offers.length > 0) {
    const scopedCompanyId = scope.companyId;
    const historyResults = await mapSettledWithConcurrency(offers, 6, (offer) =>
        getPreviousContractOfferVersion({
          companyId: scopedCompanyId,
          versionSeriesId: offer.version_series_id,
          versionNumber: offer.version_number,
        }));
    historyResults.forEach((result, index) => {
      previousOfferById.set(
        offers[index].id,
        result.status === "fulfilled" ? result.value : null,
      );
    });
    const failedHistoryLoads = historyResults.filter(
      (result) => result.status === "rejected",
    ).length;
    if (failedHistoryLoads > 0) {
      const historyMessage = `${failedHistoryLoads} versionsjämförelser kunde inte hämtas. Avtalslistan är fortfarande komplett.`;
      listError = listError ? `${listError} · ${historyMessage}` : historyMessage;
    }
  }

  const actionSuccess = firstSearchValue(resolvedSearchParams.success);
  const actionError =
    firstSearchValue(resolvedSearchParams.error) ??
    (requestedCompanyIsInvalid ? scope.message ?? listError : listError);

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Avtal och kampanjer"
        subtitle="Skapa, ändra och publicera avtal, kampanjer och prisvillkor för valt bolag. Bolagets ägare och bolagsansvariga kan också skapa avtal för sitt eget bolag."
        userEmail={admin.email}
      />

      <div className="grid min-w-0 gap-6 overflow-x-hidden p-4 sm:p-8 xl:grid-cols-2">
        <nav
          aria-label="Avtalstyper"
          className="flex flex-wrap items-center gap-2 xl:col-span-2"
        >
          <span className="rounded-xl bg-slate-950 px-3 py-2 text-sm font-semibold text-white">
            1. Interna avtalsprodukter
          </span>
          <a
            href="#create-contract"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            2. Skapa avtal
          </a>
          <a
            href="#contract-offers"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            3. Befintliga avtal
          </a>
          <Link
            href="/admin/platform/contract-trace"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            4. Kundavtal och kedjespårning
          </Link>
        </nav>
        <div className="xl:col-span-2">
          <ActionBanner success={actionSuccess} error={actionError} />
        </div>
        {companyGaps === null || companyBlocked ? <div className="xl:col-span-2"><CompanyReadinessNotice gaps={companyGaps} /></div> : null}
        {diagnostic ? (
          <section className="rounded-3xl border border-indigo-200 bg-indigo-50 p-5 xl:col-span-2">
            <h2 className="font-black text-indigo-950">
              Kontroll av avtalet
            </h2>
            <p className="mt-1 text-xs text-indigo-800">
              Avtal {diagnostic.offerId}. Denna kontroll kördes endast för den
              valda raden.
            </p>
            {diagnostic.error ? (
              <p className="mt-3 text-sm font-bold text-red-800">
                {diagnostic.error}
              </p>
            ) : (
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                {[
                  {
                    title: "Publiceringsreadiness",
                    value: diagnostic.readiness,
                    empty: "Inget hindrar att avtalet tas i bruk.",
                  },
                  {
                    title: "Permanent radering",
                    value: diagnostic.deletionPreview,
                    empty: "Inget hindrar att avtalet raderas.",
                  },
                ].map((group) => {
                  const blockers = diagnosticBlockers(group.value);
                  const foreign_key_blockers = foreignKeyBlockers(group.value);
                  const removable_system_dependencies = diagnosticObject(
                    group.value,
                    "removable_system_dependencies",
                  );
                  const removableDependencyEntries = Object.entries(
                    removable_system_dependencies ?? {},
                  ).filter(([, count]) => typeof count === "number" && count > 0);
                  return (
                    <article
                      key={group.title}
                      className="rounded-2xl border border-indigo-200 bg-white p-4"
                    >
                      <h3 className="text-sm font-black text-slate-950">
                        {group.title}
                      </h3>
                      {blockers.length > 0 ? (
                        <ul className="mt-3 grid gap-2 text-xs text-slate-800">
                          {blockers.map((blocker, index) => (
                            <li
                              key={`${blocker.code ?? blocker.reason ?? "blocker"}-${index}`}
                              className="rounded-xl border border-amber-200 bg-amber-50 p-3"
                            >
                              <strong>{contractBlockerMessage(blocker)}</strong>
                              {typeof blocker.count === "number"
                                ? ` · ${blocker.count} st`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-3 text-xs font-bold text-emerald-700">
                          {group.empty}
                        </p>
                      )}
                      {foreign_key_blockers.length > 0 ? (
                        <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                          <strong>Begränsande foreign keys</strong>
                          <ul className="mt-2 grid gap-1">
                            {foreign_key_blockers.map((blocker, index) => (
                              <li key={`${blocker.constraint ?? blocker.relation ?? "fk"}-${index}`}>
                                {blocker.relation ?? "okänd relation"}
                                {blocker.constraint ? ` · ${blocker.constraint}` : ""}
                                {typeof blocker.rows === "number"
                                  ? ` · ${blocker.rows} rad(er)`
                                  : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {removableDependencyEntries.length > 0 ? (
                        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                          <strong>Systemberoenden som tas bort atomiskt</strong>
                          <ul className="mt-2 grid gap-1">
                            {removableDependencyEntries.map(([resource, count]) => (
                              <li key={resource}>
                                {resource}: {String(count)}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      <details className="mt-3">
                        <summary className="cursor-pointer text-xs font-bold text-indigo-800">
                          Visa rå diagnostik
                        </summary>
                        <pre className="mt-2 max-h-80 overflow-auto rounded-xl bg-slate-950 p-3 text-xs text-slate-100">
                          {JSON.stringify(group.value, null, 2)}
                        </pre>
                      </details>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
        <details className="rounded-2xl border border-slate-200 bg-white p-4 xl:col-span-2">
          <summary className="cursor-pointer text-sm font-semibold text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Om prisversion, juridik och sparad avtalskopia</summary>
          <p className="mt-3 text-sm leading-6 text-slate-600">Kunden signerar en låst prisversion och ett juridiskt paket. Senare katalogändringar ändrar aldrig redan signerade kundvillkor. Saknas egna juridiska texter används Gridex standardpaket tills en egen version är publicerad.</p>
        </details>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm xl:col-span-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
            Välj bolag
          </p>
          <form
            method="get"
            className="mt-3 flex flex-col gap-3 md:flex-row md:items-end"
          >
            <label className="grid flex-1 gap-2 text-sm font-semibold text-slate-800">
              Bolag
              <select
                name="company_id"
                defaultValue={scope.companyId ?? ""}
                className="h-12 rounded-2xl border border-slate-300 bg-white px-4"
              >
                {platformCompanies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name} · {company.org_number ?? "org.nr saknas"}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="h-12 rounded-2xl bg-slate-950 px-5 text-sm font-semibold text-white"
            >
              Välj bolag
            </button>
          </form>
          <p className="mt-3 text-xs text-slate-600">
            Valet styr endast arbetsvyn. Varje skrivning kontrollerar
            fortfarande explicit bolagsbehörighet på serversidan.
          </p>
        </section>

        <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 shadow-sm xl:col-span-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700 ">
            Operativt bolag
          </p>
          <h2 className="mt-2 text-xl font-semibold text-slate-950 ">
            {scope.companyName ?? "Bolagskoppling saknas"}
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-700 ">
            Plattformsadmin publicerar avtal och kampanjer. Välj en publicerad avtalsmall när du tecknar avtal med en kund.
          </p>
          {scope.message ? (
            <p className="mt-3 text-sm font-semibold text-amber-700 ">
              {scope.message}
            </p>
          ) : null}
        </section>
        <CustomerDisclosurePanel id="create-contract" title={editOffer ? "Redigera utkast eller skapa ny avtalsversion" : "Skapa avtal"} defaultOpen={Boolean(editOffer)} className="min-w-0 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 xl:col-span-2">
          <p className="mt-1 text-sm text-slate-700 ">
            Ett avtal får en permanent produktserie. Utkast kan redigeras;
            publicerade och historiska versioner skapar alltid en ny version.
          </p>

          {scope.companyId ? (
            <ContractOfferAdminForm
              key={`${scope.companyId}:${editOffer?.id ?? "new"}:${zeroInvoiceFee ? "0" : ""}`}
              companyId={scope.companyId}
              offer={editOffer}
              zeroInvoiceFee={zeroInvoiceFee}
              portfolios={portfolioOptions}
            />
          ) : (
            <p className="mt-6 rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900">
              Välj ett bolag innan du skapar avtal.
            </p>
          )}
        </CustomerDisclosurePanel>

        <section id="contract-offers" className="min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm xl:col-span-2">
          <div className="border-b border-slate-200 px-6 py-5 ">
            <h2 className="text-lg font-semibold text-slate-950 ">
              Befintliga avtalsmallar
            </h2>
            <p className="mt-1 text-sm text-slate-700 ">
              Dessa används som valbara avtal i kundintaget.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {(Object.entries(CONTRACT_ADMIN_VIEW_LABELS) as Array<
                [ContractAdminView, string]
              >).map(([view, label]) => (
                <Link
                  key={view}
                  href={`/admin/contracts?company_id=${scope.companyId ?? ""}&view=${view}&page=1`}
                  className={`rounded-xl border px-3 py-2 text-xs font-black ${
                    contractView === view
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700"
                  }`}
                >
                  {label}
                </Link>
              ))}
              {scope.companyId ? (
                <>
                  <form action={cleanupUnusedContractDraftsAction}>
                    <input
                      type="hidden"
                      name="company_id"
                      value={scope.companyId}
                    />
                    <input type="hidden" name="apply" value="false" />
                    <button className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-black text-indigo-800">
                      Dry-run rensning
                    </button>
                  </form>
                  <form action={cleanupUnusedContractDraftsAction}>
                    <input
                      type="hidden"
                      name="company_id"
                      value={scope.companyId}
                    />
                    <input type="hidden" name="apply" value="true" />
                    <button className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-black text-red-800">
                      Rensa oanvända utkast
                    </button>
                  </form>
                </>
              ) : null}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 ">
                <tr>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Avtal
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Typ
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Prisstruktur
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Bind / uppsägning
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Status
                  </th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700 ">
                    Åtgärd
                  </th>
                </tr>
              </thead>
              <tbody>
                {listError ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-6 py-10 text-center text-red-800"
                    >
                      <p className="font-bold">Avtalen kunde inte hämtas.</p>
                      <p className="mt-2 text-sm">{contractFormAdvice(listError)}</p>
                      <Link
                        href={`/admin/contracts?company_id=${scope.companyId ?? ""}&view=${contractView}&page=${currentPage}`}
                        className="mt-4 inline-flex rounded-xl bg-red-700 px-4 py-2 text-xs font-bold text-white"
                      >
                        Försök igen
                      </Link>
                    </td>
                  </tr>
                ) : offers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-6 py-10 text-center text-slate-700 "
                    >
                      Inga avtalsmallar är skapade ännu.
                    </td>
                  </tr>
                ) : (
                  offers.map((offer) => (
                    <tr
                      key={offer.id}
                      className="border-t border-slate-100 align-top "
                    >
                      <td className="px-6 py-4">
                        <div className="font-medium text-slate-900 ">
                          {offer.name}
                        </div>
                        <div className="mt-1 text-xs text-slate-700 ">
                          {offer.campaign_name || offer.slug}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-slate-500">
                          Prisversion:{" "}
                          {offer.price_version || "skapad vid sparning"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          Produktserie: {offer.version_series_id ?? "—"} ·
                          version {offer.version_number ?? 1}
                        </div>
                        <details className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                          <summary className="cursor-pointer font-black text-slate-900">
                            Kundförhandsgranskning och versionsskillnad
                          </summary>
                          <dl className="mt-3 grid gap-2">
                            {contractCustomerPreview(offer).map(
                              ([label, value]) => (
                                <div
                                  key={label}
                                  className="grid grid-cols-[130px_1fr] gap-2"
                                >
                                  <dt className="font-semibold text-slate-500">
                                    {label}
                                  </dt>
                                  <dd>{value}</dd>
                                </div>
                              ),
                            )}
                          </dl>
                          <div className="mt-4 border-t border-slate-200 pt-3">
                            <div className="font-black text-slate-900">
                              Skillnad mot föregående version
                            </div>
                            <ul className="mt-2 grid gap-1">
                              {contractVersionDiff(
                                offer,
                                previousOfferById.get(offer.id) ?? null,
                              ).map((change) => (
                                <li key={change}>• {change}</li>
                              ))}
                            </ul>
                          </div>
                        </details>
                      </td>

                      <td className="px-6 py-4 text-slate-700 ">
                        {typeLabel(offer.contract_type)}
                      </td>

                      <td className="px-6 py-4 text-slate-700 ">
                        <div>
                          Fast: {formatNumber(offer.fixed_price_ore_per_kwh)}
                        </div>
                        <div>
                          Påslag: {formatNumber(offer.spot_markup_ore_per_kwh)}
                        </div>
                        <div>
                          Rörlig: {formatNumber(offer.variable_fee_ore_per_kwh)}
                        </div>
                        <div>Mån: {formatNumber(offer.monthly_fee_sek)}</div>
                      </td>

                      <td className="px-6 py-4 text-slate-700 ">
                        {offer.default_binding_months ?? "—"} mån /{" "}
                        {noticePeriodText({ notice_months: offer.default_notice_months, notice_days: offer.default_notice_days }) ?? "—"}
                      </td>

                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusTone(
                            offer.status,
                            offer.is_active,
                          )}`}
                        >
                          Avtalsversion:{" "}
                          {offer.lifecycle_status === "published"
                            ? "Publicerat"
                            : offer.lifecycle_status === "ready"
                              ? "Redo"
                              : offer.lifecycle_status === "paused"
                                ? "Pausat"
                                : offer.lifecycle_status === "expired"
                                  ? "Utgånget"
                                  : offer.lifecycle_status === "closed"
                                    ? "Stängt"
                                  : offer.lifecycle_status === "archived"
                                    ? "Arkiverat"
                                    : offer.lifecycle_status === "superseded"
                                      ? "Ersatt version"
                                      : "Utkast"}
                        </span>
                      </td>

                      <td className="px-6 py-4">
                        <div className="grid gap-2">
                          {offerHasInvoiceFee(offer) && scope.companyId && !["closed", "archived", "superseded"].includes(String(offer.lifecycle_status)) ? (
                            <div className="grid gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                              <p>{OFFER_INVOICE_FEE_MESSAGE}</p>
                              <Link href={zeroInvoiceFeeVersionHref(scope.companyId, offer.id)} className="font-black underline">Skapa version med 0 kr</Link>
                            </div>
                          ) : null}
                          {contractLifecycleAllows(offer.lifecycle_status, "edit_draft") ||
                          contractLifecycleAllows(offer.lifecycle_status, "create_version") ? (
                            <Link
                              href={`/admin/contracts?company_id=${scope.companyId ?? ""}&edit_offer=${offer.id}&view=${contractView}&page=${currentPage}`}
                              className="w-full rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-center text-xs font-black text-indigo-800"
                            >
                              {contractLifecycleAllows(offer.lifecycle_status, "edit_draft")
                                ? "Redigera utkast"
                                : "Skapa ny version"}
                            </Link>
                          ) : null}
                          {contractLifecycleAllows(offer.lifecycle_status, "publish_version") ? (
                            <form action={publishContractVersionAction}>
                              <input
                                type="hidden"
                                name="company_id"
                                value={scope.companyId ?? ""}
                              />
                              <input type="hidden" name="id" value={offer.id} />
                              <button disabled={companyBlocked} aria-describedby={companyBlocked ? COMPANY_READINESS_ID : undefined}
                                className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-800 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600">
                                {offer.lifecycle_status === "paused"
                                  ? "Kontrollera och återaktivera för kundregistrering"
                                  : "Kontrollera och aktivera för kundregistrering"}
                              </button>
                            </form>
                          ) : null}
                          {contractLifecycleAllows(offer.lifecycle_status, "activate_channel") ? (
                            <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                              <div className="rounded-xl bg-white px-3 py-3 text-xs text-slate-700 shadow-sm">
                                <div className="font-black text-slate-900">Publiceringsläge</div>
                                <div className="mt-1">
                                   Internt: {publicContractChannelStateLabel(
                                     offer.internal_channel_status,
                                     offer.internally_sellable_now,
                                   )}
                                </div>
                                <div>
                                   Hemsida: {publicContractChannelStateLabel(
                                     offer.website_channel_status,
                                     offer.website_available_now,
                                   )}
                                 </div>
                                 <div>
                                   Systemanslutning: {publicContractChannelStateLabel(
                                     offer.api_channel_status,
                                     offer.api_available_now,
                                   )}
                                </div>
                                 {[
                                   ...publicContractReadinessBlockers(
                                     offer.website_readiness,
                                   ),
                                   ...publicContractReadinessBlockers(
                                     offer.api_readiness,
                                   ),
                                 ].length > 0 ? (
                                   <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                                     <strong>Blockerare:</strong>
                                     <ul className="mt-1 grid gap-1">
                                       {Array.from(
                                         new Set([
                                           ...publicContractReadinessBlockers(
                                             offer.website_readiness,
                                           ),
                                           ...publicContractReadinessBlockers(
                                             offer.api_readiness,
                                           ),
                                         ]),
                                       ).map((blocker) => (
                                         <li key={blocker}>• {blocker}</li>
                                       ))}
                                     </ul>
                                   </div>
                                 ) : (
                                   <p className="mt-3 font-semibold text-emerald-700">
                                     Inga kanalblockerare.
                                   </p>
                                 )}
                                <p className="mt-2 leading-5 text-slate-500">
                                   Avtalet kontrolleras innan det kan användas vid kundregistrering. Publicering på hemsidan hanteras separat.
                                </p>
                              </div>
                              <ContractChannelControl
                                companyId={scope.companyId ?? ""}
                                offerId={offer.id}
                                surface="contracts"
                              />
                            </div>
                          ) : null}
                          {offer.lifecycle_status === "archived" || offer.lifecycle_status === "closed" ? (
                            <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                              <p className="px-1 text-xs font-semibold text-slate-600">
                                {offer.lifecycle_status === "closed"
                                  ? "Stängt betyder stängt för ny försäljning. Historiken bevaras."
                                  : "Arkivering är terminal och irreversibel. En återlansering skapas som en separat produkt."}
                              </p>
                              <Link
                                href={`/admin/contracts?company_id=${scope.companyId ?? ""}&edit_offer=${offer.id}&view=${contractView}&page=${currentPage}`}
                                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-center text-xs font-black text-slate-800"
                              >
                                Visa historik
                              </Link>
                              <form action={copyContractOfferAction}>
                                <input type="hidden" name="company_id" value={scope.companyId ?? ""} />
                                <input type="hidden" name="id" value={offer.id} />
                                <button className="w-full rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-black text-indigo-800">
                                  Skapa liknande avtal
                                </button>
                              </form>
                            </div>
                          ) : null}
                          {contractLifecycleAllows(offer.lifecycle_status, "close") ? (
                            <form action={closeContractOfferAction} className="grid gap-2 rounded-xl border border-red-200 bg-red-50 p-2">
                              <input type="hidden" name="company_id" value={scope.companyId ?? ""} />
                              <input type="hidden" name="id" value={offer.id} />
                              <input aria-label="Obligatorisk stängningsorsak"
                                name="reason"
                                required
                                placeholder="Obligatorisk stängningsorsak"
                                className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs text-slate-800"
                              />
                              <button className="w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-xs font-black text-red-800">
                                Stäng för ny försäljning
                              </button>
                            </form>
                          ) : null}
                          {contractLifecycleAllows(offer.lifecycle_status, "delete_unused") ||
                          contractLifecycleAllows(offer.lifecycle_status, "archive") ? (
                            <>
                              <ContractDeleteControl
                                companyId={scope.companyId ?? ""}
                                offerId={offer.id}
                                productId={offer.contract_product_id}
                                productName={offer.name}
                                companyName={scope.companyName}
                                surface="contracts"
                                view={contractView}
                                page={currentPage}
                              />
                              <p className="text-[11px] leading-4 text-slate-500">
                                Preview och commit använder samma dependency-graf.
                                Commit kör om kontrollen under advisory- och radlås.
                              </p>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 text-sm">
            <span className="font-semibold text-slate-600">
              Sida {currentPage} · högst {pageSize} avtal per sida
            </span>
            <div className="flex gap-2">
              {currentPage > 1 ? (
                <Link
                  href={`/admin/contracts?company_id=${scope.companyId ?? ""}&view=${contractView}&page=${currentPage - 1}`}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700"
                >
                  Föregående
                </Link>
              ) : null}
              {hasNextPage ? (
                <Link
                  href={`/admin/contracts?company_id=${scope.companyId ?? ""}&view=${contractView}&page=${currentPage + 1}`}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700"
                >
                  Nästa
                </Link>
              ) : null}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
