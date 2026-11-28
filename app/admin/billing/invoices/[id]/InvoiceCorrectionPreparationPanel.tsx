'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { readInvoiceCorrectionPreparation } from '@/lib/billing/invoiceCorrectionPreparation'

const meteringNotices = {
  missing_final_values: 'Slutliga mätvärden saknas för originalperioden.',
  unqualified_final_values: 'Slutvärdenas källa eller kvalitet behöver kontrolleras.',
  incomplete_final_period: 'Slutvärdena täcker ännu inte hela originalperioden.',
  source_cohort_too_large: 'Underlaget är för stort för den här vyn. Be om en fördjupad granskning.',
} as const

const blockedNotices: Partial<Record<number, string>> = {
  401: 'Logga in igen för att läsa rättelseunderlaget.',
  403: 'Du saknar behörighet för rättelseunderlaget i valt bolag.',
  404: 'Ett utfärdat original som stöds av den här granskningen hittades inte.',
  409: 'Rättelsens underlag behöver kontrolleras. Läs om granskningen.',
  410: 'Originalunderlaget får inte längre användas.',
}
const unavailable = 'Rättelsens granskningsunderlag kunde inte läsas.'
const sha256 = /^[a-f0-9]{64}$/

type Review = Awaited<ReturnType<typeof readInvoiceCorrectionPreparation>>
type State = { kind: 'idle' | 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; review: Review }
type Props = { invoiceId: string; underlayId: string; expectedOrigin?: 'grouped_member' }

function originalDocumentHash(original: Review['original']) {
  return 'kind' in original ? original.documentSha256 : original.artifactSha256
}

function readResponse(value: unknown, { invoiceId, underlayId, expectedOrigin }: Props): Review | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Partial<Review> & { approval_required?: unknown }
  const original = body.original
  if (body.approval_required !== true || !original || typeof original !== 'object' ||
      original.invoiceId !== invoiceId || original.underlayId !== underlayId ||
      ('kind' in original ? original.kind : undefined) !== expectedOrigin ||
      typeof original.invoiceNumber !== 'string' || !original.invoiceNumber.trim() ||
      (original.environment !== 'test' && original.environment !== 'production') ||
      typeof original.periodStart !== 'string' || !Number.isFinite(Date.parse(original.periodStart)) ||
      typeof original.periodEnd !== 'string' || !Number.isFinite(Date.parse(original.periodEnd))) return null
  const digest = originalDocumentHash(original)
  if (typeof digest !== 'string' || !sha256.test(digest)) return null

  if (body.status === 'awaiting_metering_evidence' && typeof body.reason === 'string' &&
      Object.hasOwn(meteringNotices, body.reason)) return body as Review
  if (body.status === 'awaiting_finance_review' && body.finalMetering &&
      Number.isSafeInteger(body.finalMetering.sourceCount) && body.finalMetering.sourceCount > 0 &&
      typeof body.finalMetering.sourceSha256 === 'string' && sha256.test(body.finalMetering.sourceSha256)) return body as Review
  return null
}

export default function InvoiceCorrectionPreparationPanel({ invoiceId, underlayId, expectedOrigin }: Props) {
  const headingId = useId()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function loadReview() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setState({ kind: 'loading' })
    const query = new URLSearchParams({ original_underlay_id: underlayId })
    try {
      const response = await fetch(`/api/internal/invoices/${encodeURIComponent(invoiceId)}/corrections/preparation?${query}`, {
        method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        if (!controller.signal.aborted) setState({ kind: 'error', message: blockedNotices[response.status] ?? unavailable })
        return
      }
      const review = readResponse(await response.json(), { invoiceId, underlayId, expectedOrigin })
      if (!controller.signal.aborted) setState(review ? { kind: 'ready', review } : { kind: 'error', message: unavailable })
    } catch {
      if (!controller.signal.aborted) setState({ kind: 'error', message: unavailable })
    } finally {
      request.current = null
    }
  }

  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <h2 id={headingId} className="font-semibold text-slate-950">Rättelseunderlag</h2>
      <p className="mt-1 text-slate-600">Granska den utfärdade fakturan och om slutliga mätvärden finns. Ett separat finansbeslut krävs för att gå vidare.</p>
      <button type="button" onClick={loadReview} disabled={state.kind === 'loading'}
        className="mt-3 rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-60">
        {state.kind === 'idle' || state.kind === 'loading' ? 'Läs rättelseunderlag' : 'Läs om rättelseunderlaget'}
      </button>
      <div aria-live="polite" aria-busy={state.kind === 'loading'}>
        {state.kind === 'loading' ? <p className="mt-3 text-slate-600">Läser rättelseunderlaget …</p> : null}
        {state.kind === 'error' ? <p className="mt-3 text-amber-900">{state.message}</p> : null}
        {state.kind === 'ready' ? (
          <div className="mt-4 space-y-2 text-slate-700">
            <dl className="space-y-2">
              <div><dt className="font-semibold">Originalfaktura</dt><dd>{state.review.original.invoiceNumber}{state.review.original.environment === 'test' ? ' (TEST)' : ''}</dd></div>
              <div><dt className="font-semibold">Mätperiod</dt><dd><time dateTime={state.review.original.periodStart}>{state.review.original.periodStart}</time> till <time dateTime={state.review.original.periodEnd}>{state.review.original.periodEnd}</time> (exklusiv sluttid)</dd></div>
              <div><dt className="font-semibold">Originalets kontrollsumma</dt><dd className="break-all font-mono text-xs">{originalDocumentHash(state.review.original)}</dd></div>
            </dl>
            {state.review.status === 'awaiting_finance_review' ? (
              <>
                <p>{state.review.finalMetering.sourceCount} verifierade slutvärden täcker originalperioden. Väntar på finansgranskning.</p>
                <dl><div><dt className="font-semibold">Slutvärdenas kontrollsumma</dt><dd className="break-all font-mono text-xs">{state.review.finalMetering.sourceSha256}</dd></div></dl>
              </>
            ) : <p>{meteringNotices[state.review.reason]}</p>}
          </div>
        ) : null}
      </div>
    </section>
  )
}

type GroupProps = { invoiceId: string; members: { underlayId: string; label: string }[] }

export function GroupedInvoiceCorrectionPreparation({ invoiceId, members }: GroupProps) {
  const [selectedId, setSelectedId] = useState('')
  const selected = members.find(member => member.underlayId === selectedId)
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        <span className="block font-semibold text-slate-900">Anläggning för rättelseunderlag</span>
        <select
          value={selected?.underlayId ?? ''}
          onChange={event => setSelectedId(event.target.value)}
          className="mt-1 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
        >
          <option value="">Välj en anläggning och period</option>
          {members.map(member => <option key={member.underlayId} value={member.underlayId}>{member.label}</option>)}
        </select>
      </label>
      {selected ? (
        <InvoiceCorrectionPreparationPanel
          key={selected.underlayId} invoiceId={invoiceId} underlayId={selected.underlayId} expectedOrigin="grouped_member"
        />
      ) : null}
    </div>
  )
}
