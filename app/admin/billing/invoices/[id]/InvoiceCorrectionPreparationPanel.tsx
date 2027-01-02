'use client'
import { adminProblem } from '@/lib/admin/adminProblem'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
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
const unavailable = () => adminProblem('GX-CORRECTION-READ', 'Rättelsens granskningsunderlag kunde inte läsas.')
const sha256 = /^[a-f0-9]{64}$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const creditUnconfirmed = () => adminProblem('GX-CORRECTION-CHECK', 'Begäran kunde inte bekräftas.', 'verify')

type Review = Awaited<ReturnType<typeof readInvoiceCorrectionPreparation>>
type State = { kind: 'idle' | 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; review: Review }
type Props = { invoiceId: string; underlayId: string; expectedOrigin?: 'grouped_member' }
type CreditRequestState =
  | { kind: 'idle' | 'sending' }
  | { kind: 'error'; message: string; needsReviewReload?: boolean }
  | { kind: 'registered'; intentId: string; replayed: boolean }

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
  const reasonId = useId()
  const reasonHelpId = useId()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [credit, setCredit] = useState<CreditRequestState>({ kind: 'idle' })
  const [reason, setReason] = useState('')
  const request = useRef<AbortController | null>(null)
  const creditRequest = useRef<AbortController | null>(null)
  useEffect(() => () => {
    request.current?.abort()
    creditRequest.current?.abort()
  }, [])
  const original = state.kind === 'ready' ? state.review.original : null
  const groupOriginal = expectedOrigin === 'grouped_member' && original && 'kind' in original &&
    typeof original.reviewHash === 'string' && sha256.test(original.reviewHash) ? original : null
  const creditSending = credit.kind === 'sending'
  const needsReviewReload = credit.kind === 'error' && credit.needsReviewReload

  async function loadReview() {
    if (request.current || creditRequest.current) return
    const controller = new AbortController()
    request.current = controller
    if (needsReviewReload) setCredit({ kind: 'idle' })
    setState({ kind: 'loading' })
    const query = new URLSearchParams({ original_underlay_id: underlayId })
    try {
      const response = await fetch(`/api/internal/invoices/${encodeURIComponent(invoiceId)}/corrections/preparation?${query}`, {
        method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        if (!controller.signal.aborted) setState({ kind: 'error', message: blockedNotices[response.status] ?? unavailable() })
        return
      }
      const review = readResponse(await response.json(), { invoiceId, underlayId, expectedOrigin })
      if (!controller.signal.aborted) setState(review ? { kind: 'ready', review } : { kind: 'error', message: unavailable() })
    } catch {
      if (!controller.signal.aborted) setState({ kind: 'error', message: unavailable() })
    } finally {
      request.current = null
    }
  }

  async function submitFullCreditReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!groupOriginal || request.current || creditRequest.current || needsReviewReload || credit.kind === 'registered') return
    const trimmedReason = reason.trim()
    if (!trimmedReason || Array.from(trimmedReason).length > 1_000) {
      setCredit({ kind: 'error', message: 'Ange en motivering på högst 1 000 tecken.' })
      return
    }

    const controller = new AbortController()
    creditRequest.current = controller
    setCredit({ kind: 'sending' })
    try {
      const response = await fetch(`/api/internal/invoices/${encodeURIComponent(invoiceId)}/credit?mode=group_full_credit_review`, {
        method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          original_review_hash: groupOriginal.reviewHash,
          original_document_sha256: groupOriginal.documentSha256,
          reason: trimmedReason,
        }),
      })
      const body = await response.json().catch(() => null) as Record<string, unknown> | null
      if (controller.signal.aborted) return
      if (!response.ok) {
        const changed = response.status === 409 && body?.code === 'group_full_credit_original_changed'
        const conflict = response.status === 409 && body?.code === 'group_full_credit_review_conflict'
        setCredit({
          kind: 'error',
          needsReviewReload: changed,
          message: changed ? 'Originalunderlaget har ändrats. Läs om rättelseunderlaget.'
            : conflict ? 'En begäran med annan motivering finns redan för samlingsfakturan.'
            : blockedNotices[response.status] ?? creditUnconfirmed(),
        })
        return
      }
      const replayed = response.status === 200
      if ((response.status !== 201 && !replayed) || !body ||
        typeof body.intent_id !== 'string' || !uuid.test(body.intent_id) ||
        body.original_invoice_id !== invoiceId || body.original_invoice_number !== groupOriginal.invoiceNumber ||
        body.status !== 'pending_finance_review' || body.approval_required !== true || body.replayed !== replayed) {
        setCredit({ kind: 'error', message: creditUnconfirmed() })
        return
      }
      setCredit({ kind: 'registered', intentId: body.intent_id, replayed })
    } catch {
      if (!controller.signal.aborted) setCredit({ kind: 'error', message: creditUnconfirmed() })
    } finally {
      creditRequest.current = null
    }
  }

  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <h2 id={headingId} className="font-semibold text-slate-950">Rättelseunderlag</h2>
      <p className="mt-1 text-slate-600">Granska den utfärdade fakturan och om slutliga mätvärden finns. Ett separat finansbeslut krävs för att gå vidare.</p>
      <button type="button" onClick={loadReview} disabled={state.kind === 'loading' || creditSending}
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
                <p>{state.review.finalMetering.sourceCount} verifierade slutvärden täcker {expectedOrigin
                  ? 'originalperioden för den valda anläggningen.'
                  : 'originalperioden. Väntar på finansgranskning.'}</p>
                <dl><div><dt className="font-semibold">Slutvärdenas kontrollsumma</dt><dd className="break-all font-mono text-xs">{state.review.finalMetering.sourceSha256}</dd></div></dl>
              </>
            ) : <p>{meteringNotices[state.review.reason]}</p>}
            {groupOriginal ? (
              credit.kind === 'registered' ? (
                <div className="rounded-lg bg-slate-50 p-3">
                  <p>{credit.replayed
                    ? 'Begäran är redan registrerad.'
                    : 'Begäran är registrerad och väntar på ekonomigranskning.'}</p>
                  <dl><div className="mt-1"><dt className="font-semibold">Ärende-ID</dt><dd className="break-all font-mono text-xs">{credit.intentId}</dd></div></dl>
                </div>
              ) : (
                <details className="rounded-lg border border-slate-200 p-3">
                  <summary className="cursor-pointer font-semibold text-slate-950">Begär granskning av helkredit</summary>
                  <form onSubmit={submitFullCreditReview} className="mt-3 space-y-2" aria-busy={creditSending}>
                    <p>Begäran gäller hela samlingsfakturan {groupOriginal.invoiceNumber} med samtliga anläggningar.</p>
                    <p>Ekonomi granskar begäran inför ett kreditbeslut.</p>
                    <label htmlFor={reasonId} className="block font-semibold">Motivering</label>
                    <textarea id={reasonId} name="reason" aria-describedby={reasonHelpId} required maxLength={2_000}
                      rows={3} value={reason} onChange={event => setReason(event.target.value)} disabled={creditSending}
                      className="block w-full rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-60" />
                    <p id={reasonHelpId} className="text-slate-600">Högst 1 000 tecken.</p>
                    {credit.kind === 'error' ? <p className="text-amber-900">{credit.message}</p> : null}
                    <button type="submit" disabled={creditSending || needsReviewReload}
                      className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">
                      {creditSending ? 'Skickar begäran …' : 'Skicka till ekonomigranskning'}
                    </button>
                  </form>
                </details>
              )
            ) : null}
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
