import Link from 'next/link'
import { randomUUID } from 'node:crypto'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { submitPortalMoveOutAction } from './actions'
import { portalSiteStatusLabel } from '@/lib/customer-portal/labels'
import { getCustomerPortalContext, getPortalSelectedSite } from '@/lib/customer-portal/db'
import { listPortalGridOwnerNames, listPortalSiteOverviewMeteringPoints, listPortalSiteOverviewPage } from '@/lib/customer-portal/siteOverview'
import { readResult } from '@/lib/read-models/readResult'

export const dynamic = 'force-dynamic'

const MOVE_OUT_BLOCKED_TEXT: Record<string, string> = {
  date: 'Utflyttningsanmälan skickades inte. Välj ett datum från i dag och högst två år framåt.',
  conflict: 'Det finns redan en utflyttsanmälan för anläggningen med ett annat datum. Kontakta din elhandlare för att ändra den.',
  invalid: 'Utflyttningsanmälan kunde inte kopplas till ditt kundkonto och din anläggning. Ingen anmälan skickades.',
  failed: 'Utflyttningsanmälan kunde inte skickas just nu. Försök igen.',
}

export default async function PortalSitesPage({
  searchParams,
}: {
  searchParams?: Promise<{ site_id?: string | string[]; cursor?: string | string[]; move_out?: string | string[]; reason?: string | string[] }>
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
  // K23: the customer reports a move-out here; the command re-verifies everything server-side.
  const today = currentStockholmCalendarDate()
  const moveOutBlocked = params?.move_out === 'blocked'
    ? MOVE_OUT_BLOCKED_TEXT[typeof params.reason === 'string' && Object.hasOwn(MOVE_OUT_BLOCKED_TEXT, params.reason) ? params.reason : 'failed']
    : null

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
        {moveOutBlocked ? <p role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{moveOutBlocked}</p> : null}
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

              {context.companyId && site.status !== 'moved_out' ? (
                <details className="mt-4 rounded-2xl border border-slate-200 p-4">
                  <summary className="cursor-pointer text-sm font-semibold text-slate-900">Anmäl utflytt</summary>
                  <form action={submitPortalMoveOutAction} className="mt-3 grid gap-3 text-sm md:grid-cols-2">
                    <input type="hidden" name="expected_company_id" value={context.companyId} />
                    <input type="hidden" name="customer_id" value={site.customer_id} />
                    <input type="hidden" name="site_id" value={site.id} />
                    <input type="hidden" name="intent_id" value={randomUUID()} />
                    <label className="grid gap-1">
                      <span className="font-medium text-slate-700">Utflyttningsdatum</span>
                      <input type="date" name="requested_move_out_date" required min={today} className="rounded-xl border border-slate-300 px-3 py-2" />
                    </label>
                    <label className="grid gap-1">
                      <span className="font-medium text-slate-700">Meddelande (valfritt)</span>
                      <input type="text" name="reason" maxLength={500} className="rounded-xl border border-slate-300 px-3 py-2" />
                    </label>
                    <p className="text-xs text-slate-500 md:col-span-2">Anmälan går till en handläggare hos din elhandlare. Du får ett ärende med kvitto.</p>
                    <button type="submit" className="justify-self-start rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white">Skicka utflyttsanmälan</button>
                  </form>
                </details>
              ) : null}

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
