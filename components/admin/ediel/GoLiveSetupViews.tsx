import { plainStaffText } from "@/lib/ui/plainStaffText";
import { DiagnosticDetails } from "@/components/admin/ediel/OperatorFeedback";
import Link from "next/link";
import type { ReactNode } from "react";
import type {
  GoLiveRouteSimulation,
  GoLiveSetupSummary,
  GoLiveSetupStatus,
} from "@/lib/ediel/platformGoLive";

function setupNotice(text: string) {
  switch (text) {
    case "Tenantens grundkonfiguration är redo. Kör route-simulering och dry run innan första live-send.":
      return "Bolagets uppgifter är klara. Prova anslutningen och gör en provkörning före första utskicket.";
    case "Tenantens Ediel-ID saknas.":
    case "Bolaget saknar production Ediel-ID i aktiv actor setting.":
      return "Ange bolagets Edielnummer för drift.";
    case "PRODAT är inte aktiverat för produktion ännu.":
      return "Aktivera anslutningen för avtalsärenden.";
    case "UTILTS är inte aktiverat för produktion ännu.":
      return "Aktivera anslutningen för mätvärden.";
    case "Production mailbox/transport saknas eller är inte aktiv.":
      return "Kontrollera att brevlådan är aktiv.";
    case "Fast motpart saknar receiver Ediel-ID.":
      return "Ange mottagarens Edielnummer.";
    case "Application Reference saknas.":
      return "Ange en referens för meddelandet.";
    default:
      if (text.startsWith("Hemsida/API saknar publicerat avtal.")) return "Publicera ett avtal för hemsidan och Mina sidor. Bolagets övriga arbete kan fortsätta.";
      return plainStaffText(text, "Kontrollera bolagets uppgifter inför driftstarten.");
  }
}

function SetupNotice({ item, technical }: { item: string; technical: boolean }) {
  const text = setupNotice(item);
  return (
    <li>
      {text}
      {text !== item && <DiagnosticDetails allowed={technical}>{item}</DiagnosticDetails>}
    </li>
  );
}

function statusLabel(status: GoLiveSetupStatus): string {
  if (status === "ready") return "Redo";
  if (status === "manual_review_required") return "Granska";
  return "Blockerad";
}

function statusTone(status: GoLiveSetupStatus): string {
  if (status === "ready")
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "manual_review_required")
    return "border-amber-200 bg-amber-50 text-amber-900";
  return "border-red-200 bg-red-50 text-red-800";
}

function boolTone(value: boolean): string {
  return value
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : "border-red-200 bg-red-50 text-red-800";
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span
      className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${tone}`}
    >
      {children}
    </span>
  );
}

function CheckCard({
  label,
  value,
  description,
}: {
  label: string;
  value: boolean;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-950">{label}</h3>
        <Badge tone={boolTone(value)}>{value ? "Klar" : "Saknas"}</Badge>
      </div>
      <p className="mt-2 text-sm leading-6 text-slate-700">{description}</p>
    </div>
  );
}

function Info({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="mt-1 break-words text-sm font-bold text-slate-950">
        {value || "–"}
      </div>
    </div>
  );
}

function transportLabel(mode: GoLiveRouteSimulation["transportMode"]): string {
  if (mode === "shared_platform_mailbox") return "Gridex gemensamma brevlåda";
  if (mode === "company_specific_mailbox") return "Bolagets egen brevlåda";
  return "Saknas";
}

function RouteSimulationCard({
  simulation,
  technical,
}: {
  technical: boolean;
  simulation: GoLiveRouteSimulation;
}) {
  const transportReady = simulation.transportMode !== "missing";
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-700">
            Prova meddelandevägen
          </p>
          <h2 className="mt-2 text-xl font-black text-slate-950">
            Aktivera avtalsärenden med automatiskt val av mottagare
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
            Bolagets nummer i Ediel visar vem som skickar. Systemet väljer den verifierade nätägaren för kundens anläggning. Gridex gemensamma brevlåda används för utskicket.
          </p>
        </div>
        <Badge
          tone={
            simulation.blockers.length > 0
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }
        >
          {simulation.blockers.length > 0 ? "Blockerad" : "Kan simuleras"}
        </Badge>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Info
          label="Avsändarens nummer i Ediel"
          value={
            <span className="font-mono text-xs">
              {simulation.senderEdielId ?? "–"}
            </span>
          }
        />
        <Info
          label="Extra avsändaradress"
          value={simulation.senderSubAddress ?? "Ingen extra adress"}
        />
        <Info
          label="Mottagare"
          value="Automatiskt via kundens verifierade nätägare"
        />
        <Info label="Kvittens" value="Tekniskt kvitto och besked om innehållet" />
        <Info
          label="Skyddad förbindelse via Gridex"
          value={transportReady ? "Redo" : "Saknas"}
        />
        <Info
          label="Mottagarcertifikat"
          value="Kontrolleras per nätägare vid sändning"
        />
        <Info
          label="Kryptering"
          value={
            simulation.encryptionRequired
              ? "Meddelanden om avtal är krypterade i drift"
              : "Ej krav"
          }
        />
        <Info label="Brevlåda" value={transportLabel(simulation.transportMode)} />
      </div>

      <DiagnosticDetails allowed={technical} title="Visa tekniska detaljer">
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Info label="Typ av meddelande" value={simulation.messageFamily} />
          <Info label="Process" value={simulation.processType} />
          <Info label="Härifrån hämtas mottagaren" value={simulation.receiverSource} />
          <Info
            label="Fast mottagare"
            value={simulation.receiverEdielId ?? "Dynamisk via nätägare/process"}
          />
          <Info
            label="Extra mottagaradress"
            value={simulation.receiverSubAddress ?? "Bara om anslutningen kräver det"}
          />
          <Info
            label="Referens för meddelandet"
            value={simulation.applicationReference ?? "–"}
          />
          <Info label="Brevlåda" value={transportLabel(simulation.transportMode)} />
          <Info
            label="Krypteringspolicy"
            value={
              simulation.encryptionRequired
                ? "Krävs för avtalsärenden i drift"
                : "Ej krav"
            }
          />
        </div>
      </DiagnosticDetails>
    </section>
  );
}

export function GoLiveSetupOverview({
  summaries,
}: {
  summaries: GoLiveSetupSummary[];
}) {
  const ready = summaries.filter(
    (summary) => summary.status === "ready",
  ).length;
  const review = summaries.filter(
    (summary) => summary.status === "manual_review_required",
  ).length;
  const blocked = summaries.filter(
    (summary) => summary.status === "blocked",
  ).length;

  return (
    <section className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <Info label="Bolag" value={summaries.length} />
        <Info label="Redo" value={ready} />
        <Info label="Granska" value={review} />
        <Info label="Blockerade" value={blocked} />
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">
              Inställningar inför start
            </p>
            <h2 className="mt-2 text-xl font-black text-slate-950">
              Bolagets startkontroll
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
              Kontrollera avtalsärenden, kundtjänst och hemsida var för sig. Hemsidan kräver publicerade avtal och en anslutning. När du lägger in en kund väljer systemet mottagare utifrån ärendet och den verifierade motparten.
            </p>
          </div>
        </div>

        <div className="mt-6 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Bolag</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Ediel</th>
                <th className="px-4 py-3">Meddelandevägar</th>
                <th className="px-4 py-3">Juridik</th>
                <th className="px-4 py-3">Nästa steg</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summaries.map((summary) => (
                <tr key={summary.companyId} className="align-top">
                  <td className="px-4 py-4">
                    <Link
                      href={`/admin/platform/go-live/${summary.companyId}`}
                      className="font-bold text-slate-950 hover:text-emerald-700"
                    >
                      {summary.companyName ?? "Bolag utan namn"}
                    </Link>
                    <div className="mt-1 text-xs text-slate-500">
                      Klart till {summary.score} %
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <Badge tone={statusTone(summary.status)}>
                      {statusLabel(summary.status)}
                    </Badge>
                  </td>
                  <td className="px-4 py-4 text-xs leading-6 text-slate-700">
                    <div>
                      Ediel:{" "}
                      <span className="font-mono">
                        {summary.edielId ?? "–"}
                      </span>
                    </div>
                    <div>
                      Balansansvarig{" "}
                      <span className="font-mono">
                        {summary.brpEdielId ?? "–"}
                      </span>
                    </div>
                    <div>
                      Extra avsändaradress: {summary.senderSubAddress ?? "Behövs normalt inte"}
                    </div>
                  </td>
                  <td className="px-4 py-4 text-xs leading-6 text-slate-700">
                    <div>
                      Avtalsärenden {summary.hasProdatRoute ? "klar" : "saknas"}
                    </div>
                    <div>
                      Mätvärden {summary.hasUtiltsRoute ? "klar" : "saknas"}
                    </div>
                    <div>
                      Brevlåda:{" "}
                      {transportLabel(summary.sharedMailboxMode)}
                    </div>
                  </td>
                  <td className="px-4 py-4 text-xs leading-6 text-slate-700">
                    <div>
                      Villkor: {summary.legal.terms ? "klar" : "saknas"}
                    </div>
                    <div>
                      Integritet:{" "}
                      {summary.legal.privacy_policy ? "klar" : "saknas"}
                    </div>
                    <div>
                      Ångerrätt/fullmakt:{" "}
                      {summary.legal.withdrawal &&
                      summary.legal.power_of_attorney
                        ? "klar"
                        : "saknas"}
                    </div>
                  </td>
                  <td className="px-4 py-4 text-xs leading-6 text-slate-700">
                    {summary.nextActions.slice(0, 2).map((action) => (
                      <div key={action}>{action}</div>
                    ))}
                  </td>
                </tr>
              ))}
              {summaries.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-sm text-slate-500"
                  >
                    Inga bolag hittades.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export function CompanyGoLiveSetupPanel({
  summary,
  technical = false,
}: {
  technical?: boolean;
  summary: GoLiveSetupSummary;
}) {
  return (
    <section className="space-y-6">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">
              Bolagets inställningar
            </p>
            <h2 className="mt-2 text-2xl font-black text-slate-950">
              {summary.companyName ?? "Bolag"} · korrekt Ediel-grund
            </h2>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
              Ange bolagets nummer i Ediel, balansansvarig och avsändare. Kontrollera brevlåda, meddelandevägar och villkor. Hemsidan kontrolleras separat. Extra adresser krävs bara för vissa anslutningar.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={statusTone(summary.status)}>
              {statusLabel(summary.status)}
            </Badge>
            <Badge tone="border-slate-200 bg-slate-50 text-slate-700">
              Klart till {summary.score} %
            </Badge>
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Info
            label="Bolagets nummer i Ediel"
            value={
              <span className="font-mono text-xs">
                {summary.edielId ?? "–"}
              </span>
            }
          />
          <Info
            label="Balansansvarig"
            value={
              <span className="font-mono text-xs">
                {summary.brpEdielId ?? "–"}
              </span>
            }
          />
          <Info
            label="Extra mottagaradress"
            value={
              summary.receiverSubAddressPolicy === "not_required_by_default"
                ? "Bolaget behöver normalt ingen extra adress"
                : summary.receiverSubAddressPolicy === "route_specific" ? "Beror på anslutningen" : "Obligatorisk adress saknas"
            }
          />
          <Info
            label="Mottagare"
            value={
              summary.routeResolutionMode === "automatic"
                ? "Automatiskt via kundens nätägare/process"
                : "Kräver granskning"
            }
          />
          <Info
            label="Brevlåda"
            value={
              transportLabel(summary.sharedMailboxMode)
            }
          />
          <Info
            label="Avsändare"
            value={
              summary.hasSenderIdentity ? "Verifierad" : "Saknas/ej verifierad"
            }
          />
          <Info
            label="Hemsidan"
            value={summary.hasPublishedContracts ? "Publicerade avtal finns" : "Separat webbkrav"}
          />
          <Info
            label="Avtalsärenden och mätvärden"
            value={`${summary.hasProdatRoute ? "Avtalsärenden klara" : "Avtalsärenden saknas"} · ${summary.hasUtiltsRoute ? "Mätvärden klara" : "Mätvärden saknas"}`}
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <CheckCard
          label="Villkor"
          value={summary.legal.terms}
          description="Bolagets allmänna avtalsvillkor är publicerade."
        />
        <CheckCard
          label="Integritet"
          value={summary.legal.privacy_policy}
          description="Publicerad integritetspolicy finns för kundens godkännande."
        />
        <CheckCard
          label="Ångerrätt"
          value={summary.legal.withdrawal}
          description="Informationen om ångerrätt kan visas och sparas."
        />
        <CheckCard
          label="Fullmakt"
          value={summary.legal.power_of_attorney}
          description="Fullmakten kan accepteras separat, inte bara i villkoren."
        />
        <CheckCard
          label="Prisvillkor"
          value={summary.legal.price_terms}
          description="Prisvillkoren finns med när kunden skriver under avtalet."
        />
      </div>

      <RouteSimulationCard simulation={summary.routeSimulation} technical={technical} />

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-3xl border border-red-200 bg-red-50 p-6 text-red-950 shadow-sm">
          <h3 className="text-lg font-bold">Hinder för start</h3>
          <ul className="mt-3 space-y-2 text-sm leading-6">
            {summary.blockers.length === 0 ? (
              <li>Inga hinder för start.</li>
            ) : (
              summary.blockers.map((item) => <SetupNotice key={item} item={item} technical={technical} />)
            )}
          </ul>
        </div>
        <div className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950 shadow-sm">
          <h3 className="text-lg font-bold">Granskning</h3>
          <ul className="mt-3 space-y-2 text-sm leading-6">
            {summary.warnings.length === 0 ? (
              <li>Inga varningar.</li>
            ) : (
              summary.warnings.map((item) => <SetupNotice key={item} item={item} technical={technical} />)
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
