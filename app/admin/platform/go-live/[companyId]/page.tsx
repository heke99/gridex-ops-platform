import { registerAiListTrialAction } from "../ai-list-trial-actions";
import { isPlatformSuperAdminRole } from "@/lib/rbac/roleKeys";
import { runProductionReadinessAction } from "@/app/admin/platform/actor-testing/actions";
import { FirstZ03Consent } from "@/components/admin/go-live/FirstZ03Consent";
import { FirstMailConsent } from "@/components/admin/go-live/FirstMailConsent";
import { OwnerDecisionNotice } from "@/components/admin/go-live/OwnerDecisionNotice";
import { readFirstZ03Status } from "@/lib/ediel/production/firstZ03Consent";
import { readFirstSwitchContracts } from "@/lib/ediel/production/firstSwitchContracts";
import { readFirstMailView } from "@/lib/email/firstMailApproval";
import { readFirstSendOwner } from "@/lib/email/firstSendOwner";
import { FirstSendOwner } from "@/components/admin/go-live/FirstSendOwner";
import { readOperationsContact } from "@/lib/ediel/operations/operationsContactStatus";
import { readGridOwnerRouteStatus } from "@/lib/ediel/gridOwnerRouteStatus";
import { GridOwnerRoutes } from "@/components/admin/go-live/GridOwnerRoutes";
import { readAnswerAlarmRecipient } from "@/lib/ediel/operations/answerAlarm";
import { AnswerAlarmRecipient } from "@/components/admin/go-live/AnswerAlarmRecipient";
import { CompanyStartSettings } from "@/components/admin/go-live/CompanyStartSettings";
import { readCompanyBrpStatus } from "@/lib/ediel/production/companyBrpStatus";
import { meteringMailSendingEnabled } from "@/lib/metering/mailRequest/store";
import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { getActorTestingSummary } from "@/lib/ediel/actorTesting";
import {
  ActorCompanyIdentityCard,
  ActorProfileGuide,
  EvidencePackage,
} from "@/components/admin/ediel/ActorTestingViews";
import {
  getCompanyProductionReadiness,
  type ProductionReadinessResult,
} from "@/lib/ediel/productionReadiness";
import { ProductionReadinessPanel } from "@/components/admin/ediel/ProductionReadinessViews";
import {
  getCompanyGoLiveSetupSummary,
  type GoLiveSetupSummary,
} from "@/lib/ediel/platformGoLive";
import { CompanyGoLiveSetupPanel } from "@/components/admin/ediel/GoLiveSetupViews";
import {
  getTenantWebsiteGoLiveSummary,
  type TenantWebsiteGoLiveSummary,
} from "@/lib/integrations/tenantWebsiteGoLive";
import {
  getEdielCertificationEvidenceReadiness,
  type ProductionEvidence,
} from "@/lib/ediel/certificationEvidence";
import { TenantWebsiteGoLivePanel } from "@/components/admin/go-live/TenantWebsiteGoLivePanel";
import { CertificationEvidencePanel } from "@/components/admin/go-live/CertificationEvidencePanel";
import { EdielGateAdminForms } from "@/components/admin/go-live/EdielGateAdminForms";
import { AreasReminder } from "@/app/admin/ediel/ny-elhandlare/areas";
import { ProductionApprovalPanel } from "@/components/admin/go-live/ProductionApprovalPanel";
import { BeforeAttestation } from "@/components/admin/go-live/BeforeAttestation";
import { ProductionAttestationPanel } from "@/components/admin/go-live/ProductionAttestationPanel";
import { approvalGaps, readProductionAttestation, SERVICE_METERING_WAITS, serviceMeteringWaits, type ProductionAttestationView } from "@/lib/ediel/productionAttestation";
import { readProductionActivationOptions, readProductionBlock, type ProductionActivationOptions, type ProductionBlock } from "@/lib/ediel/productionActivation";

export const dynamic = "force-dynamic";

type SafeLoad<T> =
  | { ok: true; data: T }
  | { ok: false; code: string };

function loadErrorCode(error: unknown): string {
  const value = error as { code?: unknown; message?: unknown } | null;
  if (typeof value?.code === "string" && value.code.trim()) return value.code;
  if (typeof value?.message === "string" && value.message.trim()) return value.message;
  return "go_live_load_failed";
}

async function safeLoad<T>(
  label: string,
  loader: () => Promise<T>,
): Promise<SafeLoad<T>> {
  try {
    return { ok: true, data: await loader() };
  } catch (error) {
    const code = loadErrorCode(error);
    if (code !== "canonical_configuration_snapshot_missing") console.error(`[platform-go-live] ${label} failed`, { code });
    return { ok: false, code };
  }
}

function LoadFailure({
  title,
  companyId,
}: {
  title: string;
  companyId: string;
}) {
  return (
    <section className="rounded-3xl border border-red-200 bg-red-50 p-6 text-red-950 shadow-sm">
      <h2 className="text-lg font-black">{title}</h2>
      <p className="mt-2 max-w-3xl text-sm font-semibold leading-6">
        Ingen produktionsändring har gjorts. Ladda om kontrollen. Om felet kvarstår
        ska det felsökas innan bolaget sätts live.
      </p>
      <Link
        href={`/admin/platform/go-live/${companyId}`}
        className="mt-4 inline-flex rounded-xl bg-red-800 px-4 py-2 text-sm font-black text-white hover:bg-red-900"
      >
        Kör om kontrollen
      </Link>
    </section>
  );
}

export default async function PlatformGoLiveCompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams?: Promise<{ status?: string; message?: string; beslut?: string }>;
}) {
  const admin = await requirePlatformAdminAccess();
  const { companyId } = await params;
  const notice = searchParams ? await searchParams : {};
  const summary = await getActorTestingSummary(companyId);

  if (!summary) {
    return <div className="p-8">Bolaget hittades inte.</div>;
  }

  const [readinessLoad, setupLoad, websiteLoad, evidenceLoad, optionsLoad, attestationLoad] = await Promise.all([
    safeLoad<ProductionReadinessResult>("kontroll inför drift", () =>
      getCompanyProductionReadiness(companyId, { checkedBy: admin.userId, readOnly: true }),
    ),
    safeLoad<GoLiveSetupSummary | null>("inställningar", () =>
      getCompanyGoLiveSetupSummary(companyId),
    ),
    safeLoad<TenantWebsiteGoLiveSummary | null>("kontroll av hemsidan", () =>
      getTenantWebsiteGoLiveSummary(companyId),
    ),
    safeLoad<ProductionEvidence>("certification evidence", () =>
      getEdielCertificationEvidenceReadiness(companyId),
    ),
    safeLoad<ProductionActivationOptions>("roller i drift", () => readProductionActivationOptions(companyId, admin.userId)),
    safeLoad<ProductionAttestationView>("godkännande för drift", () => readProductionAttestation(companyId, admin.userId)),
  ]);
  const [blockLoad, firstZ03Load, firstMailLoad, ownerLoad, answerAlarmLoad, brpLoad, meteringMailLoad, contactLoad, routesLoad] = await Promise.all([
    safeLoad<ProductionBlock>("driftläge", () => readProductionBlock(companyId)),
    safeLoad("first Z03", () => readFirstZ03Status(companyId)),
    safeLoad("first mail", () => readFirstMailView(companyId, admin.userId)),
    safeLoad("first send owner", () => readFirstSendOwner(companyId)),
    safeLoad("answer alarm recipient", () => readAnswerAlarmRecipient(companyId)),
    safeLoad("balance responsible", () => readCompanyBrpStatus(companyId)),
    safeLoad("metering mail", () => meteringMailSendingEnabled(companyId)),
    safeLoad("operations contact", () => readOperationsContact(companyId, admin.userId)),
    safeLoad("grid owner routes", () => readGridOwnerRouteStatus(companyId)),
  ]);

  // Avtalen läses bara när ägaren har ett beslut att fatta.
  const firstContracts = firstZ03Load.ok && firstZ03Load.data.bindingId
    ? await safeLoad("first switch contracts", () => readFirstSwitchContracts(companyId)) : null;

  const needsFirstCheck = !readinessLoad.ok && readinessLoad.code === "canonical_configuration_snapshot_missing";
  const readiness = readinessLoad.ok ? readinessLoad.data : null;
  const setupSummary = setupLoad.ok ? setupLoad.data : null;
  const websiteSummary = websiteLoad.ok ? websiteLoad.data : null;
  const certificationEvidence = evidenceLoad.ok ? evidenceLoad.data : null;
  const options = optionsLoad.ok ? optionsLoad.data : null;
  const attestation = attestationLoad.ok ? attestationLoad.data : null;
  const pending = attestation?.attestations.filter((item) => !item.endedAt && !item.settledAt) ?? [];
  const gaps = options && readiness ? approvalGaps({ companyId, options, readiness, heldDigest: pending[0]?.heldDigest ?? null,
    selection: pending.map((item) => `${item.actorRole}|${item.messageFamily}`) }) : null;

  const live = blockLoad.ok && blockLoad.data.state === "live";

  return (
    <div className="min-h-screen">
      <AdminHeader
        title={`Produktionssättning · ${summary.company.name}`}
        subtitle="En superadmin godkänner bolaget för de roller som är klara. Systemet kontrollerar uppgifterna och provkör igen före aktiveringen."
        userEmail={admin.email}
        workspaceMode="platform"
      />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-900">
            Vägen till produktion
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-emerald-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">1. Kontrollera bolaget</div>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">
                Kontrollera att bolaget är aktivt och att aktör, balansansvar, sändvägar och brevlåda stämmer. Granska{" "}
                <Link prefetch={false} href="/admin/ediel/readiness#nya-affarer" className="underline">
                  aktörstesten
                </Link>{" "}
                och plattformens gemensamma prov.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">2. Gör en provkörning</div>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">
                Provkör under Guidade åtgärder. Inget skickas. Kontrollera sedan{" "}
                <Link prefetch={false} href="/admin/ediel/route-readiness#produktionsrutter" className="underline">
                  sändningsvägarna i drift
                </Link>{" "}
                för rätt bolag.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">3. Godkänn driftstart</div>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">
                Kontrollera vilka roller som omfattas. Vid godkännande hävs spärren. Tidigare stoppade meddelanden kräver en egen bekräftelse innan de köas igen.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">4. Kundintag är separat</div>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">
                Kundintaget på webbplatsen har egna krav på avtal och inställningar. Ett tillfälligt sändstopp i Ediel gäller marknadsmeddelanden.
              </p>
            </div>
          </div>
        </section>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/platform/go-live"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Alla bolag
          </Link>
          <Link
            href={`/admin/platform/actor-testing/${summary.company.id}`}
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            Tester & certifiering
          </Link>
          <Link
            href={`/admin/platform/go-live/${summary.company.id}/route-wizard`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Meddelandevägar till nätägare
          </Link>
        </div>

        {notice?.message ? (
          <div
            className={`rounded-3xl border p-5 text-sm font-semibold ${notice.status === "live" || notice.status === "prepared" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : notice.status === "blocked" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-red-200 bg-red-50 text-red-900"}`}
          >
            {notice.message}
          </div>
        ) : null}

        <OwnerDecisionNotice code={notice.beslut} />

        {!live && (
          <BeforeAttestation companyId={companyId} company={summary.company} view={attestation} setup={setupSummary}
            brp={brpLoad.ok ? brpLoad.data.status : null}
            approver={ownerLoad.ok ? Boolean(ownerLoad.data.currentMembershipId) : null}
            contact={contactLoad.ok ? Boolean(contactLoad.data) : null} />
        )}
        <ProductionAttestationPanel companyId={companyId} view={attestation} options={options} gaps={gaps} live={live}
          approver={ownerLoad.ok ? ownerLoad.data.currentName : undefined} contact={contactLoad.ok ? contactLoad.data : undefined} />
        <ProductionApprovalPanel companyId={companyId} readiness={readiness} options={options} block={blockLoad.ok ? blockLoad.data : null}
          serviceWaits={options && serviceMeteringWaits(options, ["esco|UTILTS", "supplier|UTILTS"]) ? SERVICE_METERING_WAITS : null} />
        <FirstSendOwner companyId={companyId} view={ownerLoad.ok ? ownerLoad.data : null} />
        <GridOwnerRoutes owners={routesLoad.ok ? routesLoad.data : null} live={live} />
        <AnswerAlarmRecipient companyId={companyId} view={answerAlarmLoad.ok ? answerAlarmLoad.data : null} />
        {needsFirstCheck && firstZ03Load.ok && blockLoad.ok && summary.company.id === companyId
          ? <p>Den första anmälan kan inte godkännas här. Kör driftkontrollen för bolaget först.</p>
          : <FirstZ03Consent companyId={companyId} status={firstZ03Load.ok && blockLoad.ok && readinessLoad.ok && summary.company.id === companyId ? firstZ03Load.data : null} contracts={firstContracts?.ok ? firstContracts.data : null} />}
        <FirstMailConsent mailStopHref="/admin/platform/go-live#mejlstopp" companyId={companyId} view={firstMailLoad.ok ? firstMailLoad.data : null} />
        <CompanyStartSettings companyId={companyId} brp={brpLoad.ok ? brpLoad.data : null} meteringMail={meteringMailLoad.ok ? meteringMailLoad.data : null} />
        {admin.isPlatformAdmin && admin.roles.some(isPlatformSuperAdminRole) && summary.company.id === companyId ? (
          <details className="rounded-2xl border bg-white p-5">
            <summary className="cursor-pointer font-semibold">Registrera godkänt prov för anläggningslistan</summary>
            <p className="my-3 text-sm">Ange det godkända aktörsprovet för {summary.company.name}. Alla intyg måste gälla samma lista och bolag. Inget skickas när du sparar.</p>
            <form action={registerAiListTrialAction.bind(null, companyId)} className="grid gap-3">
              <label>Listans nummer <input className="rounded border p-2" required name="list" /></label>
              <label>Provdatum <input className="rounded border p-2" required type="date" name="tested" /></label>
              <label>Provets referens <input className="rounded border p-2" required name="reference" maxLength={200} /></label>
              <label>Giltigt till och med <input className="rounded border p-2" required type="date" name="valid" /></label>
              <button className="rounded-xl bg-slate-900 p-3 text-white">Kontrollera och registrera prov</button>
            </form>
          </details>
        ) : null}
        <AreasReminder company={companyId} />
        {!readinessLoad.ok && !needsFirstCheck ? <LoadFailure title="Kontrollen kunde inte laddas" companyId={companyId} /> : null}

        <ActorCompanyIdentityCard summary={summary} />

        {setupSummary ? <CompanyGoLiveSetupPanel summary={setupSummary} technical={admin.isPlatformAdmin && admin.roles.some(isPlatformSuperAdminRole)} /> : null}
        {!setupLoad.ok ? (
          <LoadFailure title="Grundkontrollen kunde inte laddas" companyId={companyId} />
        ) : null}

        {certificationEvidence ? (
          <CertificationEvidencePanel
            companyId={companyId}
            evidence={certificationEvidence}
            mayApprove={options?.mayActivate === true}
          />
        ) : null}
        {!evidenceLoad.ok ? (
          <LoadFailure title="Det gick inte att hämta underlagen för drift" companyId={companyId} />
        ) : null}

        <EdielGateAdminForms companyId={companyId} />

        {readiness ? (
          <ProductionReadinessPanel
            readiness={readiness}
            activationOptions={options}
            returnPath={`/admin/platform/go-live/${summary.company.id}`}
            canManageProduction
          />
        ) : needsFirstCheck ? (
          <form action={runProductionReadinessAction} className="rounded-2xl border border-slate-200 bg-white p-5">
            <input type="hidden" name="company_id" value={companyId} />
            <input type="hidden" name="redirect_to" value={`/admin/platform/go-live/${companyId}`} />
            <h2 className="font-semibold">Driftkontrollen saknar sparat underlag</h2>
            <p className="mt-2 text-sm">Kör kontrollen för att spara underlaget och resultatet i bolagets historik.</p>
            <button type="submit" className="mt-3 rounded-xl bg-slate-950 px-3 py-2 text-sm font-semibold text-white">
              Kör driftkontroll
            </button>
          </form>
        ) : (
          <LoadFailure title="Det gick inte att kontrollera om bolaget är redo" companyId={companyId} />
        )}

        {websiteSummary ? <TenantWebsiteGoLivePanel summary={websiteSummary} /> : null}
        {!websiteLoad.ok || (websiteLoad.ok && !websiteSummary) ? (
          <LoadFailure title="Webb & Mina sidor kunde inte verifieras" companyId={companyId} />
        ) : null}

        <details className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <summary className="cursor-pointer text-sm font-black text-slate-950">
            Felsökning, tidigare uppgifter och provresultat
          </summary>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
            Kontrollera bolagets uppgifter, balansansvarig och anslutningar. Gör sedan en provkörning. Uppgifterna nedan är till för felsökning och granskning.
          </p>
          <div className="mt-6 space-y-6">
            <ActorProfileGuide summary={summary} />
            <EvidencePackage summary={summary} />
          </div>
        </details>
      </div>
    </div>
  );
}
