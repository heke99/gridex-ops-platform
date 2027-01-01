import TestStartFields from '@/app/admin/ediel/system-tests/TestStartFields'
import { tenantDb } from "@/lib/supabase/tenantDb";
import Link from "next/link";
import type { ReactNode } from "react";
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import { supabaseService } from "@/lib/supabase/service";
import { listEdielMessages, listEdielMessagesByIds, listEdielTestRuns } from "@/lib/ediel/db";
import { getOperationalCompanyScope } from "@/lib/tenant/scope";
import {
  getEdielSystemTestRuntimeContext,
  type EdielSystemTestRuntimeContext,
} from "@/lib/ediel/systemTestSettings";
import {
  evaluateRunOverview,
  hasVerifiedPass,
  getEdielTgtTestCases,
  type EdielTgtTestCaseDefinition,
} from "@/lib/ediel/testing/tgtRegistry";
import { createEdielTgtRunFromTemplateAction } from "@/app/admin/ediel/actions";
import { saveSimpleSystemTestCompanySetupAction } from "@/app/admin/ediel/system-tests/actions";
import {
  EDIEL_SYSTEM_TEST_PACKAGES,
  getEdielSystemTestPackage,
  isAgtSystemTestCase,
} from "@/lib/ediel/systemTestPackages";

export const dynamic = "force-dynamic";

type Tone = "emerald" | "amber" | "red" | "slate" | "blue";
type TestRunList = Awaited<ReturnType<typeof listEdielTestRuns>>;
type RunOverview = Awaited<ReturnType<typeof evaluateRunOverview>>;
type CompanyOption = {
  id: string;
  name: string | null;
  ediel_id?: string | null;
  org_number?: string | null;
};
type CertificateOption = {
  id: string;
  display_name?: string | null;
  fingerprint_sha256?: string | null;
  certificate_fingerprint?: string | null;
  valid_to?: string | null;
  certificate_valid_to?: string | null;
  status?: string | null;
  environment?: string | null;
  scope?: string | null;
  owner_ediel_id?: string | null;
  owner_subaddress?: string | null;
  message_type?: string | null;
  company_id?: string | null;
  purpose?: string | null;
  usage?: string | null;
  metadata?: Record<string, unknown> | null;
};
type FilterPacket =
  | "all"
  | "u3"
  | "u31"
  | "u32"
  | "esco"
  | "utilts"
  | "prodat"
  | "l"
  | "e"
  | "ul"
  | "ue"
  | "agt"
  | "tgt";
type FilterFamily =
  | "all"
  | "PRODAT"
  | "UTILTS"
  | "APERAK"
  | "CONTRL"
  | "UTILTS_ERR"
  | "AI_LIST"
  | "NBS_XML";
type FilterTestType = "all" | "tgt" | "agt" | "regression" | "payload";
type FilterDirection =
  | "all"
  | "portal_to_gridex"
  | "gridex_to_portal"
  | "external_to_gridex"
  | "gridex_to_external";
type FilterStatus =
  | "all"
  | "not_started"
  | "running"
  | "passed"
  | "failed"
  | "waiting_inbound"
  | "waiting_contrl"
  | "waiting_aperak"
  | "waiting_utilts_err"
  | "blocked";

function badgeClass(tone: Tone) {
  if (tone === "emerald")
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (tone === "amber") return "border-amber-200 bg-amber-50 text-amber-700";
  if (tone === "red") return "border-red-200 bg-red-50 text-red-700";
  if (tone === "blue") return "border-blue-200 bg-blue-50 text-blue-700";
  return "border-slate-200 bg-slate-50 text-slate-700";
}

function Badge({
  tone = "slate",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${badgeClass(tone)}`}
    >
      {children}
    </span>
  );
}

function metadataText(
  metadata: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function isOutboundRecipientCertificate(
  certificate: CertificateOption,
): boolean {
  const usage =
    certificate.usage ??
    metadataText(certificate.metadata, "usage", "certificateUsage");
  const purpose =
    certificate.purpose ??
    metadataText(certificate.metadata, "purpose", "certificatePurpose");
  const messageType =
    certificate.message_type ??
    metadataText(certificate.metadata, "messageType", "message_type");
  const environment = String(
    certificate.environment ??
      metadataText(certificate.metadata, "environment") ??
      "",
  ).toLowerCase();
  const status = String(certificate.status ?? "").toLowerCase();
  return (
    usage === "outbound_recipient" &&
    (purpose === "encryption" || purpose === "both") &&
    (!messageType || messageType === "PRODAT") &&
    (!environment || environment === "production" || environment === "test") &&
    (!status || ["active", "valid", "renewal_available"].includes(status))
  );
}

const CURRENT_AGT_DGI_PRODAT_CODES = new Set([
  "E3",
  "E4",
  "E5",
  "E6",
  "E7",
  "E8",
]);
const CURRENT_AGT_DGI_UTILTS_CODES = new Set(["UE1", "UE2"]);

function isCurrentAgtDgiProdatCase(
  testCase: EdielTgtTestCaseDefinition,
): boolean {
  return (
    testCase.roleCode === "esco" &&
    testCase.suite === "PRODAT" &&
    CURRENT_AGT_DGI_PRODAT_CODES.has(testCase.testCaseCode.toUpperCase())
  );
}

function isCurrentAgtDgiUtiltsCase(
  testCase: EdielTgtTestCaseDefinition,
): boolean {
  return (
    testCase.roleCode === "esco" &&
    testCase.suite === "UTILTS" &&
    CURRENT_AGT_DGI_UTILTS_CODES.has(testCase.testCaseCode.toUpperCase())
  );
}

function isCurrentAgtDgiCase(testCase: EdielTgtTestCaseDefinition): boolean {
  return (
    isCurrentAgtDgiProdatCase(testCase) || isCurrentAgtDgiUtiltsCase(testCase)
  );
}

function isU3(testCase: EdielTgtTestCaseDefinition): boolean {
  return (
    testCase.roleCode === "esco" &&
    testCase.suite === "UTILTS" &&
    testCase.testCaseCode.toUpperCase().startsWith("U3.")
  );
}

function caseGroup(testCase: EdielTgtTestCaseDefinition): string {
  const code = testCase.testCaseCode.toUpperCase();
  if (code.startsWith("U3.1")) return "U3.1 - Korrekt UTILTS E66";
  if (code.startsWith("U3.2")) return "U3.2 - Felaktig UTILTS E66";
  if (isCurrentAgtDgiProdatCase(testCase))
    return "AGT DGI - Energitjänsteföretag PRODAT E3-E8";
  if (isCurrentAgtDgiUtiltsCase(testCase))
    return "AGT DGI - Energitjänsteföretag UTILTS UE1-UE2";
  if (testCase.roleCode === "esco" && testCase.suite === "PRODAT")
    return "ESCO PRODAT legacy/regression";
  if (testCase.roleCode === "esco" && testCase.suite === "UTILTS")
    return "ESCO UTILTS övriga";
  if (testCase.suite === "UTILTS") return "UTILTS leverantör";
  return "PRODAT leverantör";
}

function casePriority(testCase: EdielTgtTestCaseDefinition): number {
  const code = testCase.testCaseCode.toUpperCase();
  if (code === "U3.1.1") return 1;
  if (code === "U3.1.2") return 2;
  if (code === "U3.2.1") return 3;
  if (code === "U3.2.2") return 4;
  if (isCurrentAgtDgiProdatCase(testCase)) return 5;
  if (isCurrentAgtDgiUtiltsCase(testCase)) return 6;
  if (testCase.roleCode === "esco" && testCase.suite === "UTILTS") return 10;
  if (testCase.roleCode === "esco" && testCase.suite === "PRODAT") return 20;
  if (testCase.suite === "UTILTS") return 30;
  return 40;
}

function compareCase(
  a: EdielTgtTestCaseDefinition,
  b: EdielTgtTestCaseDefinition,
) {
  const prio = casePriority(a) - casePriority(b);
  if (prio !== 0) return prio;
  return a.testCaseCode.localeCompare(b.testCaseCode, "sv");
}

function normalizePacket(value: string | undefined): FilterPacket {
  const normalized = String(value ?? "all").toLowerCase();
  if (
    normalized === "all" ||
    normalized === "u3" ||
    normalized === "u31" ||
    normalized === "u32" ||
    normalized === "esco" ||
    normalized === "utilts" ||
    normalized === "prodat" ||
    normalized === "l" ||
    normalized === "e" ||
    normalized === "ul" ||
    normalized === "ue" ||
    normalized === "agt" ||
    normalized === "tgt"
  )
    return normalized;
  return "all";
}

function normalizeFamily(value: string | undefined): FilterFamily {
  const normalized = String(value ?? "all")
    .trim()
    .toUpperCase();
  if (
    normalized === "PRODAT" ||
    normalized === "UTILTS" ||
    normalized === "APERAK" ||
    normalized === "CONTRL" ||
    normalized === "UTILTS_ERR" ||
    normalized === "AI_LIST" ||
    normalized === "NBS_XML"
  )
    return normalized;
  return "all";
}

function normalizeTestType(value: string | undefined): FilterTestType {
  const normalized = String(value ?? "all").toLowerCase();
  if (
    normalized === "all" ||
    normalized === "tgt" ||
    normalized === "agt" ||
    normalized === "regression" ||
    normalized === "payload"
  )
    return normalized;
  return "all";
}

function normalizeDirection(value: string | undefined): FilterDirection {
  const normalized = String(value ?? "all").toLowerCase();
  if (
    normalized === "all" ||
    normalized === "portal_to_gridex" ||
    normalized === "gridex_to_portal" ||
    normalized === "external_to_gridex" ||
    normalized === "gridex_to_external"
  )
    return normalized;
  return "all";
}

function normalizeStatus(value: string | undefined): FilterStatus {
  const normalized = String(value ?? "all").toLowerCase();
  if (
    normalized === "all" ||
    normalized === "not_started" ||
    normalized === "running" ||
    normalized === "passed" ||
    normalized === "failed" ||
    normalized === "waiting_inbound" ||
    normalized === "waiting_contrl" ||
    normalized === "waiting_aperak" ||
    normalized === "waiting_utilts_err" ||
    normalized === "blocked"
  )
    return normalized;
  return "all";
}

function runsForCase(testCase: EdielTgtTestCaseDefinition, runs: TestRunList) {
  return runs.filter(
    (run) =>
      run.test_suite === testCase.suite &&
      run.role_code === testCase.roleCode &&
      run.test_case_code === testCase.testCaseCode &&
      run.status !== "cancelled",
  );
}

function latestRunForCase(
  testCase: EdielTgtTestCaseDefinition,
  activeRuns: TestRunList,
) {
  return (
    [...runsForCase(testCase, activeRuns)].sort((a, b) =>
      String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
    )[0] ?? null
  );
}

function detailedStatusForEvaluation(
  testCase: EdielTgtTestCaseDefinition,
  activeRuns: TestRunList,
  overview?: RunOverview,
): { key: FilterStatus; label: string; tone: Tone } {
  const runs = runsForCase(testCase, activeRuns);
  if (runs.length === 0)
    return { key: "not_started", label: "Inte påbörjad", tone: "slate" };
  if (testCase.suite !== "PRODAT" && runs.some((run) => run.status === "passed"))
    return { key: "passed", label: "Klar", tone: "emerald" };

  const latestRun = latestRunForCase(testCase, activeRuns);
  if (!latestRun)
    return { key: "not_started", label: "Inte påbörjad", tone: "slate" };
  if (latestRun.status === "failed")
    return { key: "failed", label: "Fel", tone: "red" };
  const evaluation = overview?.get(latestRun.id);
  if (!evaluation) return { key: "running", label: "Pågår", tone: "amber" };

  if (evaluation.computedStatus === "failed" || evaluation.hasMismatch)
    return { key: "blocked", label: "Blockerad", tone: "red" };
  if (hasVerifiedPass(latestRun, overview))
    return { key: "passed", label: "Klar", tone: "emerald" };

  const missing = evaluation.matches.find(
    (match) => match.step.required && match.status !== "passed",
  );
  if (!missing) return { key: "running", label: "Pågår", tone: "amber" };
  if (missing.step.direction === "inbound")
    return {
      key: "waiting_inbound",
      label: "Väntar på inbound",
      tone: "amber",
    };
  if (missing.step.family === "CONTRL")
    return { key: "waiting_contrl", label: "Väntar på mottagningskvitto", tone: "amber" };
  if (missing.step.family === "APERAK")
    return { key: "waiting_aperak", label: "Väntar på svar på meddelandet", tone: "amber" };
  if (missing.step.family === "UTILTS_ERR")
    return {
      key: "waiting_utilts_err",
      label: "Väntar på felbesked för mätvärden",
      tone: "amber",
    };
  return { key: "running", label: "Pågår", tone: "amber" };
}

function statusForCase(
  testCase: EdielTgtTestCaseDefinition,
  activeRuns: TestRunList,
  overview?: RunOverview,
): { key: FilterStatus; label: string; tone: Tone } {
  return detailedStatusForEvaluation(testCase, activeRuns, overview);
}

function testDirectionLabel(testCase: EdielTgtTestCaseDefinition): string {
  const first = testCase.expectedSteps[0];
  if (!first) return "Testkedja saknas";
  if (first.direction === "inbound" && first.actor === "portal")
    return "Portal → Gridex";
  if (first.direction === "outbound" && first.actor === "gridex")
    return "Gridex → Portal";
  return `${first.actor} ${first.direction}`;
}

function expectedResponseLabel(testCase: EdielTgtTestCaseDefinition): string {
  const required = testCase.expectedSteps.filter(
    (step) =>
      step.required && step.actor === "gridex" && step.direction === "outbound",
  );
  if (required.some((step) => step.family === "UTILTS_ERR"))
    return "Svar: positiv CONTRL + UTILTS_ERR";
  const aperak = required.find((step) => step.family === "APERAK");
  if (aperak?.outcome === "negative")
    return "Svar: positiv CONTRL + negativ APERAK";
  if (aperak?.outcome === "positive")
    return "Svar: positiv CONTRL + positiv APERAK";
  if (required.some((step) => step.family === "CONTRL")) return "Svar: CONTRL";
  return "Svar enligt kedja";
}

function matchesPacket(
  testCase: EdielTgtTestCaseDefinition,
  packet: FilterPacket,
): boolean {
  const code = testCase.testCaseCode.toUpperCase();
  if (packet === "all") return true;
  if (packet === "u3") return isU3(testCase);
  if (packet === "u31") return isU3(testCase) && code.startsWith("U3.1");
  if (packet === "u32") return isU3(testCase) && code.startsWith("U3.2");
  if (packet === "esco") return isCurrentAgtDgiCase(testCase);
  if (packet === "utilts") return testCase.suite === "UTILTS";
  if (packet === "prodat") return testCase.suite === "PRODAT";
  if (packet === "e") return isCurrentAgtDgiProdatCase(testCase);
  if (packet === "ue") return isCurrentAgtDgiUtiltsCase(testCase);
  if (packet === "l")
    return (
      testCase.roleCode === "supplier" &&
      testCase.suite === "PRODAT" &&
      code.startsWith("L")
    );
  if (packet === "ul")
    return (
      testCase.roleCode === "supplier" &&
      testCase.suite === "UTILTS" &&
      code.startsWith("UL")
    );
  if (packet === "agt")
    return (
      code.startsWith("L") ||
      code.startsWith("UL") ||
      isCurrentAgtDgiCase(testCase)
    );
  if (packet === "tgt")
    return !(
      code.startsWith("L") ||
      code.startsWith("UL") ||
      isCurrentAgtDgiCase(testCase)
    );
  return true;
}

function isAgtCase(testCase: EdielTgtTestCaseDefinition): boolean {
  const code = testCase.testCaseCode.toUpperCase();
  return (
    code.startsWith("L") ||
    code.startsWith("UL") ||
    isCurrentAgtDgiCase(testCase)
  );
}

function matchesRole(
  testCase: EdielTgtTestCaseDefinition,
  role: string,
): boolean {
  if (!role) return true;
  if (role === "system_provider") return !isAgtCase(testCase);
  return testCase.roleCode === role;
}

function matchesFamily(
  testCase: EdielTgtTestCaseDefinition,
  family: FilterFamily,
): boolean {
  if (family === "all") return true;
  if (family === "AI_LIST" || family === "NBS_XML")
    return testCase.suite === family;
  return (
    String(testCase.suite) === family ||
    testCase.expectedSteps.some((step) => step.family === family)
  );
}

function matchesTestType(
  testCase: EdielTgtTestCaseDefinition,
  testType: FilterTestType,
): boolean {
  if (testType === "all") return true;
  if (testType === "agt") return isAgtCase(testCase);
  if (testType === "tgt") return !isAgtCase(testCase);
  if (testType === "payload") return true;
  if (testType === "regression") return true;
  return true;
}

function matchesDirection(
  testCase: EdielTgtTestCaseDefinition,
  direction: FilterDirection,
): boolean {
  if (direction === "all") return true;
  const first = testCase.expectedSteps[0];
  if (!first) return false;
  if (direction === "portal_to_gridex")
    return first.actor === "portal" && first.direction === "inbound";
  if (direction === "gridex_to_portal")
    return first.actor === "gridex" && first.direction === "outbound";
  if (direction === "external_to_gridex") return first.direction === "inbound";
  if (direction === "gridex_to_external") return first.direction === "outbound";
  return true;
}

function matchesQuery(
  testCase: EdielTgtTestCaseDefinition,
  q: string,
): boolean {
  if (!q) return true;
  return [
    testCase.testCaseCode,
    testCase.title,
    testCase.purpose,
    testCase.suite,
    testCase.roleCode,
    testCase.testDataHint,
    caseGroup(testCase),
    expectedResponseLabel(testCase),
  ]
    .join(" ")
    .toUpperCase()
    .includes(q);
}

function IdentityPanel({
  runtime,
}: {
  runtime: EdielSystemTestRuntimeContext | null;
}) {
  const actorEdielId = runtime?.actorEdielId ?? "saknas";
  const portalEdielId = runtime?.testPortalEdielId ?? "saknas";
  const portalEmail = runtime?.testPortalEmail ?? "saknar mottagarmail";

  return (
    <section className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
            Aktörsidentitet för TGT/U3
          </p>
          <h2 className="mt-1 text-lg font-semibold text-slate-950">
            Systemtest körs med bolagets Ediel-ID från databasen: {actorEdielId}
          </h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-blue-900">
            För U3 UTILTS E66 är detta portal → aktör. Edielportalen skickar
            inbound till bolagets DB-konfigurerade testaktör. Motparten hämtas
            från systemtestinställningar: {portalEdielId} ({portalEmail}). Inga
            TGT-/AGT-ID:n ska hårdkodas i frontend.
          </p>
        </div>
        <div className="grid gap-2 text-xs text-blue-950 sm:grid-cols-2">
          <div className="rounded-xl border border-blue-200 bg-white p-3">
            <div className="font-semibold">System / aktör</div>
            <div>Ediel-ID: {actorEdielId}</div>
            <div>Roll: Energitjänsteföretag / testaktör</div>
          </div>
          <div className="rounded-xl border border-blue-200 bg-white p-3">
            <div className="font-semibold">Motpart</div>
            <div>Ediel-ID: {portalEdielId}</div>
            <div>{portalEmail}</div>
          </div>
        </div>
      </div>
    </section>
  );
}

function QuickFilters({
  packet,
  status,
  q,
  family,
  testType,
  direction,
  suite,
  role,
  companyId,
}: {
  packet: FilterPacket;
  status: FilterStatus;
  q: string;
  family: FilterFamily;
  testType: FilterTestType;
  direction: FilterDirection;
  suite: string;
  role: string;
  companyId: string | null;
}) {
  const base = `/admin/ediel/system-tests?status=${encodeURIComponent(status)}&family=${encodeURIComponent(family)}&testType=${encodeURIComponent(testType)}&direction=${encodeURIComponent(direction)}${companyId ? `&companyId=${encodeURIComponent(companyId)}` : ""}${suite ? `&suite=${encodeURIComponent(suite)}` : ""}${role ? `&role=${encodeURIComponent(role)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const items: Array<{ key: FilterPacket; label: string }> = [
    { key: "u3", label: "U3 alla" },
    { key: "u31", label: "U3.1 korrekta" },
    { key: "u32", label: "U3.2 felaktiga" },
    { key: "esco", label: "AGT DGI aktuella E/UE" },
    { key: "e", label: "Energitjänster och avtalsärenden" },
    { key: "ue", label: "Energitjänster och mätvärden" },
    { key: "utilts", label: "Alla mätvärden" },
    { key: "prodat", label: "Alla avtalsärenden" },
    { key: "all", label: "Alla testfall" },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <Link
          key={item.key}
          href={`${base}&packet=${item.key}`}
          className={`rounded-xl border px-3 py-2 text-xs font-semibold ${packet === item.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

function StartRunForm({
  testCase,
  companyId,
}: {
  testCase: EdielTgtTestCaseDefinition;
  companyId: string | null;
}) {
  const isAgt = isAgtSystemTestCase({
    testCaseCode: testCase.testCaseCode,
    roleCode: testCase.roleCode,
    suite: testCase.suite,
  });
  const setupPackage = isAgt
    ? testCase.roleCode === "esco" && testCase.suite === "UTILTS"
      ? "agt_dgi_utilts_ue1_ue2"
      : testCase.roleCode === "esco"
        ? "agt_dgi_prodat_e3_e8"
        : "agt_ddq_prodat_l"
    : testCase.roleCode === "esco" && testCase.suite === "UTILTS"
      ? "tgt_dgi_utilts_u3"
      : "tgt_ddq_prodat_utilts";
  return (
    <form
      action={createEdielTgtRunFromTemplateAction}
      className="flex flex-wrap items-center gap-2"
    >
      {companyId ? (
        <input type="hidden" name="companyId" value={companyId} />
      ) : null}
      <input type="hidden" name="testSuite" value={testCase.suite} />
      <input type="hidden" name="roleCode" value={testCase.roleCode} />
      <input type="hidden" name="testCaseCode" value={testCase.testCaseCode} />
      <TestStartFields code={testCase.testCaseCode} />
      <input type="hidden" name="setupPackage" value={setupPackage} />
      <input
        type="hidden"
        name="runtimeTestSuite"
        value={isAgt ? "AGT" : "TGT"}
      />
      <input
        type="hidden"
        name="environmentType"
        value={isAgt ? "agt_test" : "tgt_test"}
      />
      <input
        type="hidden"
        name="certificateEnvironment"
        value={isAgt ? "production" : "test"}
      />
      <input
        type="hidden"
        name="transportEnvironment"
        value={isAgt ? "production_smtp" : "test"}
      />
      <select
        name="encryptionMode"
        defaultValue={isAgt && testCase.suite === "PRODAT" ? "smime" : "none"}
        className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
        title="Välj transportläge för just denna testkörning"
      >
        <option value="none">Okrypterat test</option>
        <option value="smime">Krypterat test</option>
      </select>
      <button className="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800">
        Starta testkörning
      </button>
    </form>
  );
}

function TestCard({
  testCase,
  activeRuns,
  overview,
  companyId,
}: {
  testCase: EdielTgtTestCaseDefinition;
  activeRuns: TestRunList;
  overview: RunOverview;
  companyId: string | null;
}) {
  const status = statusForCase(testCase, activeRuns, overview);
  const caseRuns = runsForCase(testCase, activeRuns);
  const activeCount = caseRuns.filter(
    (run) => run.status === "running" || run.status === "draft",
  ).length;
  const latestRun = latestRunForCase(testCase, activeRuns);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={isU3(testCase) ? "blue" : "emerald"}>
              {testCase.testCaseCode}
            </Badge>
            <Badge>{testCase.suite}</Badge>
            <Badge>
              {testCase.roleCode === "esco"
                ? "Energitjänsteföretag"
                : testCase.roleCode}
            </Badge>
            <Badge tone={status.tone}>{status.label}</Badge>
            {activeCount > 1 ? (
              <Badge tone="red">
                {activeCount} aktiva — kör bara en åt gången
              </Badge>
            ) : null}
          </div>
          <h3 className="mt-3 text-base font-semibold text-slate-950">
            {testCase.title}
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-700">
            {testCase.purpose}
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-2 text-xs text-slate-700 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
          <div className="font-semibold text-slate-900">Riktning</div>
          <div>{testDirectionLabel(testCase)}</div>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
          <div className="font-semibold text-slate-900">
            Förväntat Gridex-svar
          </div>
          <div>{expectedResponseLabel(testCase)}</div>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs leading-5 text-slate-700">
        {testCase.testDataHint}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>{caseRuns.length} körning(ar)</span>
        <span>
          Senaste:{" "}
          {latestRun?.created_at
            ? latestRun.created_at.replace("T", " ").slice(0, 16)
            : "—"}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <StartRunForm testCase={testCase} companyId={companyId} />
        <Link
          href={`/admin/ediel/system-tests/cases/${encodeURIComponent(testCase.testCaseCode)}${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Öppna & kör
        </Link>
      </div>
    </div>
  );
}

function SimpleCompanySetupPanel({
  companies,
  certificates,
  selectedCompanyId,
  selectedCompany,
  selectedActorRole,
  selectedSetupPackage,
  runtime,
  setupStatus,
  setupMessage,
}: {
  companies: CompanyOption[];
  certificates: CertificateOption[];
  selectedCompanyId: string | null;
  selectedCompany: CompanyOption | null;
  selectedActorRole: "esco" | "supplier";
  selectedSetupPackage: string;
  runtime: EdielSystemTestRuntimeContext | null;
  setupStatus: "success" | "error" | null;
  setupMessage: string | null;
}) {
  const packageDefinition = getEdielSystemTestPackage(selectedSetupPackage);
  const defaultEdielId =
    runtime?.actorEdielId ?? selectedCompany?.ediel_id ?? "";
  const defaultActorRole =
    packageDefinition.value === "custom"
      ? selectedActorRole
      : packageDefinition.actorRole;
  const defaultTestBrpEdielId = packageDefinition.testBrpEdielId ?? "";
  const receiverPreview = `${packageDefinition.portalEdielId}:ZZ${packageDefinition.receiverSubaddress ? `:${packageDefinition.receiverSubaddress}` : ""}`;

  return (
    <section className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">
            Enkel testsetup
          </p>
          <h2 className="mt-2 text-xl font-black text-slate-950">
            Kör alla tester här som Div3rsa eller valt bolag
          </h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
            Fyll i saknade uppgifter här en gång. Systemet sparar aktör,
            Edielportalen-route, shared mailbox och systemtestinställning så
            testknapparna nedan kan köra testerna direkt från denna sida.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <div className="font-bold text-slate-950">Aktuella inställningar</div>
          <div>
            Bolag: {selectedCompany?.name ?? selectedCompanyId ?? "saknas"}
          </div>
          <div>Aktör Ediel-ID: {runtime?.actorEdielId ?? "saknas"}</div>
          <div>
            Portal: {runtime?.testPortalEdielId ?? "saknas"} ·{" "}
            {runtime?.testPortalEmail ?? "saknas"}
          </div>
        </div>
      </div>

      {setupStatus && setupMessage ? (
        <div
          className={`mt-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${
            setupStatus === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {setupMessage}
        </div>
      ) : null}

      <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        <div className="font-bold text-slate-950">
          Vald meddelandeväg för prov
        </div>
        <div className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          <div>Setup: {packageDefinition.label}</div>
          <div>
            Suite: {packageDefinition.testSuiteType} ·{" "}
            {packageDefinition.marketRole}
          </div>
          <div>Family: {packageDefinition.messageFamily}</div>
          <div>Mottagare: {receiverPreview}</div>
          <div>Mejlet skickas till {packageDefinition.portalEmail}</div>
          <div>App ref: {packageDefinition.applicationReference}</div>
          <div>Transport: {packageDefinition.transportEnvironment}</div>
          <div>Cert env: {packageDefinition.certificateEnvironment}</div>
        </div>
      </div>

      <form
        action={saveSimpleSystemTestCompanySetupAction}
        className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4"
      >
        <select aria-label="Installationspaket"
          name="setupPackage"
          defaultValue={packageDefinition.value}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          {EDIEL_SYSTEM_TEST_PACKAGES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <select aria-label="Bolag"
          name="companyId"
          defaultValue={selectedCompanyId ?? ""}
          required
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="">Välj bolag</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.name ?? company.id}
              {company.org_number ? ` · ${company.org_number}` : ""}
            </option>
          ))}
        </select>
        <select aria-label="Aktörsroll"
          name="actorRole"
          defaultValue={defaultActorRole}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="esco">Energitjänsteföretag / DGI</option>
          <option value="supplier">Elleverantör / DDQ</option>
        </select>
        <input aria-label="Bolagets Ediel-ID"
          name="edielId"
          defaultValue={defaultEdielId}
          required
          placeholder="Bolagets Ediel-ID"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input aria-label="Teknisk brevlåda"
          name="mailbox"
          required
          placeholder="Teknisk brevlåda"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input aria-label="Edielportalen Ediel-ID"
          name="portalEdielId"
          defaultValue={
            runtime?.testPortalEdielId ?? packageDefinition.portalEdielId
          }
          required
          placeholder="Edielportalen Ediel-ID"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input aria-label="Edielportalen e-post"
          name="portalEmail"
          defaultValue={
            runtime?.testPortalEmail ?? packageDefinition.portalEmail
          }
          required
          placeholder="Edielportalen e-post"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input aria-label="Balansansvarig i test (bara leverantör)"
          name="testBrpEdielId"
          defaultValue={defaultTestBrpEdielId}
          placeholder="Balansansvarig i test (bara leverantör)"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <select aria-label="Kryptering"
          name="encryptionMode"
          defaultValue={packageDefinition.encryptionMode}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="none">Okrypterat test</option>
          <option value="smime">Krypterat S/MIME-test</option>
        </select>
        <select aria-label="Certifikat"
          name="certificateId"
          defaultValue=""
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="">
            Hämta från Expisoft eller välj mottagarens certifikat
          </option>
          {certificates.map((certificate) => {
            const fingerprint =
              certificate.fingerprint_sha256 ??
              certificate.certificate_fingerprint ??
              "";
            const ownerEdielId =
              certificate.owner_ediel_id ??
              metadataText(
                certificate.metadata,
                "ownerEdielId",
                "owner_ediel_id",
              );
            const ownerSubaddress =
              certificate.owner_subaddress ??
              metadataText(
                certificate.metadata,
                "ownerSubaddress",
                "owner_subaddress",
              );
            const label = [
              certificate.display_name ?? "Receiver public certificate",
              ownerEdielId
                ? `owner ${ownerEdielId}${ownerSubaddress ? `:${ownerSubaddress}` : ""}`
                : null,
              certificate.environment ?? "test",
              certificate.status ?? "status okänd",
              fingerprint ? fingerprint.slice(0, 12) : null,
              (certificate.valid_to ?? certificate.certificate_valid_to)
                ? `giltigt till ${(certificate.valid_to ?? certificate.certificate_valid_to)?.slice(0, 10)}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <option key={certificate.id} value={certificate.id}>
                {label}
              </option>
            );
          })}
        </select>
        <input aria-label="Extra adress för avtalsärenden vid behov"
          name="prodatSubaddress"
          defaultValue={packageDefinition.receiverSubaddress ?? ""}
          placeholder="Extra adress för avtalsärenden vid behov"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <input
            type="checkbox"
            name="prodatSubaddressRequired"
            defaultChecked={packageDefinition.receiverSubaddressRequired}
          />
          Extra adress krävs för avtalsärenden
        </label>
        <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <input type="checkbox" name="createBothRoutes" />
          Lägg också till en anslutning för mätvärden
        </label>
        <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">
          Spara och gör redo för tester
        </button>
      </form>

      <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900">
        Efter sparning: välj testkort nedan och klicka{" "}
        <strong>Starta testkörning</strong>. Allt sker från denna sida.
      </div>
    </section>
  );
}

function ProgressSummary({
  cases,
  runs,
  overview,
}: {
  cases: EdielTgtTestCaseDefinition[];
  runs: TestRunList;
  overview: RunOverview;
}) {
  const total = cases.length;
  const passed = cases.filter(
    (testCase) => statusForCase(testCase, runs, overview).key === "passed",
  ).length;
  const failed = cases.filter(
    (testCase) => statusForCase(testCase, runs, overview).key === "failed",
  ).length;
  const running = cases.filter((testCase) =>
    [
      "running",
      "waiting_inbound",
      "waiting_contrl",
      "waiting_aperak",
      "waiting_utilts_err",
      "blocked",
    ].includes(statusForCase(testCase, runs, overview).key),
  ).length;
  const notStarted = Math.max(0, total - passed - failed - running);
  const percent = total > 0 ? Math.round((passed / total) * 100) : 0;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-950">
            Status för filtrerat urval
          </div>
          <div className="mt-1 text-xs text-slate-600">
            {passed}/{total} klara · {percent}%
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="emerald">{passed} klara</Badge>
          <Badge tone={running > 0 ? "amber" : "slate"}>{running} pågår</Badge>
          <Badge tone={failed > 0 ? "red" : "slate"}>{failed} fel</Badge>
          <Badge>{notStarted} ej påbörjade</Badge>
        </div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full bg-emerald-600"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export default async function EdielSystemTestsPage({
  searchParams,
}: {
  searchParams?: Promise<{
    q?: string;
    companyId?: string;
    setupStatus?: string;
    setupMessage?: string;
    suite?: string;
    role?: string;
    packet?: string;
    family?: string;
    testType?: string;
    direction?: string;
    status?: string;
  }>;
}) {
  const context = await requirePlatformAdminAccess();
  const scope = await getOperationalCompanyScope(context.userId);
  const query = searchParams ? await searchParams : {};
  const [companiesResult, certificatesResult] = await Promise.all([
    supabaseService
      .from("companies")
      .select("*")
      .order("name", { ascending: true })
      .limit(200),
    supabaseService
      .from("ediel_certificates")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  const companies = (companiesResult.data ?? []) as CompanyOption[];
  const allRecipientCertificates = certificatesResult.error
    ? []
    : ((certificatesResult.data ?? []) as CertificateOption[]).filter(
        isOutboundRecipientCertificate,
      );
  const div3rsaCompany =
    companies.find((company) =>
      String(company.name ?? "")
        .toLowerCase()
        .includes("div3rsa"),
    ) ??
    companies.find((company) =>
      String(company.name ?? "")
        .toLowerCase()
        .includes("diversa"),
    ) ??
    null;
  const selectedCompanyId =
    String(query.companyId ?? "").trim() ||
    scope.companyId ||
    div3rsaCompany?.id ||
    companies[0]?.id ||
    null;
  const selectedCompany =
    companies.find((company) => company.id === selectedCompanyId) ?? null;
  // Shared (company-less) certificates plus the selected company's own.
  const certificates = allRecipientCertificates.filter(
    (certificate) =>
      !certificate.company_id || certificate.company_id === selectedCompanyId,
  );
  const q = String(query.q ?? "")
    .trim()
    .toUpperCase();
  const suite = String(query.suite ?? "")
    .trim()
    .toUpperCase();
  const role = String(query.role ?? "")
    .trim()
    .toLowerCase();
  const selectedActorRole: "esco" | "supplier" =
    role === "supplier" ? "supplier" : "esco";
  const packet = normalizePacket(query.packet);
  const family = normalizeFamily(query.family);
  const selectedSetupPackage =
    selectedActorRole === "esco" && packet === "ue"
      ? "agt_dgi_utilts_ue1_ue2"
      : packet === "u3" || packet === "u31" || packet === "u32"
        ? "tgt_dgi_utilts_u3"
        : selectedActorRole === "esco" && family === "UTILTS"
          ? "agt_dgi_utilts_ue1_ue2"
          : selectedActorRole === "supplier"
            ? "agt_ddq_prodat_l"
            : "agt_dgi_prodat_e3_e8";
  const selectedPackageDefinition =
    getEdielSystemTestPackage(selectedSetupPackage);
  const systemTestRuntime = await getEdielSystemTestRuntimeContext({
    companyId: selectedCompanyId,
    testSuite: selectedPackageDefinition.testSuiteType,
    actorRole: selectedPackageDefinition.actorRole,
    ...(selectedPackageDefinition.testSuiteType === "AGT" ? { setupPackage: selectedPackageDefinition.value } : {}),
  }).catch(() => null);
  const testType = normalizeTestType(query.testType);
  const direction = normalizeDirection(query.direction);
  const status = normalizeStatus(query.status);

  const [testRuns, recent] = await Promise.all([
    selectedCompanyId
      ? listEdielTestRuns({ scope: 'tenant', companyId: selectedCompanyId }).catch(() => [])
      : Promise.resolve([]),
    selectedCompanyId
      ? listEdielMessages({ companyId: selectedCompanyId, limit: 300 }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const overview = await evaluateRunOverview(selectedCompanyId, testRuns, recent, { tenantDb, listEdielMessagesByIds });
  const testRunsForCards = testRuns as TestRunList;

  const allCore = getEdielTgtTestCases().filter(
    (testCase) => testCase.scope === "core",
  );
  const u3Cases = allCore.filter(isU3).sort(compareCase);
  const filteredCases = allCore
    .filter((testCase) => !suite || testCase.suite === suite)
    .filter((testCase) => matchesRole(testCase, role))
    .filter((testCase) => matchesPacket(testCase, packet))
    .filter((testCase) => matchesFamily(testCase, family))
    .filter((testCase) => matchesTestType(testCase, testType))
    .filter((testCase) => matchesDirection(testCase, direction))
    .filter((testCase) => matchesQuery(testCase, q))
    .filter(
      (testCase) =>
        status === "all" ||
        statusForCase(testCase, testRuns, overview).key === status,
    )
    .sort(compareCase);

  const evaluations = Array.from(overview.values());
  const allPassed = evaluations.filter(
    (evaluation) => hasVerifiedPass(evaluation.testRun, overview),
  ).length;
  const allFailed = evaluations.filter(
    (evaluation) => evaluation.computedStatus === "failed",
  ).length;
  const allRunning = testRuns.filter(
    (run) => run.status === "running" || run.status === "draft",
  ).length;

  const groups = Array.from(new Set(filteredCases.map(caseGroup)));

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Ediel Systemtest"
        subtitle="Körbara TGT-/AGT-testfall med filtrering, aktörsidentitet och tydlig synk mot inbound/outbound-kedjan."
        userEmail={context.email}
        workspaceName="Plattformskontroll"
        workspaceMode="platform"
      />

      <SimpleCompanySetupPanel
        companies={companies}
        certificates={certificates}
        selectedCompanyId={selectedCompanyId}
        selectedCompany={selectedCompany}
        selectedActorRole={selectedActorRole}
        selectedSetupPackage={selectedSetupPackage}
        runtime={systemTestRuntime}
        setupStatus={
          query.setupStatus === "success"
            ? "success"
            : query.setupStatus === "error"
              ? "error"
              : null
        }
        setupMessage={query.setupMessage ?? null}
      />

      <IdentityPanel runtime={systemTestRuntime} />

      <section className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Primärt testpaket nu
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-slate-950">
              Mätvärden för energitjänsteföretag
            </h1>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
              Dessa fyra U3-testfall är huvudflödet nu. Starta bara ett U3-test
              åt gången, starta samma test i Edielportalen och importera/polla
              portalens inbound UTILTS E66. Dold synknyckel är testfallskoden,
              till exempel U3.1.1.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone="emerald">{allPassed} klara</Badge>
            <Badge tone={allFailed > 0 ? "red" : "slate"}>
              {allFailed} fel
            </Badge>
            <Badge tone={allRunning > 0 ? "amber" : "slate"}>
              {allRunning} aktiva
            </Badge>
          </div>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {u3Cases.map((testCase) => (
            <TestCard
              key={testCase.testCaseCode}
              testCase={testCase}
              activeRuns={testRunsForCards}
              overview={overview}
              companyId={selectedCompanyId}
            />
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">
              Filtrera testfall
            </h2>
            <p className="mt-1 text-sm text-slate-700">
              Snabbfiltren nedan gör att du direkt hittar U3.1.1, U3.1.2, U3.2.1
              och U3.2.2 utan att bläddra bland alla leverantörstester.
            </p>
          </div>
          <Link
            href="/admin/ediel/agt"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Öppna AGT-vy
          </Link>
        </div>

        <div className="mt-4">
          <QuickFilters
            packet={packet}
            status={status}
            q={q}
            family={family}
            testType={testType}
            direction={direction}
            suite={suite}
            role={role}
            companyId={selectedCompanyId}
          />
        </div>

        <form className="mt-4 grid gap-3 md:grid-cols-8">
          <input type="hidden" name="packet" value={packet} />
          {selectedCompanyId ? (
            <input type="hidden" name="companyId" value={selectedCompanyId} />
          ) : null}
          <input aria-label="Sök på prov, mätvärden eller kvart"
            name="q"
            defaultValue={q}
            placeholder="Sök på prov, mätvärden eller kvart"
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2"
          />
          <select aria-label="Testsvit"
            name="suite"
            defaultValue={suite}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Alla sviter</option>
            <option value="PRODAT">Avtalsärenden</option>
            <option value="UTILTS">Mätvärden</option>
            <option value="AI_LIST">AI-lista</option>
            <option value="NBS_XML">NBS/eSett XML</option>
          </select>
          <select aria-label="Meddelandefamilj"
            name="family"
            defaultValue={family}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="all">Alla familjer</option>
            <option value="PRODAT">Avtalsärenden</option>
            <option value="UTILTS">Mätvärden</option>
            <option value="APERAK">Svar på meddelandet</option>
            <option value="CONTRL">Mottagningskvitto</option>
            <option value="UTILTS_ERR">Fel i mätvärden</option>
            <option value="AI_LIST">AI/BI-lista</option>
            <option value="NBS_XML">NBS/eSett XML</option>
          </select>
          <select aria-label="Roll"
            name="role"
            defaultValue={role}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Alla roller</option>
            <option value="supplier">Leverantör</option>
            <option value="esco">Energitjänsteföretag</option>
            <option value="grid_owner">Nätägare</option>
            <option value="balance_responsible">Balansansvarig</option>
            <option value="system_provider">Systemleverantör/TGT</option>
          </select>
          <select aria-label="Testtyp"
            name="testType"
            defaultValue={testType}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="all">Alla testtyper</option>
            <option value="tgt">TGT/Systemtest</option>
            <option value="agt">AGT/Aktörstest</option>
            <option value="regression">Regression</option>
            <option value="payload">Prov av meddelandets innehåll</option>
          </select>
          <select aria-label="Riktning"
            name="direction"
            defaultValue={direction}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="all">Alla riktningar</option>
            <option value="portal_to_gridex">Portal → Gridex</option>
            <option value="gridex_to_portal">Gridex → Portal</option>
            <option value="external_to_gridex">Extern aktör → Gridex</option>
            <option value="gridex_to_external">Gridex → extern aktör</option>
          </select>
          <select aria-label="Status"
            name="status"
            defaultValue={status}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="all">Alla statusar</option>
            <option value="not_started">Inte påbörjad</option>
            <option value="running">Pågår</option>
            <option value="waiting_inbound">Väntar på inbound</option>
            <option value="waiting_contrl">Väntar på mottagningskvitto</option>
            <option value="waiting_aperak">Väntar på svar på meddelandet</option>
            <option value="waiting_utilts_err">Väntar på felbesked för mätvärden</option>
            <option value="blocked">Blockerad</option>
            <option value="passed">Klar</option>
            <option value="failed">Fel</option>
          </select>
          <button className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-800">
            Filtrera
          </button>
        </form>
      </section>

      <ProgressSummary
        cases={filteredCases}
        runs={testRuns}
        overview={overview}
      />

      {filteredCases.length === 0 ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          Inga testfall matchar filtreringen. Välj “U3 alla” eller rensa
          sökningen.
        </section>
      ) : null}

      {groups.map((group) => {
        const items = filteredCases.filter(
          (testCase) => caseGroup(testCase) === group,
        );
        return (
          <section
            key={group}
            className="rounded-2xl border border-slate-200 bg-slate-50 p-5"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-slate-950">{group}</h2>
              <Badge>{items.length} testfall</Badge>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {items.map((testCase) => (
                <TestCard
                  key={`${testCase.suite}-${testCase.roleCode}-${testCase.testCaseCode}`}
                  testCase={testCase}
                  activeRuns={testRunsForCards}
                  overview={overview}
                  companyId={selectedCompanyId}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
