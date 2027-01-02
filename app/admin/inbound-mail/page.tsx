import { mailStatus, mailEnvironment } from '@/lib/ui/mailLabels'
import Link from "next/link";
import vercelConfig from "@/vercel.json";
import { MAILBOX_POLL_PARTIAL, isMailboxPollPartialNotice } from "@/lib/inbound-mail/edielMailboxPoller.part-1";
import AdminHeader from "@/components/admin/AdminHeader";
import { requirePlatformAdminAccess } from "@/lib/admin/guards";
import type { Json } from "@/supabase/database.types";
import { listEdielImapRetries } from "@/lib/inbound-mail/edielImapScan";
import { supabaseService } from "@/lib/supabase/service";
import {
  deactivateSharedMailboxProfileAction,
  deleteSharedMailboxProfileAction,
  processInboundMailQueueAction,
  resumeEdielImapUidAction,
  runInboundMailEngineAction,
  saveSharedMailboxProfileAction,
} from "@/app/admin/inbound-mail/actions";
import SmimePayloadReattributionSection, { readSmimeReattributionDryRun } from "@/app/admin/inbound-mail/SmimePayloadReattributionSection";
import { listPlatformCompanies } from "@/lib/tenant/scope";

export const dynamic = "force-dynamic";

type MailboxRow = {
  id: string;
  mailbox_name: string | null;
  company_id: string | null;
  email_address: string | null;
  environment: string | null;
  is_active: boolean | null;
  is_shared_platform_mailbox: boolean;
  imap_host?: string | null;
  imap_port?: number | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_from?: string | null;
  smtp_to?: string | null;
  username?: string | null;
  secret_reference?: string | null;
  poll_interval_minutes: number | null;
  last_polled_at: string | null;
  last_successful_poll_at?: string | null;
  locked_at?: string | null;
  metadata?: Record<string, unknown> | null;
  last_error: string | null;
};

type PollRunRow = {
  id: string;
  environment: string | null;
  status: string | null;
  configured_mailboxes: number | null;
  due_mailboxes: number | null;
  skipped_locked: number | null;
  skipped_not_due: number | null;
  fetched_messages: number | null;
  stored_emails: number | null;
  deduped_emails: number | null;
  processed_jobs: number | null;
  failed_jobs: number | null;
  started_at: string | null;
  finished_at: string | null;
  errors_by_mailbox?: unknown;
  metadata?: Record<string, unknown> | null;
};

type InboundEmailRow = {
  id: string;
  company_id: string | null;
  mailbox_id: string | null;
  from_address: string | null;
  subject: string | null;
  received_at: string | null;
  processing_status: string | null;
  match_status: string | null;
  message_family?: string | null;
  message_code?: string | null;
  created_at: string;
};

type ParseRow = {
  id: string;
  inbound_email_message_id: string | null;
  message_family: string | null;
  message_code: string | null;
  parse_status: string | null;
  interchange_reference: string | null;
  transaction_reference: string | null;
  created_at: string;
};

function testPollingDisabled(run: PollRunRow) {
  return run.environment === "test" && run.configured_mailboxes === 0 && run.metadata?.mailboxStatus === "disabled";
}

function partialMailboxCount(metadata: unknown): number {
  if (!metadata || typeof metadata !== "object" || !("results" in metadata) || !Array.isArray(metadata.results)) return 0;
  return metadata.results.filter(result => result && typeof result === "object" && result.outcome === "partial").length;
}

const qualificationReviewLabels = {
  file_size_review: "E66-filer över 1 MB som behöver delas upp",
  request_review: "Kontrollera kopplingen till E73-begäran",
  sg11_format_review: "DTM+597 är inte tillåten för mängdtypen i SG11",
  mixed_prelinked_review: "Blandat meddelande med tidigare koppling",
  missing_peak_review: "Maxeffekt saknas",
  peak_energy_review: "Maxeffekt och energi i samma transaktion",
  separate_peak_review: "Separat energi kvarhållen",
  separate_energy_review: "Separat energi sparad",
  issuer_review: "Avsändaren eller mejlets äkthet behöver granskas",
} satisfies Record<keyof import("@/lib/inbound-mail/runDurableE66").QualificationReviewCounts, string>;

function answerQueueSummary(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || !("answerQueueWarning" in metadata)) return null;
  const warning = metadata.answerQueueWarning;
  if (!warning || typeof warning !== "object" || !("reason" in warning)) return null;
  const { waiting, oldestSeconds } = warning as Record<string, unknown>;
  if (warning.reason === "unavailable") return <p role="alert">Svarskön kunde inte kontrolleras. Kontrollera mottagningen och utkorgen.</p>;
  if (typeof waiting !== "number" || !Number.isSafeInteger(waiting) || waiting <= 0 ||
      typeof oldestSeconds !== "number" || !Number.isSafeInteger(oldestSeconds) || oldestSeconds < 0) return null;
  return <p role="alert" className="mt-1 font-medium text-amber-800">
    {oldestSeconds >= 1800 ? "Minst ett svar har väntat i 30 minuter." : "Risk för försenade svar."}{" "}
    Vid hämtningen väntade {waiting} meddelanden. Äldsta väntetid var {Math.floor(oldestSeconds / 60)} min.
    Kontrollera att svaren har gått iväg i utkorgen.
  </p>;
}

function qualificationReviewSummary(metadata: unknown) {
  if (!metadata || typeof metadata !== "object") return null;
  const counts = "e66QualificationReviews" in metadata ? metadata.e66QualificationReviews
    : "e66PeakReviews" in metadata ? metadata.e66PeakReviews : null;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) return null;
  // Older runs had four scopes. The scheduler now counts reviews across multiple rounds.
  let total = 0;
  const lines = Object.entries(qualificationReviewLabels).flatMap(([key, label]) => {
    const count = (counts as Record<string, unknown>)[key];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0) return [];
    total += count;
    return [label + ": " + count];
  });
  const verified = "e66QualificationReviewCount" in metadata
    ? Number.isSafeInteger(total) && metadata.e66QualificationReviewCount === total
    : total <= 4;
  return lines.length && verified ? (
    <div className="mt-1 font-medium text-amber-700">
      Mätvärden – kräver granskning
      {lines.map(line => <div key={line}>{line}</div>)}
    </div>
  ) : null;
}

const inboundCron = vercelConfig.crons.find(cron =>
  cron.path === "/api/internal/inbound-mail/cron?environment=production"
);

const formatMailboxTime = new Intl.DateTimeFormat("sv-SE", {
  dateStyle:"short",timeStyle:"short",timeZone:"Europe/Stockholm",
});

function nextMailboxAttempt(mailbox: MailboxRow): string {
  if (mailbox.is_active !== true || mailbox.locked_at) return "Tidpunkt ej fastställd. Brevlådan är inaktiv eller låst.";
  if (mailbox.environment !== "production" || mailbox.company_id !== null || mailbox.metadata?.scope !== "platform_shared") {
    return "Tidpunkt ej fastställd. Brevlådan ingår inte i produktionsschemat.";
  }
  const schedule = /^(\d+)-(\d+)\/(\d+) \* \* \* \*$/.exec(inboundCron?.schedule ?? "");
  const last = Date.parse(mailbox.last_polled_at ?? "");
  const interval = Number(mailbox.poll_interval_minutes || 10);
  if (!schedule || process.env.VERCEL_ENV !== "production" || !process.env.CRON_SECRET?.trim() || !mailbox.imap_host || !mailbox.username
      || !Number.isFinite(last) || !Number.isFinite(interval) || interval <= 0) {
    return "Tidpunkt ej fastställd. Kontrollera konfigurationen.";
  }
  const [, start, end, step] = schedule.map(Number);
  if (start > end || end > 59 || step < 1) return "Tidpunkt ej fastställd. Kontrollera schemat.";

  const minuteMs = 60_000;
  const earliest = Math.ceil(Math.max(Date.now() + 1, last + interval * minuteMs) / minuteMs) * minuteMs;
  for (let offset = 0; offset < 60; offset += 1) {
    const time = new Date(earliest + offset * minuteMs);
    const minute = time.getUTCMinutes();
    if (minute >= start && minute <= end && (minute - start) % step === 0) {
      const label = formatMailboxTime.format(time);
      return `Tidigast enligt konfigurerat schema ${label} (Stockholm).`;
    }
  }
  return "Tidpunkt ej fastställd. Kontrollera schemat.";
}

// OPS-1711-33: a failed count is unknown (null), never zero.
async function safeCount(table: string, filters: Record<string, string> = {}): Promise<number | null> {
  let query = supabaseService
    .from(table)
    .select("id", { count: "exact", head: true });
  for (const [key, value] of Object.entries(filters))
    query = query.eq(key, value);
  const { count, error } = await query;
  return error || typeof count !== "number" ? null : count;
}

async function safeOrCount(table: string, orFilter: string): Promise<number | null> {
  const { count, error } = await supabaseService
    .from(table)
    .select("id", { count: "exact", head: true })
    .or(orFilter);
  return error || typeof count !== "number" ? null : count;
}

function CountValue({ value }: { value: number | null }) {
  return value === null ? <>Okänt</> : <>{value}</>;
}

function CountUnavailable({ value }: { value: number | null }) {
  return value === null ? <p role="alert" className="mt-1 text-sm text-red-700">Antalet kunde inte läsas. Ladda om sidan en gång. Om felet kvarstår, kontakta driftansvarig och ange GRIDEX-INBOUND-READ.</p> : null;
}

function metadataText(mailbox: MailboxRow, key: string): string | null {
  const value = mailbox.metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function metadataBool(mailbox: MailboxRow, key: string, fallback: boolean): boolean {
  const value = mailbox.metadata?.[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return ["true", "1", "yes", "on"].includes(value.toLowerCase());
  return fallback;
}

function envName(reference: string | null | undefined): string {
  if (!reference) return "—";
  return reference.startsWith("env:") ? reference : `env:${reference}`;
}

export default async function InboundMailPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const admin = await requirePlatformAdminAccess();
  const query = (await props.searchParams) ?? {};
  const smimeReview = query.smime_reattribution === "review";
  const [smimeDryRun, smimeCompanies] = smimeReview
    ? await Promise.all([readSmimeReattributionDryRun(), listPlatformCompanies()])
    : [null, []];

  const [
    mailboxesResult,
    messagesResult,
    parseResult,
    pollRunsResult,
    totalMessages,
    manualReviewCount,
    failedMessageCount,
    failedJobCount,
  ] = await Promise.all([
    supabaseService
      .from("ediel_mailboxes")
      .select("id, mailbox_name, company_id, email_address, environment, is_active, is_shared_platform_mailbox, imap_host, imap_port, smtp_host, smtp_port, smtp_from, smtp_to, username, secret_reference, poll_interval_minutes, last_polled_at, last_successful_poll_at, locked_at, metadata, last_error, updated_at")
      .order("updated_at", { ascending: false })
      .limit(50),
    supabaseService
      .from("inbound_email_messages")
      .select("id, company_id, mailbox_id, from_address, subject, received_at, processing_status, match_status, message_family, message_code, created_at")
      .order("created_at", { ascending: false })
      .limit(25),
    supabaseService
      .from("inbound_ediel_parse_results")
      .select("id, inbound_email_message_id, message_family, message_code, parse_status, interchange_reference, transaction_reference, created_at")
      .order("created_at", { ascending: false })
      .limit(25),
    supabaseService
      .from("ediel_inbound_poll_runs")
      .select("id, environment, status, configured_mailboxes, due_mailboxes, skipped_locked, skipped_not_due, fetched_messages, stored_emails, deduped_emails, processed_jobs, failed_jobs, started_at, finished_at, errors_by_mailbox, metadata")
      .order("started_at", { ascending: false })
      .limit(10),
    safeCount("inbound_email_messages"),
    safeOrCount(
      "inbound_email_messages",
      "processing_status.eq.manual_review,match_status.eq.manual_review",
    ),
    safeCount("inbound_email_messages", { processing_status: "failed" }),
    safeOrCount("inbound_processing_jobs", "status.eq.failed,status.eq.retry"),
  ]);

  if (mailboxesResult.error || messagesResult.error || parseResult.error) {
    console.error("GRIDEX-INBOUND-READ", { section: "messages" });
    return <main className="p-6"><h1>Inkommande Ediel-mejl</h1>
      <p role="alert">Brevlådorna eller mejlen kunde inte läsas. Ladda om sidan en gång. Om felet kvarstår, kontakta driftansvarig och ange GRIDEX-INBOUND-READ.</p>
    </main>;
  }
  if (pollRunsResult.error) console.error("GRIDEX-INBOUND-READ", { section: "history" });
  if ([totalMessages, manualReviewCount, failedMessageCount, failedJobCount].includes(null)) {
    console.error("GRIDEX-INBOUND-READ", { section: "counts" });
  }

  const mailboxes = (mailboxesResult.data ?? []) as MailboxRow[];
  const sharedMailboxStatus = (environment: "test" | "production") => {
    const rows = mailboxes.filter((row) =>
      row.company_id === null && row.environment === environment &&
      (row.is_shared_platform_mailbox || row.metadata?.scope === "platform_shared"),
    );
    const mailbox = rows.find((row) => row.is_active && row.is_shared_platform_mailbox)
      ?? rows.find((row) => row.is_active) ?? rows[0];
    return {
      activeShared: Boolean(mailbox?.is_active && mailbox.is_shared_platform_mailbox),
      label: mailbox
        ? `${mailbox.is_active ? "Aktiv" : "Inaktiv"} · ${mailbox.is_shared_platform_mailbox ? "delning godkänd" : "delning ej godkänd"}`
        : "Ingen registrerad brevlåda i listan",
      address: mailbox?.email_address,
    };
  };
  const sharedTestMailbox = sharedMailboxStatus("test");
  const sharedProductionMailbox = sharedMailboxStatus("production");
  const pollRunsUnavailable = Boolean(pollRunsResult.error);
  const pollRuns = pollRunsUnavailable
    ? []
    : ((pollRunsResult.data ?? []) as PollRunRow[]);
  const messages = (messagesResult.data ?? []) as InboundEmailRow[];
  const parseRows = (parseResult.data ?? []) as ParseRow[];
  const parseByMessageId = new Map(
    parseRows.map((row) => [row.inbound_email_message_id, row]),
  );
  const failedCount = failedMessageCount === null || failedJobCount === null ? null : failedMessageCount + failedJobCount;

  const delayedSources = mailboxes.flatMap(mailbox => listEdielImapRetries(mailbox.metadata as Json)
    .map(retry => ({...retry,mailbox})));

  return (
    <div>
      <AdminHeader
        title="Inkommande Ediel-mejl"
        subtitle="Hantera brevlådor, originalmeddelanden och osäkra matchningar. Endast för plattformsadministratörer."
        userEmail={admin.email}
        workspaceMode="platform"
      />

      <main className="space-y-6 px-6 py-6 sm:px-8">
        {delayedSources.length > 0 && (
          <section className="rounded-3xl border border-amber-200 bg-white p-5">
            <h2 className="font-semibold text-slate-950">Väntande Ediel-original</h2>
            <ul className="mt-3 space-y-2">
              {delayedSources.map(({mailbox,scope,uidValidity,uid,attempts,nextAttemptAt,reviewRequired}) => (
                <li key={mailbox.id+scope+uid} className="flex flex-wrap items-center justify-between gap-3">
                  <span>{mailbox.mailbox_name ?? mailbox.id} · UID {uid} · UID-period {uidValidity} · {attempts} försök ·{" "}
                    {reviewRequired ? "Granskning krävs" : nextAttemptAt ? (
                      <>Nästa försök tidigast <time dateTime={nextAttemptAt}>{formatMailboxTime.format(new Date(nextAttemptAt))}</time> (Stockholm)</>
                    ) : "Tidpunkt för nästa försök ej fastställd"}
                  </span>
                  {mailbox.is_active && (
                    <form action={resumeEdielImapUidAction}>
                      <input type="hidden" name="mailbox_id" value={mailbox.id} />
                      <input type="hidden" name="scope" value={scope} />
                      <input type="hidden" name="uid" value={uid} />
                      <button type="submit" className="rounded-lg border px-3 py-1">Läs om exakt original</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
                Hantering
              </p>
              <h2 className="mt-2 text-lg font-semibold text-slate-950">
                Hämta mejl och bearbeta kön
              </h2>
              <p className="mt-1 text-sm text-slate-700">
                Den delade brevlådan i drift kontrolleras automatiskt varannan minut och testbrevlådan var femte. För
                aktörsprov i Edielportalen använder du knappen för aktörsprov och drift. När du hämtar mejl själv tar vi även med nyligen
                lästa mejl och lämnar läsmarkeringen oförändrad.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <form action={runInboundMailEngineAction}>
                <input type="hidden" name="environment" value="production" />
                <button className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-emerald-950/10 hover:bg-emerald-800">
                  Hämta mejl för aktörsprov och drift
                </button>
              </form>
              <form action={runInboundMailEngineAction}>
                <input type="hidden" name="environment" value="test" />
                <button className="rounded-2xl border border-emerald-100 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">
                  Hämta mejl för tekniska prov
                </button>
              </form>
              <form action={processInboundMailQueueAction}>
                <button className="rounded-2xl border border-emerald-100 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">
                  Bearbeta kön
                </button>
              </form>
              <Link
                href="/admin/inbound-mail/diagnostics"
                className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Kontrollera inkommande post
              </Link>
            </div>
          </div>
        </section>
        <SmimePayloadReattributionSection
          outcome={smimeDryRun}
          companyNames={new Map(smimeCompanies.map((company) => [company.id, company.name]))}
        />

        <section className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
            Inställningar
          </p>
          <h2 className="mt-2 text-lg font-semibold text-slate-950">
            Delad Ediel-brevlåda per miljö
          </h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-700">
            Spara bara en hänvisning till lösenordet. Systemet väljer bolag
            utifrån innehållet i EDIFACT-meddelandet.
          </p>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div
              className={`rounded-2xl border p-4 text-sm ${sharedTestMailbox.activeShared ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}
            >
              <p className="font-semibold">
                Testbrevlåda · {sharedTestMailbox.label}
              </p>
              <p className="mt-1">
                {sharedTestMailbox.address ??
                  "Ingen testadress visas."}
              </p>
            </div>
            <div
              className={`rounded-2xl border p-4 text-sm ${sharedProductionMailbox.activeShared ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}
            >
              <p className="font-semibold">
                Produktionsbrevlåda ·{" "}
                {sharedProductionMailbox.label}
              </p>
              <p className="mt-1">
                {sharedProductionMailbox.address ??
                  "Ingen produktionsadress visas."}
              </p>
            </div>
          </div>

          <form
            action={saveSharedMailboxProfileAction}
            className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3"
          >
            <label className="grid gap-1">
              <span className="text-xs font-semibold text-slate-700">
                Miljö
              </span>
              <select
                name="environment"
                defaultValue="production"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
              >
                <option value="test">Test</option>
                <option value="production">Produktion</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold text-slate-700">
                Brevlådans namn
              </span>
              <input
                name="mailbox_name"
                defaultValue="Gridex shared Ediel mailbox"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
                required
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold text-slate-700">
                E-postadress
              </span>
              <input
                name="email_address"
                type="email"
                placeholder="ediel@gridex.se"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
                required
              />
            </label>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 xl:col-span-3">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Inkommande mejl</p>
              <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Adress för inkommande mejl</span>
                  <input name="imap_host" defaultValue="imap.strato.de" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" required />
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Portnummer</span>
                  <input name="imap_port" type="number" defaultValue={993} className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" required />
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Mapp för inkommande mejl</span>
                  <input name="imap_folder" defaultValue="INBOX" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" required />
                </label>
                <label className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700">
                  <input name="imap_secure" type="checkbox" defaultChecked /> Använd krypterad anslutning
                </label>
                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Användarnamn för inkommande mejl</span>
                  <input name="username" placeholder="ediel@gridex.se" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" required />
                </label>
                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Namn på det sparade lösenordet</span>
                  <input name="secret_reference" defaultValue="env:EDIEL_IMAP_PASS" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" required />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 xl:col-span-3">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Utgående mejl</p>
              <p className="mt-1 text-xs text-slate-600">Här sparar du inställningar för den delade brevlådan. Ediel-utskick använder serverns SMTP-inställningar om sändningsvägen saknar egna inställningar.</p>
              <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Server för utgående mejl</span>
                  <input name="smtp_host" defaultValue="smtp.strato.de" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Port för utgående mejl</span>
                  <input name="smtp_port" type="number" defaultValue={465} className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
                <label className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700">
                  <input name="smtp_secure" type="checkbox" defaultChecked /> Använd krypterad anslutning
                </label>
                <label className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-700">Förvald mottagare för utgående mejl</span>
                  <input name="smtp_to" placeholder="tomt = meddelandeväg styr" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Avsändare för utgående mejl</span>
                  <input name="smtp_from" placeholder="ediel@gridex.se" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Användarnamn för utgående mejl</span>
                  <input name="smtp_username" placeholder="ediel@gridex.se" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
                <label className="grid gap-1 md:col-span-4">
                  <span className="text-xs font-semibold text-slate-700">Hänvisning till lösenord för utgående mejl</span>
                  <input name="smtp_secret_reference" defaultValue="env:EDIEL_SMTP_PASS" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                </label>
              </div>
            </div>
            <div className="xl:col-span-3">
              <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">
                Spara delad brevlåda
              </button>
            </div>
          </form>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
              Inkommande mejl
            </p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">
              <CountValue value={totalMessages} />
            </p>
            <CountUnavailable value={totalMessages} />
            <p className="mt-1 text-sm text-slate-700">
              Sparade originalmejl och EDIFACT-meddelanden.
            </p>
          </div>
          <div className="rounded-3xl border border-amber-100 bg-white p-5 shadow-sm shadow-amber-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
              Manuell granskning
            </p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">
              <CountValue value={manualReviewCount} />
            </p>
            <CountUnavailable value={manualReviewCount} />
            <p className="mt-1 text-sm text-slate-700">
              Kontrollera kopplingen till bolag, kund och begäran.
            </p>
          </div>
          <div className="rounded-3xl border border-red-100 bg-white p-5 shadow-sm shadow-red-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-red-700">
              Fel
            </p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">
              <CountValue value={failedCount} />
            </p>
            <CountUnavailable value={failedCount} />
            <p className="mt-1 text-sm text-slate-700">
              Mejl eller jobb i kön som behöver åtgärd.
            </p>
          </div>
        </section>

        <section className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
                Brevlådor
              </p>
              <h2 className="mt-2 text-lg font-semibold text-slate-950">
                Aktiva Ediel-brevlådor
              </h2>
            </div>
            <span className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              Delade Ediel-brevlådor kontrolleras varannan minut i drift och var femte i test
            </span>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {mailboxes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-4 text-sm text-slate-700">
                Inga brevlådor finns ännu.
              </div>
            ) : (
              mailboxes.map((mailbox) => {
                const imapFolder = metadataText(mailbox, "imap_folder") ?? "INBOX";
                const smtpUsername = metadataText(mailbox, "smtp_username") ?? mailbox.smtp_from ?? mailbox.email_address;
                const smtpSecretReference = metadataText(mailbox, "smtp_secret_reference");
                const imapSecure = metadataBool(mailbox, "imap_secure", (mailbox.imap_port ?? 993) === 993);
                const smtpSecure = metadataBool(mailbox, "smtp_secure", (mailbox.smtp_port ?? 465) === 465);
                return (
                <div
                  key={mailbox.id}
                  className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-950">
                        {mailbox.mailbox_name ??
                          mailbox.email_address ??
                          mailbox.id}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {mailEnvironment(mailbox.environment)} ·{" "}
                        {mailbox.poll_interval_minutes ?? 5} min ·{" "}
                        {mailbox.metadata?.scope === 'platform_shared' ? 'Delad' : mailbox.company_id ? 'Bolagsspecifik' : 'Omfattning behöver kontrolleras'}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-1 text-xs font-semibold ${mailbox.is_active ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}
                    >
                      {mailbox.is_active ? "Aktiv" : "Inaktiv"}
                    </span>
                  </div>

                  <div className="mt-3 rounded-xl bg-white p-3 text-xs text-slate-700">
                    <p className="font-bold text-slate-900">Inkommande mejl</p>
                    <p>Server: {mailbox.imap_host ?? "saknas"}:{mailbox.imap_port ?? 993} · {imapSecure ? "Krypterad anslutning" : "Okrypterad anslutning"}</p>
                    <p>Användarnamn: {mailbox.username ?? "saknas"}</p>
                    <p>Mapp: {imapFolder}</p>
                    <p>Lösenordshänvisning: {envName(mailbox.secret_reference)}</p>
                  </div>

                  <div className="mt-3 rounded-xl bg-white p-3 text-xs text-slate-700">
                    <p className="font-bold text-slate-900">Utgående mejl</p>
                    <p>Server: {mailbox.smtp_host ?? "saknas"}:{mailbox.smtp_port ?? 465} · {smtpSecure ? "SSL/TLS" : "utan SSL"}</p>
                    <p>Från: {mailbox.smtp_from ?? mailbox.email_address ?? "saknas"}</p>
                    <p>Användarnamn: {smtpUsername ?? "saknas"}</p>
                    <p>Lösenordshänvisning: {envName(smtpSecretReference)}</p>
                  </div>

                  <p className="mt-3 text-xs text-slate-600">
                    Senast kontrollerad: {mailbox.last_polled_at ?? "—"}
                  </p>
                  {mailbox.last_successful_poll_at ? (
                    <p className="mt-1 text-xs text-emerald-700">
                      Senaste fullständiga hämtning: {mailbox.last_successful_poll_at}
                    </p>
                  ) : null}
                  {mailbox.locked_at ? (
                    <p className="mt-1 text-xs font-medium text-amber-700">
                      Låst sedan: {mailbox.locked_at}
                    </p>
                  ) : null}
                  {isMailboxPollPartialNotice(mailbox.last_error) ? (
                    <p className="mt-2 text-xs font-medium text-amber-700">
                      {MAILBOX_POLL_PARTIAL} Kvarvarande brev behöver tas emot på nytt.
                      <span className="block">{nextMailboxAttempt(mailbox)}</span>
                      <a className="underline" href="#poll-runs">Se körningshistoriken</a>
                    </p>
                  ) : mailbox.last_error ? (
                    <p className="mt-2 text-xs font-medium text-red-700">
                      Ett fel uppstod. Kontrollera brevlådans anslutning och körningshistorik.
                    </p>
                  ) : null}

                  <div className="mt-4 grid gap-2">
                    <form action={saveSharedMailboxProfileAction} className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3">
                      <input type="hidden" name="mailbox_id" value={mailbox.id} />
                      <input type="hidden" name="environment" value={mailbox.environment ?? "production"} />
                      <input type="hidden" name="mailbox_name" value={mailbox.mailbox_name ?? "Gridex shared Ediel mailbox"} />
                      <input type="hidden" name="email_address" value={mailbox.email_address ?? ""} />
                      <input type="hidden" name="imap_host" value={mailbox.imap_host ?? "imap.strato.de"} />
                      <input type="hidden" name="imap_port" value={mailbox.imap_port ?? 993} />
                      <input type="hidden" name="imap_folder" value={imapFolder} />
                      <input type="hidden" name="imap_secure" value={imapSecure ? "true" : "false"} />
                      <input type="hidden" name="username" value={mailbox.username ?? mailbox.email_address ?? ""} />
                      <input type="hidden" name="secret_reference" value={mailbox.secret_reference ?? "env:EDIEL_IMAP_PASS"} />
                      <input type="hidden" name="smtp_host" value={mailbox.smtp_host ?? "smtp.strato.de"} />
                      <input type="hidden" name="smtp_port" value={mailbox.smtp_port ?? 465} />
                      <input type="hidden" name="smtp_secure" value={smtpSecure ? "true" : "false"} />
                      <input type="hidden" name="smtp_from" value={mailbox.smtp_from ?? mailbox.email_address ?? ""} />
                      <input type="hidden" name="smtp_username" value={smtpUsername ?? ""} />
                      <input type="hidden" name="smtp_secret_reference" value={smtpSecretReference ?? "env:EDIEL_SMTP_PASS"} />
                      <button className="rounded-xl border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50">
                        Återaktivera/spara om
                      </button>
                    </form>
                    <form action={deactivateSharedMailboxProfileAction}>
                      <input type="hidden" name="mailbox_id" value={mailbox.id} />
                      <button className="w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50">
                        Avaktivera
                      </button>
                    </form>
                    <form action={deleteSharedMailboxProfileAction} className="flex gap-2">
                      <input type="hidden" name="mailbox_id" value={mailbox.id} />
                      <input aria-label="Skriv DELETE" name="confirm_delete" placeholder="Skriv DELETE" className="min-w-0 flex-1 rounded-xl border border-red-200 px-3 py-2 text-xs" />
                      <button className="rounded-xl bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800">
                        Radera
                      </button>
                    </form>
                  </div>
                </div>
              );
              })
            )}
          </div>
        </section>

        <section id="poll-runs" className="overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm shadow-emerald-950/5">
          <div className="border-b border-slate-100 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
              Cron health
            </p>
            <h2 className="mt-2 text-lg font-semibold text-slate-950">
              Senaste hämtningar
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-emerald-50/60 text-left text-xs font-semibold uppercase tracking-[0.14em] text-emerald-800">
                <tr>
                  <th className="px-4 py-3">Miljö</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Brevlådor</th>
                  <th className="px-4 py-3">Mail</th>
                  <th className="px-4 py-3">Jobb</th>
                  <th className="px-4 py-3">Detalj</th>
                  <th className="px-4 py-3">Start</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pollRunsUnavailable ? (
                  <tr>
                    <td colSpan={7} role="alert" className="px-4 py-6 text-center text-red-700">
                      Hämtningshistoriken kunde inte läsas. Ladda om sidan en gång. Om felet kvarstår, kontakta driftansvarig och ange GRIDEX-INBOUND-READ.
                    </td>
                  </tr>
                ) : pollRuns.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-6 text-center text-slate-600"
                    >
                      Inga hämtningar har registrerats ännu.
                    </td>
                  </tr>
                ) : null}
                {pollRuns.map((run) => (
                  <tr key={run.id}>
                    <td className="px-4 py-3">{mailEnvironment(run.environment)}</td>
                    <td className="px-4 py-3">{testPollingDisabled(run) && run.status === "success" ? "Avstängd" : mailStatus(run.status)}</td>
                    <td className="px-4 py-3">
                      {run.configured_mailboxes ?? 0} konfigurerade ·{" "}
                      {run.due_mailboxes ?? 0} aktuella · {run.skipped_locked ?? 0}{" "}
                      låsta · {run.skipped_not_due ?? 0} ännu inte aktuella
                    </td>
                    <td className="px-4 py-3">
                      {run.fetched_messages ?? 0} hämtade ·{" "}
                      {run.stored_emails ?? 0} sparade ·{" "}
                      {run.deduped_emails ?? 0} dubbletter
                    </td>
                    <td className="px-4 py-3">
                      {run.processed_jobs ?? 0} behandlade ·{" "}
                      {run.failed_jobs ?? 0} misslyckade
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {Array.isArray((run.metadata as Record<string, unknown> | null)?.results)
                        ? `${((run.metadata as Record<string, unknown>).results as unknown[]).length} brevlåderesultat`
                        : "—"}
                      {testPollingDisabled(run) ? (
                        <p>Hämtning av testmejl är avstängd. Det saknas en aktiv delad testbrevlåda.</p>
                      ) : null}
                      {answerQueueSummary(run.metadata)}
                      {qualificationReviewSummary(run.metadata)}
                      {partialMailboxCount(run.metadata) > 0 ? (
                        <div className="mt-1 font-medium text-amber-700">
                          {partialMailboxCount(run.metadata)} med delvis lyckad mottagning
                        </div>
                      ) : null}
                      {(run.metadata as Record<string, unknown> | null)?.configurationError ? (
                        <div className="mt-1 font-medium text-red-700">
                          Inställningarna kunde inte användas. Kontrollera brevlådorna för den valda miljön.
                        </div>
                      ) : null}
                      {Array.isArray((run.metadata as Record<string, unknown> | null)?.autoProcessErrors) &&
                      (((run.metadata as Record<string, unknown>).autoProcessErrors as unknown[]).length > 0) ? (
                        <div className="mt-1 font-medium text-amber-700">
                          Fel vid automatisk behandling: {((run.metadata as Record<string, unknown>).autoProcessErrors as unknown[]).length}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">{run.started_at ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm shadow-emerald-950/5">
          <div className="border-b border-slate-100 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
              Inkommande
            </p>
            <h2 className="mt-2 text-lg font-semibold text-slate-950">
              Senaste mejl och tolkningar
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-emerald-50/60 text-left text-xs font-semibold uppercase tracking-[0.14em] text-emerald-800">
                <tr>
                  <th className="px-4 py-3">Mail</th>
                  <th className="px-4 py-3">Typ</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Referenser</th>
                  <th className="px-4 py-3 text-right">Öppna</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {messages.map((message) => {
                  const parsed = parseByMessageId.get(message.id);
                  return (
                    <tr key={message.id}>
                      <td className="px-4 py-4">
                        <div className="font-semibold text-slate-950">
                          {message.subject ?? "Utan ämne"}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {message.from_address ?? "okänd avsändare"} ·{" "}
                          {message.received_at ?? message.created_at}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-slate-700">
                        {parsed?.message_family ?? "—"}{" "}
                        {parsed?.message_code ?? ""}
                      </td>
                      <td className="px-4 py-4 text-slate-700">
                        {mailStatus(message.processing_status ?? "received")} ·{" "}
                        {mailStatus(message.match_status ?? "not_checked")}
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-600">
                        <div>UNB: {parsed?.interchange_reference ?? "—"}</div>
                        <div>
                          TN/ACW: {parsed?.transaction_reference ?? "—"}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right">
                        <Link
                          href={`/admin/inbound-mail/${message.id}`}
                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Visa
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
