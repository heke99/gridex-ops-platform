import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { DiagnosticDetails, operatorNotice } from '@/components/admin/ediel/OperatorFeedback'
import { formatSwedishTime } from "@/lib/time/swedishTime"
import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { getCompanyGoLiveSetupSummary } from "@/lib/ediel/platformGoLive";
import { supabaseService } from "@/lib/supabase/service";
import { createProductionRouteFromWizardAction } from "./actions";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ companyId: string }>;
  searchParams?: Promise<{ status?: string; message?: string }>;
};

type CompanyRow = {
  id: string;
  name: string;
};

type RouteRunRow = {
  id: string;
  status: string;
  created_at: string;
  blocker_summary?: unknown;
};

function statusTone(status?: string) {
  if (status === "created")
    return "border-emerald-200 bg-emerald-50 text-emerald-900";
  if (status === "blocked")
    return "border-amber-200 bg-amber-50 text-amber-900";
  if (status === "failed")
    return "border-red-200 bg-red-50 text-red-900";
  return "border-slate-200 bg-slate-50 text-slate-800";
}

function InfoCard({
  label,
  value,
  hint,
  tone = "slate",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "slate" | "green" | "amber";
}) {
  const toneClass =
    tone === "green"
      ? "border-emerald-200 bg-emerald-50"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50"
        : "border-slate-200 bg-slate-50";
  return (
    <div className={`rounded-2xl border p-4 ${toneClass}`}>
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="mt-1 break-words text-sm font-black text-slate-950">
        {value || "–"}
      </div>
      {hint ? (
        <p className="mt-2 text-xs leading-5 text-slate-600">{hint}</p>
      ) : null}
    </div>
  );
}


async function loadRouteWizardRuns(companyId: string): Promise<RouteRunRow[]> {
  try {
    const { data, error } = await supabaseService
      .from("production_route_wizard_runs")
      .select("id,status,created_at,blocker_summary")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(8);
    if (error) {
      console.warn("Det gick inte att hämta tidigare inställningar för meddelanden.", error);
      return [];
    }
    return (Array.isArray(data) ? data : []) as RouteRunRow[];
  } catch (error) {
    console.warn("Det gick inte att hämta tidigare inställningar för meddelanden.", error);
    return [];
  }
}

function CurrentFlowCard({
  label,
  ready,
  description,
}: {
  label: string;
  ready: boolean;
  description: string;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 ${ready ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}
    >
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="mt-1 text-sm font-black text-slate-950">
        {ready ? "Anslutning finns" : "Anslutning saknas"}
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-700">{description}</p>
    </div>
  );
}

export default async function ProductionRouteWizardPage({
  params,
  searchParams,
}: PageProps) {
  const admin = await requirePlatformAdminAccess();
  const { companyId } = await params;
  const notice = searchParams ? await searchParams : {};

  const [{ data: company, error }, setupSummary, routeRuns] =
    await Promise.all([
      supabaseService
        .from("companies")
        .select("id,name")
        .eq("id", companyId)
        .maybeSingle(),
      getCompanyGoLiveSetupSummary(companyId),
      loadRouteWizardRuns(companyId),
    ]);

  if (error) throw error;
  if (!company) return <div className="p-8">Bolaget hittades inte.</div>;

  const row = company as CompanyRow;
  const edielId = setupSummary?.edielId ?? "Saknas";
  const senderSubAddress =
    setupSummary?.senderSubAddress ?? "Ingen standard-subadress";
  const transportLabel =
    setupSummary?.sharedMailboxMode === "shared_platform_mailbox"
      ? "Gridex gemensamma brevlåda"
      : setupSummary?.sharedMailboxMode === "company_specific_mailbox"
        ? "Bolagets egen brevlåda"
        : "Transport saknas";

  return (
    <div className="min-h-screen">
      <AdminHeader
        title={`Ediel production routes · ${row.name}`}
        subtitle="Skapa anslutningar för avtalsärenden och mätvärden. Vid varje utskick väljer systemet mottagare utifrån kundens nätägare."
        userEmail={admin.email}
        workspaceMode="platform"
      />

      <div className="space-y-6 p-8">
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/admin/platform/go-live/${companyId}`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Till startkontrollen
          </Link>
          <Link
            href={`/admin/platform/companies/${companyId}/testing`}
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            Tester & certifiering
          </Link>
        </div>

        {notice?.message ? (
          <div
            className={`rounded-3xl border p-5 text-sm font-semibold ${statusTone(notice.status)}`}
          >
            {operatorNotice(notice.message, 'Kontrollera uppgifterna och försök igen.')}
          </div>
        ) : null}

        <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
          <form
            action={createProductionRouteFromWizardAction}
            className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <input type="hidden" name="company_id" value={companyId} />
            <input
              type="hidden"
              name="receiver_source"
              value="selected_metering_point_grid_owner"
            />
            <input
              type="hidden"
              name="dynamic_receiver_strategy"
              value="resolve_from_selected_metering_point_grid_owner"
            />

            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">
              Produktionsflöden
            </p>
            <h2 className="mt-2 text-2xl font-black text-slate-950">
              Anslut avtalsärenden och mätvärden
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
              Du behöver inte ange mottagare eller inställningar för varje meddelande. Systemet använder bolagets nummer i Ediel och skickar via Gridex till den verifierade nätägaren.
            </p>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <CurrentFlowCard
                label="Marknadsprocesser"
                ready={Boolean(setupSummary?.hasProdatRoute)}
                description="Avtalsärenden omfattar bland annat leverantörsbyten, ånger och tillstånd."
              />
              <CurrentFlowCard
                label="Mätvärden"
                ready={Boolean(setupSummary?.hasUtiltsRoute)}
                description="Här ingår mätvärden, tidsserier och besked om fel i mätvärden."
              />
              <InfoCard
                label="Bolagets Ediel-ID"
                value={edielId}
                hint="Ändra uppgifterna på bolagskortet."
                tone={setupSummary?.edielId ? "green" : "amber"}
              />
              <InfoCard
                label="Balansansvarig"
                value={setupSummary?.brpEdielId ?? "Saknas"}
                hint="Hämtas från bolagets val av balansansvarig."
                tone={setupSummary?.hasBrp ? "green" : "amber"}
              />
              <InfoCard
                label="Extra avsändaradress"
                value={senderSubAddress}
                hint="Behövs bara om adressen är registrerad eller anslutningen kräver den."
              />
              <InfoCard
                label="Transport"
                value={transportLabel}
                hint="Brevlådan används för att skicka meddelanden. Bolaget identifieras med sitt nummer i Ediel."
                tone={setupSummary?.hasSharedMailbox ? "green" : "amber"}
              />
            </div>

            <div className="mt-6 grid gap-3 md:grid-cols-2">
              <label className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
                <input
                  type="checkbox"
                  name="message_family"
                  value="PRODAT"
                  defaultChecked={!setupSummary?.hasProdatRoute}
                  className="mr-2 align-middle"
                />
                <span className="font-black">Avtalsärenden</span>
                <p className="mt-2 text-xs leading-5 text-emerald-900">
                  Skapa eller ersätt anslutningen för avtalsärenden. Den behöver normalt vara klar före driftstart.
                </p>
              </label>
              <label className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
                <input
                  type="checkbox"
                  name="message_family"
                  value="UTILTS"
                  defaultChecked={!setupSummary?.hasUtiltsRoute}
                  className="mr-2 align-middle"
                />
                <span className="font-black">Mätvärden</span>
                <p className="mt-2 text-xs leading-5 text-sky-900">
                  Skapa eller ersätt anslutningen för mätvärden. Om den saknas visar startkontrollen att mätvärden inte kan tas emot.
                </p>
              </label>
            </div>

            <div className="mt-5 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
              <div className="font-bold">
                Systemet väljer mottagare
              </div>
              <p className="mt-1 leading-6">
                Ange provuppgifter under Tester och certifiering. I drift skickar Gridex till kundens nätägare.
              </p>
            </div>

            <details className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <summary className="cursor-pointer font-bold text-slate-950">
                Visa tekniska detaljer
              </summary>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <InfoCard label="Referens för avtalsärenden" value="PRODAT" />
                <InfoCard label="Referens för mätvärden" value="UTILTS" />
                <InfoCard
                  label="Val av mottagare"
                  value="resolve_from_selected_metering_point_grid_owner"
                />
                <InfoCard label="Skydd för avtalsärenden" value="S/MIME + TLS" />
                <InfoCard label="Skydd för mätvärden" value="TLS" />
                <InfoCard
                  label="Utskick i drift"
                  value="Kräver kontroll och provkörning"
                />
              </div>
            </details>

            <button className="mt-6 rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-800">
              Skapa valda anslutningar
            </button>
          </form>

          <aside className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-950">
              Senaste åtgärder
            </h2>
            <div className="mt-4 space-y-3">
              {(routeRuns ?? []).length === 0 ? (
                <p className="text-sm text-slate-600">
                  Inga anslutningar har skapats ännu.
                </p>
              ) : (
                ((routeRuns ?? []) as RouteRunRow[]).map((run) => (
                  <article
                    key={run.id}
                    className="rounded-2xl border border-slate-200 p-4 text-sm"
                  >
                    <div className="font-bold text-slate-950">
                      {run.status === "created"
                        ? "Anslutningen har skapats"
                        : run.status === "blocked"
                          ? "Blockerad"
                          : run.status === "failed" ? "Misslyckades" : "Kontrollera resultatet"}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {formatSwedishTime(run.created_at)}
                    </div>
                    {run.blocker_summary ? (
                      <DiagnosticDetails allowed={admin.isPlatformAdmin && admin.roles.some(isPlatformSuperAdminRole)}><pre className="mt-3 max-h-32 overflow-auto rounded-xl bg-slate-950 p-3 text-[11px] text-slate-100">
                        {JSON.stringify(run.blocker_summary, null, 2)}
                      </pre></DiagnosticDetails>
                    ) : null}
                  </article>
                ))
              )}
            </div>
          </aside>
        </section>
      </div>
    </div>
  );
}
