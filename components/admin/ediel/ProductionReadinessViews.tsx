import { formatSwedishTime } from "@/lib/time/swedishTime"
import { DiagnosticDetails, operatorLabel, operatorNotice } from '@/components/admin/ediel/OperatorFeedback'
import Link from "next/link";
import type { ReactNode } from "react";
import {
  approveFirstLiveSendAction,
  pauseProductionEdielAction,
  runProductionDryRunAction,
  runProductionReadinessAction,
} from "@/app/admin/platform/actor-testing/actions";
import type {
  ProductionReadinessIssue,
  ProductionReadinessResult,
  ProductionReadinessStatus,
} from "@/lib/ediel/productionReadiness";
import { ProductionChoiceFields } from "@/components/admin/go-live/ProductionApprovalPanel";
import type { ProductionActivationOptions } from "@/lib/ediel/productionActivation";

function formatDate(value: string | null | undefined) {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatSwedishTime(date);
}

function statusLabel(status: ProductionReadinessStatus) {
  const labels: Record<ProductionReadinessStatus, string> = {
    not_ready: "Ej konfigurerad",
    warning: "Varningar kvar",
    ready: "Redo för produktion",
    live: "I drift",
    paused: "Produktion pausad",
    blocked: "Produktion spärrad",
  };
  return labels[status];
}

function toneForStatus(status: ProductionReadinessStatus) {
  if (status === "ready" || status === "live")
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "warning" || status === "paused")
    return "border-amber-200 bg-amber-50 text-amber-900";
  if (status === "blocked") return "border-red-200 bg-red-50 text-red-800";
  return "border-slate-200 bg-slate-50 text-slate-700";
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span
      className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${tone}`}
    >
      {children}
    </span>
  );
}

function Info({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
        {label}
      </div>
      <div className="mt-1 break-words text-sm font-semibold text-slate-950">
        {value || "–"}
      </div>
    </div>
  );
}

// Exakt träff på standardbeskedet. En annan svensk orsak med samma felkod
// får inte skrivas över, exempelvis ett motiverat sändningsstopp.
const readinessText: Record<string, string> = {
  'Kontrollera tenant-id och öppna bolaget via bolagskortet.': 'Kontrollera bolags-id och öppna bolaget via bolagskortet.',
  'Bolaget saknar giltigt tenant-id.': 'Bolaget saknar giltigt bolags-id. Kontrollera bolagskortet.',
  'Lägg in bolagets production Ediel-ID i ediel_actor_settings. Systemet får inte använda hårdkodad eller global fallback.': 'Ange bolagets eget Ediel-id för drift i aktörsinställningarna. Ett fast eller gemensamt reservvärde får inte användas.',
  'Skapa eller synka en aktiv actor settings-rad med environment=production.': 'Skapa eller uppdatera en aktiv aktörsinställning för drift.',
  'Production transport måste kräva TLS.': 'Kräv en säker anslutning för utskick i drift.',
  'S/MIME kan inte kontrolleras innan en PRODAT production route finns.': 'Ange hur avtalsärenden skickas i drift innan du kontrollerar krypteringen.',
  'PRODAT production route måste ha encryption_mode=smime. Shared mailbox ersätter inte mottagarkryptering.': 'Välj S/MIME för att kryptera avtalsärenden till mottagaren. Det krävs även om bolagen delar brevlåda.',
  'Kör system clock health check innan kritiska production-sändningar.': 'Kontrollera systemklockan före kritiska utskick i drift.',
  'Runtime/server time drift är kritisk och production-sändning ska stoppas.': 'Serverklockan avviker för mycket. Stoppa utskick i drift.',
  'Production actor settings får inte använda 91100 eller 91109 som bolagets Ediel-ID.': 'Byt bolagets Ediel-id för drift. Testnumren 91100 och 91109 får inte användas.',
  'Ingen sender/receiver subaddress är konfigurerad. Verifiera om aktören behöver subaddress.': 'Kontrollera om avsändaren eller mottagaren behöver en extra adress. Båda adresserna saknas.',
  'BRP/balance responsible party måste vara konfigurerad innan production.': 'Ange balansansvarig före driftsättning.',
  'BRP måste finnas i ediel_brp_settings för production. Legacy-fält och actor settings används inte som production-BRP.': 'Ange vem som är balansansvarig för drift i inställningarna för balansansvar. Äldre uppgifter och aktörsinställningar används inte.',
  'eSett-status måste vara ready.': 'Kontrollera att eSett är redo.',
  'Testmiljö måste finnas och vara separerad från production.': 'Skapa en separat testmiljö, skild från driftmiljön.',
  'Lägg in bolagets Ediel-ID som aktiv production actor. Test/legacy-fält används inte som fallback.': 'Aktivera bolagets Ediel-id för drift. Testuppgifter och äldre fält används inte.',
  'Skapa aktiv route profile med environment=test.': 'Skapa en aktiv sändningsväg för test.',
  'Skapa aktiv PRODAT production route innan go-live.': 'Skapa och aktivera en sändningsväg för avtalsärenden före drift.',
  'Bolaget kan inte hantera production-mätvärdesflöden förrän UTILTS route är skapad.': 'Skapa en sändningsväg för mätvärden före drift.',
  'Production route får inte använda hårdkodad/global sender. Sender ska komma från bolagets ediel_actor_settings.': 'Hämta avsändaren från bolagets aktörsinställningar. En fast eller gemensam avsändare får inte användas i drift.',
  'Production route får inte använda 91100 eller 91109 som sender.': 'Byt avsändare. Testnumren 91100 och 91109 får inte användas i drift.',
  'Production route får inte använda 91100 eller 91109 som mottagare.': 'Byt mottagare. Testnumren 91100 och 91109 får inte användas i drift.',
  'Production route som kräver dynamisk mottagare måste ha receiver_source och dynamic_receiver_strategy.': 'Ange både källa och urvalsmetod för den dynamiska mottagaren i drift.',
  'Production route måste antingen ha dynamisk receiver_source/dynamic_receiver_strategy eller en giltig fast production-motpart.': 'Ange källa och urvalsmetod för en dynamisk mottagare eller ange en giltig fast motpart i drift.',
  'Production route saknar transport profile, transport channel eller mailbox.': 'Kontrollera hur meddelanden ska skickas och vilken brevlåda bolaget ska använda. Minst en uppgift saknas för drift.',
  'Test route får inte återanvändas för production.': 'Välj en separat sändningsväg för drift. Testvägen får inte återanvändas.',
  'Production får inte använda test-mailbox.': 'Byt testbrevlådan mot en brevlåda för drift.',
  'SMTP/IMAP-hemligheter ska refereras via secret_reference och inte plaintext i DB.': 'Ange var lösenorden för inkommande och utgående mejl förvaras. Spara aldrig själva lösenorden här.',
  'Ingen latest poll finns ännu. Kör/validera polling innan go-live.': 'Ingen hämtning har registrerats. Hämta mejl och kontrollera resultatet före driftsättning.',
  'Mailboxen har ett aktivt/stale lock som bör kontrolleras.': 'Kontrollera om en hämtning av mejl pågår. Brevlådan kan också vara låst efter en tidigare hämtning.',
  'Canonical testreadiness är inte komplett.': 'Kontrollera vilka obligatoriska aktörstester som återstår.',
  'Kunde inte läsa certification evidence.': 'Certifieringsbevisen kunde inte läsas. Kontrollera underlaget.',
  'Production send är låst tills activation/resume låser upp.': 'Produktionsutskick är låsta tills driften aktiveras eller återupptas.',
  'Första production outbound kräver superadmin-godkännande.': 'En plattformsadministratör måste godkänna det första produktionsutskicket.',
  'Kör production dry run och aktivera production med bekräftelse.': 'Gör en provkörning och bekräfta sedan driftsättningen.',
}

function readinessNotice(message: string, fallback: string) {
  if (Object.hasOwn(readinessText, message)) return readinessText[message]
  if (message.startsWith('Kunde inte läsa canonical go-live readiness:')) return 'Driftsättningskontrollen kunde inte läsas. Kontrollera aktörstesterna.'
  const text = message
    .replace(/^(\d+) unresolved production items måste hanteras\.$/, 'Hantera återstående ärenden i drift ($1).')
    .replace(/^(\d+) failed outbound production messages blockerar go-live\.$/, '$1 misslyckade utskick hindrar driftsättning. Granska utkorgen.')
    .replace(/^(\d+) negativa APERAK i production bör granskas\.$/, 'Granska avvisade meddelanden i drift ($1).')
    .replace(/^Actor settings (\S+) är source-of-truth\./, 'Aktörsinställningarnas Ediel-id $1 gäller.')
  return operatorNotice(text, fallback)
}

function IssueList({
  title,
  issues,
  technical,
  tone,
}: {
  title: string;
  issues: ProductionReadinessIssue[];
  technical: boolean;
  tone: "red" | "amber" | "emerald";
}) {
  const styles = {
    red: "border-red-200 bg-red-50 text-red-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };
  return (
    <div className={`rounded-2xl border p-5 ${styles[tone]}`}>
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-3 space-y-2 text-sm leading-6">
        {issues.length === 0 ? (
          <li>Inga poster.</li>
        ) : (
          issues.map((issue) => (
            <li key={`${issue.code}-${issue.message}`}>{readinessNotice(issue.message, operatorNotice(issue.code, operatorNotice(issue.label, 'Kontrollera underlaget innan du går vidare.')))}
              <DiagnosticDetails allowed={technical}>{issue.message}</DiagnosticDetails>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

export function ProductionReadinessPanel({
  readiness,
  returnPath,
  canManageProduction,
  activationOptions,
}: {
  readiness: ProductionReadinessResult;
  activationOptions: ProductionActivationOptions | null;
  returnPath: string;
  canManageProduction: boolean;
}) {
  const s = readiness.summary;
  const canPause =
    canManageProduction && (readiness.status === "live" || s.productionEnabled);

  return (
    <section id="ediel-production" className="space-y-6">
      {readiness.status === "paused" ? (
        <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm font-semibold text-amber-900">
          Utskick i produktion är pausade. Inkommande meddelanden kan
          fortfarande tas emot, loggas och granskas.
        </div>
      ) : null}

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
              Ediel i produktion
            </p>
            <h2 className="mt-2 text-2xl font-black text-slate-950">
              {s.companyName ?? "Bolag"} · Driftsättning
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Kontrollera bolag, marknadsaktör, balansansvarig, avtalsärenden, mätvärden, brevlåda och provresultat. Här ser du också driftläge och vad som hindrar utskick.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={toneForStatus(readiness.status)}>
              {statusLabel(readiness.status)}
            </Badge>
            <Badge
              tone={
                s.productionLockLocked
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }
            >
              {s.productionLockLocked ? "Sändningsspärren är aktiv" : "Sändningsspärren är hävd"}
            </Badge>
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Info label="Beredskap" value={`${readiness.score}%`} />
          <Info
            label="Miljö"
            value={`${operatorLabel(s.environment ?? 'test')} → Produktion`}
          />
          <Info
            label="Avtalsärenden"
            value={s.hasProductionProdatRoute ? "Klart" : "Saknas"}
          />
          <Info
            label="Mätvärden"
            value={s.hasProductionUtiltsRoute ? "Klart" : "Saknas"}
          />
          <Info label="Orgnummer" value={s.orgNumber} />
          <Info label="Ediel-ID" value={s.edielId} />
          <Info label="Avsändarens extra adress" value={s.senderSubAddress} />
          <Info label="Mottagarens extra adress" value={s.receiverSubAddress} />
          <Info label="Aktörsroll" value={operatorLabel(s.actorRole, 'Kontrollera aktörsrollen')} />
          <Info label="Balansansvarig" value={s.brpEdielId} />
          <Info label="Kontakt" value={s.contactEmail} />
          <Info label="Driftkontakt" value={s.operationsContactEmail} />
          <Info
            label="Senaste kontroll"
            value={formatDate(readiness.latestCheck.checkedAt)}
          />
        </div>

        <details className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-bold text-slate-950">
            Visa uppgifter om sändningen
          </summary>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Info
              label="Bolags-ID"
              value={<span className="font-mono text-xs">{s.tenantId}</span>}
            />
            <Info
              label="Primär sändningsväg i produktion"
              value={
                <span className="font-mono text-xs">
                  {s.activeProductionRouteProfileId ?? "–"}
                </span>
              }
            />
            <Info
              label="Brevlåda för produktion"
              value={
                <span className="font-mono text-xs">
                  {s.productionMailboxId ?? "–"}
                </span>
              }
            />
            <Info
              label="Senaste hämtning"
              value={`${formatDate(s.latestPollAt)} · ${operatorLabel(s.latestPollStatus)}`}
            />
          </div>
        </details>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <IssueList
          title="Detta saknas / blockerar"
          technical={canManageProduction}
          issues={readiness.blockingIssues}
          tone="red"
        />
        <IssueList
          title="Varningar att granska"
          technical={canManageProduction}
          issues={readiness.warnings}
          tone="amber"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-950">
            Sändningsvägar och brevlåda
          </h3>
          <div className="mt-4 grid gap-3">
            <Info
              label="Sändningsväg för test"
              value={
                <span className="font-mono text-xs">
                  {s.activeTestRouteProfileId ?? "–"}
                </span>
              }
            />
            <Info
              label="Sändningsväg för avtalsärenden"
              value={
                <span className="font-mono text-xs">
                  {s.activeProductionProdatRouteProfileId ?? "–"}
                </span>
              }
            />
            <Info
              label="Sändningsväg för mätvärden"
              value={
                <span className="font-mono text-xs">
                  {s.activeProductionUtiltsRouteProfileId ?? "–"}
                </span>
              }
            />
            <Info
              label="Brevlåda för produktion"
              value={
                <span className="font-mono text-xs">
                  {s.productionMailboxId ?? "–"}
                </span>
              }
            />
            <Info
              label="Senaste hämtning"
              value={`${formatDate(s.latestPollAt)} · ${operatorLabel(s.latestPollStatus)}`}
            />
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-950">
            Drift
          </h3>
          <div className="mt-4 grid gap-3">
            <Info
              label="Senaste inkommande"
              value={
                s.latestInbound
                  ? `${s.latestInbound.family} ${s.latestInbound.code} · ${operatorLabel(s.latestInbound.status)} · ${formatDate(s.latestInbound.createdAt)}`
                  : "–"
              }
            />
            <Info
              label="Senaste utgående"
              value={
                s.latestOutbound
                  ? `${s.latestOutbound.family} ${s.latestOutbound.code} · ${operatorLabel(s.latestOutbound.status)} · ${formatDate(s.latestOutbound.createdAt)}`
                  : "–"
              }
            />
            <Info
              label="Olösta ärenden / fel / negativa svar på meddelandet"
              value={`${s.unresolvedItems} / ${s.failedMessages} / ${s.negativeAperaks}`}
            />
            <Info
              label="Första produktionsutskicket"
              value={
                s.firstLiveSendApprovedAt
                  ? `Godkänd ${formatDate(s.firstLiveSendApprovedAt)}`
                  : "Väntar på godkännande"
              }
            />
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-950">
            Nästa rekommenderade steg
          </h3>
          <ul className="mt-4 space-y-2 text-sm leading-6 text-slate-700">
            {readiness.nextActions.map((action) => (
              <li key={action}>{readinessNotice(action, 'Granska hindren för driftsättning.')}<DiagnosticDetails allowed={canManageProduction}>{action}</DiagnosticDetails></li>
            ))}
          </ul>
          {readiness.latestDryRun.createdAt ? (
            <p className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-700">
              Senaste provkörning: {operatorLabel(readiness.latestDryRun.status)} ·{" "}
              {formatDate(readiness.latestDryRun.createdAt)}
            </p>
          ) : null}
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h3 className="text-lg font-semibold text-slate-950">
          Guidade åtgärder
        </h3>
        <div className="mt-5 grid gap-4 xl:grid-cols-3">
          <form
            action={runProductionReadinessAction}
            className="rounded-2xl border border-slate-200 bg-slate-50 p-4"
          >
            <input
              type="hidden"
              name="company_id"
              value={readiness.companyId}
            />
            <input type="hidden" name="redirect_to" value={returnPath} />
            <h4 className="font-semibold text-slate-950">
              Kontrollera beredskapen
            </h4>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Sparar kontrollen i historiken för driftsättning.
            </p>
            <button
              disabled={!canManageProduction}
              className="mt-4 rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
            >
              Kör kontroll
            </button>
          </form>

          <form
            action={runProductionDryRunAction}
            className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"
          >
            <input
              type="hidden"
              name="company_id"
              value={readiness.companyId}
            />
            <input type="hidden" name="redirect_to" value={returnPath} />
            <h4 className="font-semibold text-emerald-950">
              Provkör med produktionsinställningar
            </h4>
            <p className="mt-2 text-sm leading-6 text-emerald-800">
              Kontrollerar roll, meddelandetyp, kod och sändningsväg mot aktörsprovet och bolagets uppgifter. Inget skickas.
            </p>
            <div className="mt-3">
              <ProductionChoiceFields options={activationOptions} />
            </div>
            <button
              disabled={!canManageProduction}
              className="mt-4 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
            >
              Provkör
            </button>
          </form>

          <form
            action={approveFirstLiveSendAction}
            className="rounded-2xl border border-amber-200 bg-amber-50 p-4"
          >
            <input
              type="hidden"
              name="company_id"
              value={readiness.companyId}
            />
            <input type="hidden" name="redirect_to" value={returnPath} />
            <h4 className="font-semibold text-amber-950">Första produktionsutskicket</h4>
            <p className="mt-2 text-sm leading-6 text-amber-900">
              En plattformsadministratör måste godkänna det första utskicket i produktion.
            </p>
            <input aria-label="Skriv APPROVE FIRST LIVE SEND för att bekräfta"
              name="confirmation"
              placeholder="APPROVE FIRST LIVE SEND"
              className="mt-3 w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm"
            />
            <button
              disabled={
                !canManageProduction || readiness.blockingIssues.length > 0
              }
              className="mt-3 rounded-xl bg-amber-700 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
            >
              Godkänn första utskicket
            </button>
          </form>

          <form
            action={pauseProductionEdielAction}
            className="rounded-2xl border border-red-200 bg-red-50 p-4"
          >
            <input
              type="hidden"
              name="company_id"
              value={readiness.companyId}
            />
            <input type="hidden" name="redirect_to" value={returnPath} />
            <h4 className="font-semibold text-red-950">
              Pausa utskick i produktion
            </h4>
            <p className="mt-2 text-sm leading-6 text-red-800">
              Stoppar nya utskick i produktion. Inkommande meddelanden loggas fortfarande.
            </p>
            <input aria-label="Anledning"
              name="reason"
              placeholder="Anledning (valfri)"
              className="mt-3 w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-sm"
            />
            <button
              disabled={!canPause}
              className="mt-3 rounded-xl bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:bg-slate-400"
            >
              Pausa utskick
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
            <h4 className="font-semibold text-slate-950">Sätt i drift eller återuppta</h4>
            <p className="mt-2">
              En plattformsadministratör gör detta på bolagets driftsida.{" "}
              <Link href={`/admin/platform/go-live/${readiness.companyId}`} className="underline">
                Godkänn för produktion
              </Link>
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold text-slate-950">
            Historik för driftsättning
          </h3>
          <Link
            href={`/admin/platform/go-live/${readiness.companyId}/route-wizard`}
            className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Sändningsvägar för Ediel
          </Link>
        </div>
        <div className="mt-4 space-y-3">
          {readiness.auditEvents.length === 0 ? (
            <p className="text-sm text-slate-600">
              Ingen historik för driftsättning ännu.
            </p>
          ) : null}
          {readiness.auditEvents.map((event) => (
            <article
              key={event.id}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm"
            >
              <div className="font-semibold text-slate-950">
                {operatorLabel(event.eventType, "Drifthändelse")} · {operatorLabel(event.fromStatus)} →{" "}
                {operatorLabel(event.toStatus)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {formatDate(event.createdAt)}
              </div>
              <DiagnosticDetails allowed={canManageProduction}>
                {event.eventType} · {event.fromStatus} → {event.toStatus} · {event.reason}
              </DiagnosticDetails>
              {event.reason ? (
                <p className="mt-2 leading-6 text-slate-700">{operatorNotice(event.reason, "Granska uppgifterna för drifthändelsen.")}</p>
              ) : null}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
