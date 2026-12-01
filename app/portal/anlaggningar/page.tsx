import Link from 'next/link'
import { portalSiteStatusLabel } from '@/lib/customer-portal/labels'
import { getCustomerPortalContext, getPortalSelectedSite } from '@/lib/customer-portal/db'
import { listPortalGridOwnerNames, listPortalSiteOverviewMeteringPoints, listPortalSiteOverviewPage } from '@/lib/customer-portal/siteOverview'
import { readResult } from '@/lib/read-models/readResult'

export const dynamic = 'force-dynamic'

export default async function PortalSitesPage({
  searchParams,
}: {
  searchParams?: Promise<{ site_id?: string | string[]; cursor?: string | string[] }>
} = {}) {
  const context = await getCustomerPortalContext()
  const params = await searchParams
  const selection = params?.site_id
  const continued = selection === undefined && params?.cursor !== undefined
  const selectedSite = await getPortalSelectedSite(context, selection)
  const sitePage = selection === undefined ? await readResult(() => listPortalSiteOverviewPage(context, params?.cursor), {
    definitionVersion: 'portal_site_overview_v1', errorCode: 'PORTAL_SITE_OVERVIEW_UNAVAILABLE',
  }) : null
  const sites = selectedSite ? [selectedSite] : sitePage?.kind === 'ready' ? sitePage.data.sites : []
  const meterRead = await readResult(() => listPortalSiteOverviewMeteringPoints(context, sites), {
    definitionVersion: 'portal_site_overview_points_v1', errorCode: 'PORTAL_SITE_OVERVIEW_POINTS_UNAVAILABLE',
  })
  const meteringPoints = meterRead.kind === 'ready' ? meterRead.data : []
  const gridOwnerNames = await listPortalGridOwnerNames(context, sites).catch(() => new Map<string, string>())
  const pointsBySite = new Map<string, typeof meteringPoints>()

  for (const point of meteringPoints) {
    if (!point.site_id) continue
    const list = pointsBySite.get(point.site_id) ?? []
    list.push(point)
    pointsBySite.set(point.site_id, list)
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Mina anläggningar</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Här visas de anläggningar och mätpunkter som är kopplade till ditt kundkonto.
        </p>
        {selection !== undefined ? (
          <Link href="/portal/anlaggningar" className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4">
            Visa alla anläggningar
          </Link>
        ) : null}
      </section>

      <section className="space-y-4">
        {sitePage?.kind === 'unavailable' ? <p role="alert">Anläggningarna kunde inte läsas.</p> : null}
        {meterRead.kind === 'unavailable' ? <p role="alert">Mätpunkterna kunde inte läsas. Försök igen.</p> : null}
        {sites.map((site) => {
          const points = pointsBySite.get(site.id) ?? []
          return (
            <article key={site.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-slate-950">{site.site_name ?? site.facility_id ?? 'Anläggning'}</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {[site.street, site.postal_code, site.city].filter(Boolean).join(', ') || 'Ingen adress angiven'}
                  </p>
                </div>

                <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700">
                  {portalSiteStatusLabel(site.status)}
                </span>
              </div>

              <div className="mt-5 grid gap-3 text-sm text-slate-600 md:grid-cols-2 xl:grid-cols-4">
                <div>Prisområde: <strong>{site.price_area_code ?? '—'}</strong></div>
                <div>Anläggnings-ID: <strong>{site.facility_id ?? '—'}</strong></div>
                <div>Nätägare: <strong>{(site.grid_owner_id && gridOwnerNames.get(site.grid_owner_id)) || '—'}</strong></div>
                <div>Årsförbrukning: <strong>{site.annual_consumption_kwh ?? '—'} kWh</strong></div>
              </div>

              <Link href={`/portal/avtal?site_id=${encodeURIComponent(site.id)}`} prefetch={false} className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4">
                Visa anläggningens avtal
              </Link>

              <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-sm font-semibold text-slate-950">Mätpunkter</div>
                <div className="mt-3 space-y-2">
                  {points.map((point) => (
                    <div key={point.id} className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
                      <div className="font-medium text-slate-950">{point.meter_point_id ?? 'Mätpunkt (ID saknas ännu)'}</div>
                      <div className="mt-1 text-xs text-slate-500">Status {portalSiteStatusLabel(point.status)} · Prisområde {point.price_area_code ?? '—'}</div>
                    </div>
                  ))}

                  {points.length === 0 && meterRead.kind === 'ready' ? (
                    <div className="text-sm text-slate-500">Inga mätpunkter är kopplade ännu.</div>
                  ) : null}
                </div>
              </div>
            </article>
          )
        })}

        {sites.length === 0 && sitePage?.kind !== 'unavailable' ? (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            {selection !== undefined
              ? 'Anläggningen kunde inte öppnas. Välj en anläggning från listan.'
              : continued ? 'Inga fler anläggningar att visa.'
                : <>Inga anläggningar är kopplade till ditt konto ännu. När vi har fått uppgifterna från din nätägare visas de här. Saknar du en anläggning kan du skicka in anläggnings-ID under <Link href="/portal/komplettera" className="font-semibold text-slate-900 underline underline-offset-4">Komplettera</Link>.</>}
          </div>
        ) : null}
      </section>
      {selection === undefined && (continued || (sitePage?.kind === 'ready' && sitePage.data.nextCursor)) ? (
        <nav aria-label="Sidor med anläggningar" className="flex flex-wrap gap-4 text-sm font-semibold text-slate-900 underline underline-offset-4">
          {continued ? <Link href="/portal/anlaggningar">Visa första sidan</Link> : null}
          {sitePage?.kind === 'ready' && sitePage.data.nextCursor ? (
            <Link href={`/portal/anlaggningar?cursor=${encodeURIComponent(sitePage.data.nextCursor)}`}>Nästa sida</Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  )
}
