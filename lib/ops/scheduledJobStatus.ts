import vercel from '@/vercel.json'

const advice: Record<string, [string, string]> = {
  '/api/internal/inbound-mail/cron?environment=production': [
    'Inkommande nätägarsvar',
    'Kontrollera inkorgen för drift och det senaste mottagna svaret.',
  ],
  '/api/internal/inbound-mail/cron?environment=test': [
    'Inkommande provsvar',
    'Kontrollera inkorgen för prov och den senast lästa posten.',
  ],
  '/api/cron/ediel/drift-alarms?environment=production': [
    'Driftlarm för Ediel',
    'Kontrollera försenade svar och driftkontots behörighet.',
  ],
  '/api/ediel/outbox/process': [
    'Utgående Ediel-meddelanden',
    'Kontrollera utkorgen och kvittenserna innan du försöker igen.',
  ],
  '/api/internal/email/outbox/process': [
    'Bolagens e-post',
    'Kontrollera e-postkön och leveranskvittona före ett nytt försök.',
  ],
  '/api/internal/manual-email/outbox/process': [
    'Handläggarnas e-post',
    'Kontrollera meddelanden med osäker leverans innan du försöker igen.',
  ],
  '/api/internal/manual-inbound/cron?environment=production': [
    'Svar till handläggare',
    'Kontrollera inkorgens anslutning och meddelanden utan kopplat ärende.',
  ],
  '/api/cron/pricing/spot-prices': [
    'Dagens spotpriser',
    'Kontrollera vilka elområden som saknar priser och om priskällan svarar.',
  ],
  '/api/cron/pricing/spot-settlement': [
    'Månadens spotpriser',
    'Kontrollera saknade prisdygn innan du låser fakturaunderlaget.',
  ],
  '/api/cron/ediel/actor-readiness?mode=full': [
    'Samlad kontroll av Ediel',
    'Kontrollera bolagens anslutningar och certifikat.',
  ],
  '/api/cron/ediel/actor-readiness?mode=gates': [
    'Kontroll av Ediels startvillkor',
    'Öppna driftstart och åtgärda blockerade villkor.',
  ],
  '/api/cron/ediel/ack-deadlines': [
    'Svarsfrister för Ediel',
    'Kontrollera obesvarade meddelanden och driftkontots behörighet.',
  ],
  '/api/cron/ediel/alarm-mail': ['Larm via e-post', 'Kontrollera larmmottagare och leveranskvitton i e-postkön.'],
  '/api/cron/ediel/crl-refresh': ['Certifikatens spärrlistor', 'Kontrollera att spärrlistorna går att hämta och läsa.'],
  '/api/cron/ediel/crl-source-proposals': [
    'Nya källor för spärrlistor',
    'Granska föreslagna källor och utgångna certifikat.',
  ],
  '/api/cron/ediel/recipient-checks': [
    'Kontroll av mottagare',
    'Kontrollera mottagarens registrerade adress och certifikat.',
  ],
  '/api/cron/ediel/recipient-certificate-refresh': [
    'Förnyelse av mottagarcertifikat',
    'Granska certifikat som snart går ut innan nästa utskick.',
  ],
  '/api/internal/webhooks/dispatch': [
    'Automatiska besked till anslutna system',
    'Kontrollera mottagarnas svar och köade leveranser.',
  ],
  '/api/internal/customer-operations/cron': [
    'Kundärenden',
    'Kontrollera ärenden som väntar på åtgärd och driftkontots behörighet.',
  ],
  '/api/internal/system/health': ['Systemets driftkontroll', 'Läs fel och blockeringar längre ned på sidan.'],
  '/api/internal/platform/grid-areas/import/cron': [
    'Nätområdeskartan',
    'Kontrollera den senaste inläsningen av nätområden och nätägare.',
  ],
  '/api/cron/billing/monthly': [
    'Månadens fakturaunderlag',
    'Kontrollera saknade mätvärden och vilka underlag som redan är sparade.',
  ],
  '/api/cron/billing/invoice-export-retry': [
    'Nytt försök för fakturaexport',
    'Jämför exportkön med mottagarens kvitton innan du försöker igen.',
  ],
  '/api/cron/billing/invoice-file-reconciliation': [
    'Avstämning av fakturafiler',
    'Jämför filerna med mottagarens senaste kvitto.',
  ],
  '/api/cron/billing/invoice-dispatch-period': [
    'Fakturaperioder för utskick',
    'Kontrollera periodens godkännande och utskicksstatus.',
  ],
  '/api/cron/analytics/daily': ['Dagsanalys', 'Välj bolag under Interna körningar och kontrollera saknade dagar.'],
  '/api/cron/analytics/monthly': [
    'Månadsanalys',
    'Välj bolag under Interna körningar och kontrollera föregående månad.',
  ],
  '/api/cron/forecast/run': [
    'Förbrukningsprognos',
    'Kontrollera mätvärden och öppna prognosperioder under Interna körningar.',
  ],
  '/api/cron/metering/deadline': [
    'Frister för mätvärden',
    'Kontrollera saknade mätserier och vilka efterlysningar som redan har gjorts.',
  ],
  '/api/cron/data-quality/scan': ['Datakvalitet', 'Öppna avvikelserna och kontrollera saknade kund- och mätuppgifter.'],
  '/api/cron/reconciliation/daily': [
    'Daglig avstämning',
    'Kontrollera den senaste avstämningen och kvarstående avvikelser.',
  ],
  '/api/cron/reconciliation/end-to-end': [
    'Avstämning av hela kundflödet',
    'Jämför anläggningens avtal, mätvärden och fakturaunderlag.',
  ],
  '/api/cron/gdpr/customer-data-purge': [
    'Gallring av kunduppgifter',
    'Kontrollera gallringskön och vilka uppgifter som måste bevaras.',
  ],
  '/api/cron/gdpr/ai-retention': [
    'Gallring av AI-underlag',
    'Kontrollera gallringsfrister och den senaste körningens kvitto.',
  ],
  '/api/cron/gdpr/portal-retention': [
    'Gallring i kundportalen',
    'Kontrollera gallringsfrister och blockerade poster i kundportalen.',
  ],
  '/api/cron/maintenance/test-customer-wipe-storage': [
    'Rensning av provkunders filer',
    'Kontrollera vilka provfiler som väntar på rensning.',
  ],
  '/api/internal/tenant-provisioning/cron': [
    'Förberedelse av nya bolag',
    'Öppna bolagslistan och kontrollera vilket steg som har stannat.',
  ],
}

export function scheduledJobAdvice(path: string) {
  return Object.hasOwn(advice, path) ? advice[path] : null
}

// Schedules in vercel.json use UTC. Both clock changes in Sweden therefore
// leave deadline calculations untouched. Only presentation uses local time.
function field(input: string, value: number) {
  return input.split(',').some((range) => {
    const [bounds, step = '1'] = range.split('/')
    const [first, last = first] = bounds.split('-').map(Number)
    const start = bounds === '*' ? 0 : first
    return (bounds === '*' || (value >= first && value <= last)) && (value - start) % Number(step) === 0
  })
}

export function nextScheduledTime(schedule: string, after: number) {
  const [minute, hour, day, month, weekday] = schedule.split(' ')
  const start = Math.floor(after / 60000) * 60000 + 60000
  // The longest configured interval is one calendar month.
  for (let at = start; at <= start + 32 * 86400000; at += 60000) {
    const date = new Date(at)
    const onDay = field(day, date.getUTCDate())
    const onWeekday = field(weekday, date.getUTCDay())
    const eligibleDay = day === '*' || weekday === '*' ? onDay && onWeekday : onDay || onWeekday
    if (!field(month, date.getUTCMonth() + 1) || !eligibleDay) {
      at = date.setUTCHours(23, 59)
    } else if (!field(hour, date.getUTCHours())) {
      at = date.setUTCMinutes(59)
    } else if (field(minute, date.getUTCMinutes())) return at
  }
  throw Error('unrecognized_schedule')
}

export type ScheduledJobState = {
  job: string
  enabled_at: string
  started_at: string | null
  failed_since: string | null
}

function instant(value: string) {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) throw Error('invalid_schedule_time')
  return time
}

export function scheduledJobIssues(snapshot: { now: string; jobs: ScheduledJobState[] }) {
  const now = instant(snapshot.now)
  const rows = new Map(snapshot.jobs.map((row) => [row.job, row]))
  if (rows.size !== snapshot.jobs.length) throw Error('duplicate_schedule')
  const issues: Array<{ path: string; title: string; action: string; failed: boolean; since: number }> = []
  for (const { path, schedule } of vercel.crons) {
    const row = rows.get(path)
    if (!row || !advice[path]) throw Error('unknown_schedule')
    const [title, action] = advice[path]
    const failed = row.failed_since !== null
    const since =
      row.failed_since !== null
        ? instant(row.failed_since)
        : nextScheduledTime(schedule, instant(row.started_at ?? row.enabled_at))
    // Allow a full five minutes for the longest configured handler.
    if (failed || now >= since + 300000) issues.push({ path, title, action, failed, since })
  }
  return issues.sort((a, b) => a.since - b.since)
}
