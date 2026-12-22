import { getCustomerPortalContext, listPortalConsumptionPage, listPortalSites } from '@/lib/customer-portal/db'
import { formatDate, formatKwh, formatPeriod, meteringQualityLabel, meteringReadingTypeLabel, PORTAL_CONSUMPTION_BOUNDARY_NOTICE, PORTAL_CONSUMPTION_REVIEW_NOTICES } from '@/lib/customer-portal/format'

export const dynamic = 'force-dynamic'

const readingTimestamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  timeZoneName: 'longOffset',
})

function readingInterval(start: string | null, end: string | null) {
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/i
  if (!start || !end || !zoned.test(start) || !zoned.test(end)) {
    return { label: formatPeriod(start, end), minutes: null }
  }
  const startsAt = new Date(start)
  const endsAt = new Date(end)
  const durationMinutes = (endsAt.getTime() - startsAt.getTime()) / 60_000
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return { label: formatPeriod(start, end), minutes: null }
  }
  return {
    label: `${readingTimestamp.format(startsAt)} – ${readingTimestamp.format(endsAt)}`,
    minutes: Number.isInteger(durationMinutes) ? durationMinutes : null,
  }
}

export default async function PortalConsumptionPage() {
  const context = await getCustomerPortalContext()
  const { values, months, siteMonths = [] } = await listPortalConsumptionPage(context)
  // Only the customer's own sites get a heading; any other site id is dropped.
  const ownSites = siteMonths.length > 0 ? await listPortalSites(context, siteMonths.map(entry => entry.siteId)) : []
  const siteById = new Map(ownSites.filter(site => context.customerIds.includes(site.customer_id)).map(site => [site.id, site]))
  const perSite = siteMonths.flatMap(entry => {
    const site = siteById.get(entry.siteId)
    if (!site) return []
    const place = [site.postal_code, site.city].filter(Boolean).join(' ')
    const address = [site.street, place].filter(Boolean).join(', ') || site.site_name || site.facility_id || 'Anläggning'
    return [{ ...entry, address }]
  })

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Min förbrukning</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Förbrukningen baseras på mätvärden som {context.branding.brandName} har tagit emot
          från ditt nätbolag. Saknas en period har vi inte fått värdena eller inte kopplat dem
          till ditt konto ännu.
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Har du timpris eller kvartspris hittar du pris och kostnad för varje timme eller kvart på respektive faktura.
        </p>
      </section>

      <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {months.map((month) => (
          <article key={month.monthKey} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-sm font-medium text-slate-500">{month.label}</p>
            <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">{month.totalKwh === null ? 'Summan kan inte visas ännu' : formatKwh(month.totalKwh)}</p>
            <p className="mt-2 text-sm text-slate-600">
              {month.valueCount} mätvärden{month.complete === false ? ' · månaden är inte komplett ännu' : ''}
            </p>
            {month.reviewReasons?.map((reason) => (
              <p key={reason} className="mt-2 text-sm text-slate-600">{PORTAL_CONSUMPTION_REVIEW_NOTICES[reason]}</p>
            ))}
            {month.needsFinerIntervals ? (
              <p className="mt-2 text-sm text-slate-600">{PORTAL_CONSUMPTION_BOUNDARY_NOTICE}</p>
            ) : null}
          </article>
        ))}
      </section>

      {perSite.length > 0 ? (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Förbrukning per anläggning</h2>
          <div className="mt-4 space-y-4">
            {perSite.map(entry => (
              <div key={entry.siteId}>
                <h3 className="text-sm font-semibold text-slate-900">{entry.address}</h3>
                <ul className="mt-2 grid gap-2 text-sm text-slate-700 sm:grid-cols-2 xl:grid-cols-4">
                  {entry.months.map(month => (
                    <li key={month.monthKey} className="rounded-2xl border border-slate-200 px-3 py-2">
                      <span className="font-medium">{month.label}</span>{' · '}
                      {month.totalKwh === null ? 'Summan kan inte visas ännu' : formatKwh(month.totalKwh)}
                      {month.complete === false ? ' · månaden är inte komplett ännu' : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-5">
          <h2 className="text-lg font-semibold text-slate-950">Mätvärden</h2>
          <p className="mt-1 text-sm text-slate-500">
            Senaste {values.length} aktuella värden. När nätbolaget rättar ett värde visas den senaste versionen.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {values.map((value) => {
            const interval = readingInterval(value.period_start, value.period_end)
            return (
              <div key={value.id} className="grid gap-3 px-6 py-4 lg:grid-cols-[1fr_1fr_1fr_160px] lg:items-center">
                <div>
                  <div className="font-medium text-slate-950">{formatKwh(value.value_kwh)}</div>
                  <div className="mt-1 text-xs text-slate-500">{meteringReadingTypeLabel(value.reading_type)} · {meteringQualityLabel(value.quality_code)}</div>
                </div>
                <div className="text-sm text-slate-600">
                  <div>{interval.label}</div>
                  {interval.minutes !== null ? (
                    <div className="text-xs text-slate-500">Intervall {interval.minutes} {interval.minutes === 1 ? 'minut' : 'minuter'}</div>
                  ) : null}
                </div>
                <div className="text-sm text-slate-600">{value.meter_point_id ? `Mätpunkts-ID ${value.meter_point_id}` : 'Mätpunkts-ID saknas'}</div>
                <div className="text-sm text-slate-500">Mottaget {formatDate(value.created_at)}</div>
              </div>
            )
          })}

          {values.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              Vi har inte fått eller kopplat någon förbrukning till ditt konto ännu.
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
