import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { listE66PeakReviews, type E66PeakReview } from '@/lib/ediel/utilts/e66PeakReview'
import { formatAdminDateTime } from '@/lib/ui/format'
import { decideE66PeakAction, registerE66Av10TermsAction, revokeE66Av10TermsAction } from './actions'
import { MISSING_LABELS, PEAK_RESULTS, peakErrorMessage } from './feedback'

export const dynamic = 'force-dynamic'

const TITLE = 'Maxeffekt att granska'
const PRODUCT = { 'E66-peak': 'Maxeffekt för hela perioden', 'E66-timed-peak': 'Maxeffekt med tidpunkt' } as const
const field = 'mt-1 block w-full rounded border border-slate-400 p-2'

const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined

// Ediel periods are given in Swedish standard time all year.
function standardTime(iso: string): string {
  const at = new Date(Date.parse(iso) + 3_600_000).toISOString()
  return `${at.slice(0, 10)} ${at.slice(11, 16)}`
}

export default async function E66PeakReviewsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requireAdminPageAccess({ allOf: ['metering.read'] })
  const params = await searchParams
  const environment = one(params.environment) === 'test' ? 'test' : 'production'
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">{TITLE}</h1><p>Välj ett bolag för att granska maxeffekt.</p></main>
  }
  const canWrite = await canPresentAdminAction({ allOf: ['metering.write'] })
  const rows: E66PeakReview[] | null = await listE66PeakReviews({ companyId: access.companyId, environment, actorUserId: access.userId }).catch(() => null)
  const error = peakErrorMessage(one(params.error))
  const ok = PEAK_RESULTS[one(params.ok) ?? '']

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title={TITLE} subtitle="Mätvärden där maxeffekten kräver ett tilläggsavtal med nätägaren (AV10)." />
      {error ? <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p> : null}
      {ok ? <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">{ok}</p> : null}
      <p className="text-sm">
        Nätägaren får sända maxeffekt bara om ni har kommit överens om det.
        Energin är redan sparad för sig. Ett beslut här skickar inget meddelande och skapar inget fakturaunderlag.
      </p>
      <nav aria-label="Miljö" className="flex gap-3 text-sm">
        <Link aria-current={environment === 'production' ? 'page' : undefined} className="underline" href="?environment=production">Produktion</Link>
        <Link aria-current={environment === 'test' ? 'page' : undefined} className="underline" href="?environment=test">Test</Link>
      </nav>

      <section aria-labelledby="granskningar" className="space-y-3">
        <h2 id="granskningar" className="text-lg font-semibold">Att granska</h2>
        {rows === null ? <p role="alert">{adminProblem('GX-EDIEL-E66-PEAK-REVIEWS-01', 'Granskningarna kunde inte läsas.')}</p> : null}
        {rows?.length === 0 ? <p className="text-sm">Inga mätvärden med separat maxeffekt finns att granska.</p> : null}
        {rows?.map(row => (
          <article key={row.sourceId} className="space-y-2 rounded border border-slate-300 p-4 text-sm">
            <h3 className="font-medium">Punkt {row.series?.objectId ?? 'oläst'}{row.series ? ` · ${PRODUCT[row.series.product]}` : ''}</h3>
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
              <dt className="font-medium">Mottaget</dt><dd>{formatAdminDateTime(row.receivedAt, 'uppgift saknas')}</dd>
              {row.series ? <>
                <dt className="font-medium">Period (svensk normaltid)</dt><dd>{standardTime(row.series.start)} till {standardTime(row.series.end)}</dd>
                <dt className="font-medium">Nätägare och roll</dt><dd>Ediel-ID {row.series.actor} · mottagen som {row.series.role}</dd>
                <dt className="font-medium">Värden</dt>
                <dd>{row.observations.map((o, i) => <span key={i} className="mr-3">{o.kw} kW{o.at ? ` (${standardTime(o.at)})` : ''}</span>)}</dd>
              </> : null}
              <dt className="font-medium">Prövning</dt>
              <dd>{row.status === 'matched' ? 'Eget tilläggsavtal täcker punkten och hela perioden.'
                : row.missing.map(key => MISSING_LABELS[key] ?? 'Underlag saknas').join('. ') + '.'}</dd>
              <dt className="font-medium">Beslut</dt>
              <dd>{row.decision
                ? `${row.decision.decision === 'approved' ? 'Godkänd' : 'Avslagen'} ${formatAdminDateTime(row.decision.decidedAt, '')}: ${row.decision.reason}`
                : 'Väntar. Maxeffekten används inte.'}</dd>
            </dl>
            {canWrite ? (
              <form action={decideE66PeakAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="environment" value={environment} />
                <input type="hidden" name="source_id" value={row.sourceId} />
                <input type="hidden" name="previous_id" value={row.decision?.id ?? ''} />
                <label className="grow">Motivering<input name="reason" required maxLength={500} autoComplete="off" className={field} /></label>
                {row.status === 'matched' && row.decision?.decision !== 'approved'
                  ? <button name="decision" value="approved" className="rounded border border-emerald-700 px-3 py-2">Godkänn maxeffekten</button> : null}
                {row.decision?.decision !== 'rejected'
                  ? <button name="decision" value="rejected" className="rounded border border-red-700 px-3 py-2">Avslå maxeffekten</button> : null}
              </form>
            ) : null}
            {canWrite ? row.terms.map(term => (
              <form key={String(term.agreementId)} action={revokeE66Av10TermsAction} className="flex flex-wrap items-end gap-3 border-t pt-2">
                <input type="hidden" name="environment" value={environment} />
                <input type="hidden" name="agreement_id" value={String(term.agreementId)} />
                <span>Villkor {String(term.reference)}</span>
                <label className="grow">Skäl till återkallelse<input name="reason" required maxLength={500} autoComplete="off" className={field} /></label>
                <button className="rounded border px-3 py-2">Återkalla villkoret</button>
              </form>
            )) : null}
          </article>
        ))}
      </section>

      {canWrite ? (
        <section aria-labelledby="villkor">
          <h2 id="villkor" className="text-lg font-semibold">Registrera tilläggsavtal (AV10)</h2>
          <p className="mb-3 text-sm">Registrera bara ett undertecknat avtal. Parterna läses från punkten och aktörsregistret.</p>
          <form action={registerE66Av10TermsAction} className="grid gap-3 text-sm sm:grid-cols-2">
            <input type="hidden" name="environment" value={environment} />
            <label>Anläggnings-ID (18 siffror)<input name="object_id" required pattern="[0-9]{18}" inputMode="numeric" autoComplete="off" className={field} /></label>
            <label>Avtalsreferens<input name="source_reference" required maxLength={200} autoComplete="off" className={field} /></label>
            <label>Bolagets roll<select name="role" className={field}><option value="DDQ">Elleverantör (DDQ)</option><option value="DGI">Energitjänsteföretag (DGI)</option></select></label>
            <label>Effekttyp<select name="product" className={field}><option value="E66-peak">{PRODUCT['E66-peak']}</option><option value="E66-timed-peak">{PRODUCT['E66-timed-peak']}</option></select></label>
            <label>Gäller från och med<input name="valid_from" type="date" required className={field} /></label>
            <label>Gäller till och med (valfritt)<input name="valid_through" type="date" className={field} /></label>
            <button className="justify-self-start rounded border border-emerald-700 px-3 py-2">Registrera</button>
          </form>
        </section>
      ) : null}
    </main>
  )
}
