import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { statusText } from "@/app/admin/ediel/agt/statusText";
import { getSupplierAgtUtiltsSetupPackage } from "@/lib/ediel/systemTestPackages";
import Link from "next/link";
import type { ReactNode } from "react";
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { listEdielTestRuns } from "@/lib/ediel/db";
import { getBoundEdielAgtSupplierRuntime } from "@/lib/ediel/testing/agtBoundRuntime";
import { evaluateEdielEnvironmentGate } from "@/lib/ediel/testing/environmentGate";
import { getEdielSystemTestSettings } from "@/lib/ediel/systemTestSettings";
import { EDIEL_AGT_SUPPLIER_2026A_CASES, isEdielAgtRunApprovalVersion } from "@/lib/ediel/testing/agtRegistry";
import {
  createAgtSupplierTestRunAction,
  createAgtSupplierOutboundCommandAction,
  saveAgtSupplierRuntimeAction,
} from "@/app/admin/ediel/agt/actions";

export const dynamic = "force-dynamic";

function inputClassName() {
  return "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500";
}

function Field({
  label,
  value,
}: {
  label: string;
  value: string | number | boolean | null | undefined;
}) {
  const display =
    value === null || value === undefined || String(value).trim() === ""
      ? "—"
      : String(value);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
        {label}
      </div>
      <div className="mt-1 break-all text-sm text-slate-950">{display}</div>
    </div>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "emerald" | "amber" | "red" | "slate";
  children: ReactNode;
}) {
  const className =
    tone === "emerald"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : tone === "red"
          ? "border-red-200 bg-red-50 text-red-700"
          : "border-slate-200 bg-slate-50 text-slate-700";

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${className}`}
    >
      {children}
    </span>
  );
}

function issueTone(severity: "error" | "warning" | "info") {
  if (severity === "error") return "red" as const;
  if (severity === "warning") return "amber" as const;
  return "emerald" as const;
}

function RouteCard({
  title,
  family,
  route,
  profile,
  portalEdielId,
  receiverSubaddress,
}: {
  title: string;
  family: "PRODAT" | "UTILTS";
  route: Awaited<
    ReturnType<typeof getBoundEdielAgtSupplierRuntime>
  >["prodat"]["route"];
  profile: Awaited<
    ReturnType<typeof getBoundEdielAgtSupplierRuntime>
  >["prodat"]["profile"];
  portalEdielId: string | null;
  receiverSubaddress: string | null;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-lg font-semibold text-slate-950">{title}</div>
          <div className="mt-1 text-sm text-slate-700">
            Meddelandeväg och inställningar för anslutningsprovet.
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={route?.is_active ? "emerald" : "red"}>
            {route?.is_active ? "route aktiv" : "route saknas/inaktiv"}
          </Badge>
          <Badge tone={profile?.is_enabled ? "emerald" : "red"}>
            {profile?.is_enabled ? "profil aktiv" : "profil saknas/inaktiv"}
          </Badge>
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Field label="Namn på meddelandevägen" value={route?.route_name} />
        <Field label="Target email" value={route?.target_email} />
        <Field label="Avsändarens nummer i Ediel" value={profile?.sender_ediel_id} />
        <Field label="Mottagarens nummer i Ediel" value={profile?.receiver_ediel_id} />
        <Field label="Extra avsändaradress" value={profile?.sender_sub_address} />
        <Field
          label="Extra mottagaradress"
          value={profile?.receiver_sub_address}
        />
        <Field label="Ack mode" value={profile?.ack_mode} />
        <Field label="Encryption" value={profile?.encryption_mode} />
      </div>

      <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
        {family === "PRODAT"
          ? `PRODAT AGT ska gå mot DB-konfigurerad testportal ${portalEdielId ?? "—"}. Sender-subadress ska följa tenantens Edielregisteruppgift; receiver-subadress är ${receiverSubaddress ?? "—"}.`
          : `UTILTS AGT ska gå mot DB-konfigurerad testportal ${portalEdielId ?? "—"} utan subadress.`}
      </div>
    </div>
  );
}

function caseTone(hasRun: boolean) {
  return hasRun ? "emerald" : "slate";
}

function directionLabel(direction: "actor_to_portal" | "portal_to_actor") {
  return direction === "actor_to_portal"
    ? "Leverantör → Edielportalen"
    : "Edielportalen → Leverantör";
}

function notesText(notes: string | string[]) {
  return Array.isArray(notes) ? notes.join(" ") : notes;
}

function parseAgtActorNotes(notes?: string | null): {
  balanceResponsibleEdielId: string | null;
} {
  if (!notes) return { balanceResponsibleEdielId: null };
  try {
    const parsed = JSON.parse(notes) as { balanceResponsibleEdielId?: unknown };
    return {
      balanceResponsibleEdielId:
        typeof parsed.balanceResponsibleEdielId === "string" &&
        parsed.balanceResponsibleEdielId.trim()
          ? parsed.balanceResponsibleEdielId.trim()
          : null,
    };
  } catch {
    return { balanceResponsibleEdielId: null };
  }
}

type PageProps = {
  searchParams?: Promise<{ companyId?: string }>;
};

export default async function EdielAgtPage({ searchParams }: PageProps) {
  const context = await requirePlatformAdminAccess();
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const companyId =
    typeof resolvedSearchParams.companyId === "string" &&
    resolvedSearchParams.companyId.trim().length > 0
      ? resolvedSearchParams.companyId.trim()
      : null;
  const runtime = await getBoundEdielAgtSupplierRuntime(companyId);
  const [testRuns, systemTestSettings] = await Promise.all([
    companyId ? listEdielTestRuns({ scope: 'tenant', companyId }) : Promise.resolve([]),
    getEdielSystemTestSettings({
      companyId,
      testSuite: "AGT",
      actorRole: "supplier",
      messageFamily: "PRODAT",
      setupPackage: "agt_ddq_prodat_l",
      environmentType: "agt_test",
    }),
  ]);

  // The same read-only environment gate used by run preparation. Runtime
  // completeness alone is neither approval nor permission to start a run.
  const gateKey = (c: (typeof EDIEL_AGT_SUPPLIER_2026A_CASES)[number]) =>
    c.messageFamily === "UTILTS" ? `UTILTS ${c.messageCode}` : c.messageFamily;
  const casesByPackage = new Map(EDIEL_AGT_SUPPLIER_2026A_CASES.map((c) => [gateKey(c), c]));
  const gates = new Map(await mapWithConcurrency([...casesByPackage], 2, async ([key, c]) => {
    const gate = companyId ? await evaluateEdielEnvironmentGate({
      companyId,
      actorRole: "supplier",
      messageFamily: c.messageFamily,
      environmentType: "agt_test",
      ...(c.messageFamily === "UTILTS" ? { setupPackage: getSupplierAgtUtiltsSetupPackage(c.messageCode) } : {}),
    }) : null;
    return [key, gate] as const;
  }));

  const supplierAgtRuns = testRuns.filter(
    (run) =>
      run.role_code === "supplier" &&
      EDIEL_AGT_SUPPLIER_2026A_CASES.some(
        (testCase) =>
          testCase.suite === run.test_suite &&
          testCase.testCaseCode === run.test_case_code,
      ),
  );

  const errorCount = runtime.issues.filter(
    (issue) => issue.severity === "error",
  ).length;
  const warningCount = runtime.issues.filter(
    (issue) => issue.severity === "warning",
  ).length;
  const agtActorNotes = {
    balanceResponsibleEdielId:
      runtime.actor?.brp_ediel_id ??
      systemTestSettings?.testBrpEdielId ??
      parseAgtActorNotes(runtime.actor?.notes).balanceResponsibleEdielId,
  };
  const portalEdielId =
    systemTestSettings?.testPortalEdielId ??
    runtime.prodat.profile?.receiver_ediel_id ??
    runtime.utilts.profile?.receiver_ediel_id ??
    null;
  const portalSmtp =
    systemTestSettings?.testPortalEmail ??
    runtime.prodat.route?.target_email ??
    runtime.utilts.route?.target_email ??
    null;
  const receiverSubaddress =
    systemTestSettings?.defaultReceiverSubaddress ??
    runtime.prodat.profile?.receiver_sub_address ??
    null;

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Aktörsgodkännande (AGT)"
        subtitle="Låst plattformsyta för aktörs- och leverantörsgodkännande mot Edielportalen."
        userEmail={context.email}
        workspaceName="Plattformskontroll"
        workspaceMode="platform"
      />

      <section className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Låst godkännandeyta
            </div>
            <h1 className="mt-1 text-2xl font-semibold text-slate-950">
              Först ska testkonfigurationen vara komplett
            </h1>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
              Kontrollera bolagets Ediel-ID, sändvägar och mottagare för
              systemtest innan du sparar inställningarna.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={runtime.isReady ? "emerald" : "red"}>
              {runtime.isReady ? "testinställningarna är klara" : "fyll i testinställningarna"}
            </Badge>
            <Badge tone={errorCount > 0 ? "red" : "emerald"}>
              fel i inställningarna {errorCount}
            </Badge>
            <Badge tone={warningCount > 0 ? "amber" : "emerald"}>
              varningar {warningCount}
            </Badge>
            <Link
              href="/admin/ediel/system-tests"
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Aktörstest för energitjänsteföretag
            </Link>
            <Link
              href="/admin/ediel"
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Till Ediel
            </Link>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
        <Field label="Aktiv aktör" value={runtime.actor?.actor_name} />
        <Field
          label="Aktörens Ediel-id"
          value={runtime.actor?.actor_ediel_id}
        />
        <Field label="Aktörsroll" value={runtime.actor?.actor_role} />
        <Field label="Miljö" value={runtime.actor?.environment} />
        <Field label="Portal Ediel-id" value={portalEdielId} />
        <Field label="Portalens mejladress" value={portalSmtp} />
      </section>

      {runtime.issues.length > 0 ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="text-lg font-semibold text-slate-950">
            Kontrollera testinställningarna
          </h2>
          <div className="mt-4 space-y-3">
            {runtime.issues.map((issue) => (
              <div
                key={issue.code}
                className="rounded-xl border border-white/70 bg-white p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={issueTone(issue.severity)}>
                    {issue.severity}
                  </Badge>
                  <div className="text-sm font-semibold text-slate-950">
                    {issue.title}
                  </div>
                </div>
                <div className="mt-1 text-sm text-slate-700">
                  {issue.description}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-800">
          Testinställningarna har inga kända fel. Kontrollera också startvillkoren nedan.
          Aktörstestet behöver ett separat godkännande.
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5" aria-label="Startvillkor för aktörstest">
        <h2 className="text-lg font-semibold text-slate-950">Startvillkor per testpaket</h2>
        <p className="mt-2 text-sm">En godkänd kontroll innebär inte certifiering. Vid start kontrolleras även bolagets uppgifter, sändvägen och om ett test redan pågår.</p>
        {Array.from(gates, ([family, gate]) => (
          <div key={family} className="mt-3 text-sm">
            <strong>{family}: {gate?.ok ? "startvillkoren är uppfyllda" : "Kontrollera uppgifterna nedan före start"}</strong>
            <ul className="mt-1 list-disc pl-5">
              {(gate?.blockingIssues ?? ["Välj bolag för att se startvillkoren."]).map((issue) => <li key={issue}>{issue}</li>)}
              {(gate?.warnings ?? []).map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-slate-950">
            Leverantörens testinställningar
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            Ange leverantörens bolagsnamn, Ediel-ID, e-postadress och sändväg.
          </p>
        </div>

        <form
          action={saveAgtSupplierRuntimeAction}
          className="grid gap-5 xl:grid-cols-2"
        >
          <input type="hidden" name="company_id" value={companyId ?? ""} />
          <div className="rounded-2xl border border-slate-200 p-4">
            <div className="mb-3 text-sm font-semibold text-slate-900">
              Aktörskort
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm text-slate-700">
                Bolagsnamn
                <input aria-label="Bolagsnamn"
                  name="actor_name"
                  defaultValue={runtime.actor?.actor_name ?? ""}
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Leverantörens Ediel-id
                <input aria-label="Leverantörens Ediel-id"
                  name="actor_ediel_id"
                  defaultValue={runtime.actor?.actor_ediel_id ?? ""}
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Balansansvarig Ediel-id
                <input aria-label="Balansansvarig Ediel-id"
                  name="balance_responsible_ediel_id"
                  defaultValue={agtActorNotes.balanceResponsibleEdielId ?? ""}
                  className={inputClassName()}
                  placeholder="Ange den balansansvarigas nummer vid prov av anmälan och uppsägning"
                />
              </label>
              <label className="text-sm text-slate-700">
                Extra avsändaradress för avtalsärenden
                <input aria-label="Extra avsändaradress för avtalsärenden"
                  name="prodat_sender_sub_address"
                  defaultValue={
                    runtime.prodat.profile?.sender_sub_address ??
                    runtime.actor?.sender_sub_address ??
                    ""
                  }
                  className={inputClassName()}
                  placeholder="Lämna tom om Edielregistret saknar subadress"
                />
              </label>
              <label className="text-sm text-slate-700">
                Avsändarnamn
                <input aria-label="Avsändarnamn"
                  name="sender_name"
                  defaultValue={
                    runtime.actor?.sender_name ??
                    runtime.actor?.actor_name ??
                    ""
                  }
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Brevlåda
                <input aria-label="Brevlåda"
                  name="mailbox"
                  defaultValue={runtime.actor?.mailbox ?? "INBOX"}
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Avsändarens mejladress
                <input aria-label="Avsändarens mejladress"
                  name="smtp_from_email"
                  defaultValue={runtime.actor?.smtp_from_email ?? ""}
                  className={inputClassName()}
                  placeholder="din avsändaradress"
                />
              </label>
              <label className="text-sm text-slate-700">
                Svarsadress
                <input aria-label="Svarsadress"
                  name="smtp_reply_to_email"
                  defaultValue={runtime.actor?.smtp_reply_to_email ?? ""}
                  className={inputClassName()}
                  placeholder="valfritt"
                />
              </label>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 p-4">
            <div className="mb-3 text-sm font-semibold text-slate-900">
              Inställningar för anslutningsprov
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm text-slate-700">
                Mottagare
                <input aria-label="Mottagare"
                  name="receiver_name"
                  defaultValue={
                    systemTestSettings?.testPortalName ?? "Edielportalen"
                  }
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Testportal Ediel-ID
                <input aria-label="Testportal Ediel-ID"
                  name="receiver_ediel_id"
                  defaultValue={portalEdielId ?? ""}
                  className={inputClassName()}
                  placeholder="Testportalens Ediel-ID från systemtestinställning"
                />
              </label>
              <label className="text-sm text-slate-700">
                Testportalens mejladress
                <input aria-label="Testportalens mejladress"
                  name="target_email"
                  defaultValue={portalSmtp ?? ""}
                  className={inputClassName()}
                  placeholder="t.ex. portalens registrerade testadress"
                />
              </label>
              <label className="text-sm text-slate-700">
                Extra mottagaradress för avtalsärenden
                <input aria-label="Extra mottagaradress för avtalsärenden"
                  name="receiver_sub_address"
                  defaultValue={receiverSubaddress ?? ""}
                  className={inputClassName()}
                  placeholder="Extra adress"
                />
              </label>
              <label className="text-sm text-slate-700">
                Referens för avtalsärenden
                <input aria-label="Referens för avtalsärenden"
                  name="prodat_application_reference"
                  defaultValue={
                    runtime.prodat.profile?.application_reference ??
                    "23-DDQ-PRODAT"
                  }
                  className={inputClassName()}
                />
              </label>
              <label className="text-sm text-slate-700">
                Förvald version för avtalsärenden
                <input aria-label="Förvald version för avtalsärenden"
                  name="prodat_default_message_version"
                  defaultValue={
                    runtime.prodat.profile?.default_message_version ?? ""
                  }
                  className={inputClassName()}
                  placeholder="valfritt"
                />
              </label>
              <label className="text-sm text-slate-700">
                Förvald version för mätvärden
                <input aria-label="Förvald version för mätvärden"
                  name="utilts_default_message_version"
                  defaultValue={
                    runtime.utilts.profile?.default_message_version ?? ""
                  }
                  className={inputClassName()}
                  placeholder="valfritt"
                />
              </label>
            </div>

            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              Knappen skapar/uppdaterar aktiv test-aktör, DB-konfigurerad
              systemtestportal/test-BRP, PRODAT-route och UTILTS-route.
              Testportalens Ediel-ID sparas i databasen och får inte hårdkodas i
              builder eller runtime. Balansansvarig Ediel-ID sparas och används
              som NAD+Z02 i L1/L7.
            </div>
          </div>

          <div className="xl:col-span-2">
            <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
              Spara testinställningarna
            </button>
          </div>
        </form>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <RouteCard
          title="Anslutning för prov av avtalsärenden"
          family="PRODAT"
          route={runtime.prodat.route}
          profile={runtime.prodat.profile}
          portalEdielId={portalEdielId}
          receiverSubaddress={receiverSubaddress}
        />
        <RouteCard
          title="Anslutning för prov av mätvärden"
          family="UTILTS"
          route={runtime.utilts.route}
          profile={runtime.utilts.profile}
          portalEdielId={portalEdielId}
          receiverSubaddress={null}
        />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="mb-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-950">
                Testfall 2026A
              </h2>
              <p className="mt-1 text-sm text-slate-700">
                Kör ett test åt gången. För L1 och L7 öppnas först ett utkast
                som du kontrollerar innan du skickar. För L2–L5 väntar du på
                meddelanden från Edielportalen.
              </p>
            </div>
            <Badge tone="emerald">testläge separat från produktion</Badge>
          </div>
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
            Den här sidan ska bara användas för AGT. Verkliga kundflöden skapas
            från kundkort, operations och live Ediel-meddelanden.
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          {EDIEL_AGT_SUPPLIER_2026A_CASES.map((testCase) => {
            const gate = gates.get(gateKey(testCase));
            const activeRun = supplierAgtRuns.find(
              (run) =>
                run.approval_version === testCase.approvalVersion &&
                run.test_suite === testCase.suite &&
                run.test_case_code === testCase.testCaseCode,
            );
            // Runs from the automatic actor test and older editions are shown, but not reused here.
            const otherRun = supplierAgtRuns.find(
              (run) =>
                run.approval_version !== testCase.approvalVersion &&
                run.test_suite === testCase.suite &&
                run.test_case_code === testCase.testCaseCode,
            );
            const hasRun = Boolean(activeRun);
            const actorToPortal = testCase.direction === "actor_to_portal";
            return (
              <div
                key={`${testCase.suite}-${testCase.testCaseCode}`}
                className="rounded-2xl border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-950">
                      {testCase.title}
                    </div>
                    <div className="mt-1 text-xs text-slate-700">
                      {testCase.suite} · {testCase.messageCode} ·{" "}
                      {directionLabel(testCase.direction)}
                    </div>
                  </div>
                  <Badge tone={caseTone(hasRun)}>
                    {activeRun ? statusText(activeRun.status) : "ej skapad"}
                  </Badge>
                </div>
                <p className="mt-3 text-sm leading-6 text-slate-700">
                  {notesText(testCase.notes)}
                </p>
                {otherRun ? (
                  <p className="mt-2 text-xs text-slate-600">
                    {isEdielAgtRunApprovalVersion(otherRun.approval_version)
                      ? "Körning från automatiskt aktörstest"
                      : `Tidigare körning, version ${otherRun.approval_version ?? "okänd"}`}
                    {`: ${statusText(otherRun.status)}, ${otherRun.created_at.slice(0, 10)}`}
                  </p>
                ) : null}

                {actorToPortal ? (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">
                    <div className="font-semibold">Kontroll innan skick</div>
                    <div>
                      UNB sender: leverantörens Ediel-id + registrerad
                      sender-subadress om den finns.
                    </div>
                    <div>
                      Angiven mottagare {portalEdielId ?? "—"}
                      {receiverSubaddress ? `:ZZ:${receiverSubaddress}` : ""}
                    </div>
                    <div>
                      L1/L7 ska innehålla NAD+Z02 enligt portalens validering.
                      Fyll i balansansvarig/BRP Ediel-id innan du skickar
                      outbound.
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">
                    <div className="font-semibold">Portal → Aktör</div>
                    <div>
                      Starta testet i Edielportalen och hämta meddelandet{" "}
                      {testCase.messageCode}. Skapa sedan kvittenserna mottagningskvitto och svar på meddelandet
                      från meddelandet.
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    href={`/admin/ediel/agt/${testCase.testCaseCode}${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`}
                    className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
                  >
                    Öppna testmotor
                  </Link>

                  {gate?.blockingIssues.map((issue) => <p key={issue} className="text-sm text-red-900">{issue}</p>)}
                  <form action={createAgtSupplierTestRunAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="company_id" value={companyId ?? ""} />
                    <input
                      type="hidden"
                      name="test_case_code"
                      value={testCase.testCaseCode}
                    />
                    <select
                      name="encryption_mode"
                      defaultValue="none"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700"
                      title="Välj transportläge för just denna AGT-körning"
                    >
                      <option value="none">Okrypterat test</option>
                      <option value="smime">Krypterat test</option>
                    </select>
                    <button disabled={!companyId || !runtime.isReady || !gate?.ok} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-200">
                      Skapa testkörning {testCase.testCaseCode}
                    </button>
                  </form>

                  {actorToPortal ? (
                    <form action={createAgtSupplierOutboundCommandAction}>
                      <input type="hidden" name="company_id" value={companyId ?? ""} />
                      <input
                        type="hidden"
                        name="test_case_code"
                        value={testCase.testCaseCode}
                      />
                      <input
                        type="hidden"
                        name="test_run_id"
                        value={activeRun?.id ?? ""}
                      />
                      <button
                        disabled={
                          !hasRun || !companyId || !gate?.ok ||
                          runtime.issues.some(
                            (issue) => issue.severity === "error",
                          )
                        }
                        className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                      >
                        {hasRun
                          ? "Skapa utkast och visa innehållet"
                          : "Skapa testkörningen först"}
                      </button>
                    </form>
                  ) : (
                    <Link
                      href={`/admin/ediel/agt/${testCase.testCaseCode}${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`}
                      className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Hämta eller koppla inkommande meddelande
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
        <h2 className="text-lg font-semibold text-slate-950">
          Praktisk körordning
        </h2>
        <p className="mt-2 text-sm leading-6 text-emerald-900">
          Spara testinställningarna först. Starta L1 i Edielportalen och skapa testkörningen här.
          Fyll i den balansansvariges Ediel-ID och skapa utkastet. Kontrollera
          innehållet på meddelandesidan innan du klickar på Skicka. För L2–L5
          startar du testet i portalen, hämtar PRODAT och skapar kvittenserna
          CONTRL och APERAK från meddelandet. Kontrollera även kvittenserna
          innan du skickar dem. Kör L7 sist med ett utkast till utgående Z09.
        </p>
      </section>
    </div>
  );
}
