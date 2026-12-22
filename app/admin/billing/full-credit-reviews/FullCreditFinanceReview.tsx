'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { InvoiceRebillForm } from '@/components/admin/billing/InvoiceRebill'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'

const uuid = z.string().regex(UUID_PATTERN)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const decimal = z.string().regex(/^-?[0-9]+(?:\.[0-9]+)?$/)
const instant = z.string().datetime({ offset: true })
const environment = z.enum(['test', 'production'])
const outcome = z.enum(['approved', 'rejected'])
type Outcome = z.infer<typeof outcome>
const decision = z.object({
  decision_id: uuid,
  outcome,
  decided_at: instant,
}).strict()
const reviewSource = z.object({
  intent_id: uuid,
  intent_sha256: sha256,
  environment,
  reason: z.string().min(1),
  requested_at: instant,
  original: z.object({
    invoice_id: uuid,
    invoice_number: z.string().min(1),
    review_hash: sha256,
    document_sha256: sha256,
    calculation_sha256: sha256,
    currency: z.literal('SEK'),
    amount_ex_vat: decimal,
    vat_amount: decimal,
    amount_inc_vat: decimal,
  }).strict(),
})
const reviewReceipt = z.discriminatedUnion('status', [
  reviewSource.extend({ status: z.literal('pending_finance_review'), decision: z.null() }).strict(),
  reviewSource.extend({ status: z.literal('finance_decision_recorded'), decision }).strict(),
])
const decisionReceipt = decision.extend({
  intent_id: uuid,
  intent_sha256: sha256,
  original_invoice_id: uuid,
  environment,
  status: z.literal('finance_decision_recorded'),
  replayed: z.boolean(),
}).strict()

type Review = z.infer<typeof reviewReceipt>
type View = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; review: Review }
type Submission =
  | { kind: 'idle' | 'saving' }
  | { kind: 'error'; message: string; requiresReload?: boolean }

const readNotices: Partial<Record<number, string>> = {
  401: 'Logga in igen för att öppna ekonomigranskningen.',
  403: 'Du saknar behörighet att granska helkrediten i valt bolag.',
  404: 'Begäran om helkredit hittades inte i valt bolag.',
  409: 'Granskningsunderlaget har ändrats. Läs om ärendet.',
  410: 'Originalunderlaget får inte längre användas.',
}
const readFailed = 'Ekonomigranskningen kunde inte läsas.'
const decisionUnconfirmed = 'Beslutet kunde inte bekräftas. Försök igen med samma beslut och anteckning.'
const outcomeLabels: Record<Outcome, string> = { approved: 'Godkänd för fortsatt hantering', rejected: 'Avslagen' }
const dateTime = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })

function frozenAmount(value: string, currency: string) {
  return `${value.replace('.', ',')} ${currency}`
}

export default function FullCreditFinanceReview({ intentId }: { intentId: string }) {
  const heading = useId()
  const noteInfo = useId()
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [submission, setSubmission] = useState<Submission>({ kind: 'idle' })
  const [readVersion, setReadVersion] = useState(0)
  const [selectedOutcome, setSelectedOutcome] = useState<Outcome | ''>('')
  const [note, setNote] = useState('')
  const write = useRef<AbortController | null>(null)
  const url = `/api/internal/billing/full-credit-reviews/${encodeURIComponent(intentId)}`
  const saving = submission.kind === 'saving'
  const requiresReload = submission.kind === 'error' && submission.requiresReload

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await fetch(url, {
          method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' },
        })
        if (!response.ok) {
          if (!controller.signal.aborted) setView({ kind: 'error', message: readNotices[response.status] ?? readFailed })
          return
        }
        const receipt = reviewReceipt.safeParse(await response.json())
        if (!controller.signal.aborted) {
          setView(receipt.success && receipt.data.intent_id === intentId
            ? { kind: 'ready', review: receipt.data }
            : { kind: 'error', message: readFailed })
        }
      } catch {
        if (!controller.signal.aborted) setView({ kind: 'error', message: readFailed })
      }
    }
    void read()
    return () => controller.abort()
  }, [intentId, readVersion, url])
  useEffect(() => () => write.current?.abort(), [])

  function reload() {
    if (write.current) return
    setSubmission({ kind: 'idle' })
    setView({ kind: 'loading' })
    setReadVersion(version => version + 1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (write.current || requiresReload || view.kind !== 'ready' || view.review.status !== 'pending_finance_review') return
    const parsedOutcome = outcome.safeParse(selectedOutcome)
    const cleanNote = note.trim()
    if (!parsedOutcome.success || Array.from(cleanNote).length > 1_000) {
      setSubmission({ kind: 'error', message: 'Välj ett beslut och håll anteckningen till högst 1 000 tecken.' })
      return
    }

    const review = view.review
    const controller = new AbortController()
    write.current = controller
    setSubmission({ kind: 'saving' })
    try {
      const response = await fetch(url, {
        method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intent_sha256: review.intent_sha256,
          outcome: parsedOutcome.data,
          note: cleanNote || null,
        }),
      })
      if (controller.signal.aborted) return
      if (!response.ok) {
        const notice = readNotices[response.status]
        setSubmission({ kind: 'error', message: notice ?? decisionUnconfirmed, requiresReload: Boolean(notice) })
        return
      }
      const receipt = decisionReceipt.safeParse(await response.json())
      if (controller.signal.aborted) return
      if (!receipt.success || (response.status !== 201 && response.status !== 200) ||
        receipt.data.replayed !== (response.status === 200) ||
        receipt.data.intent_id !== intentId || receipt.data.intent_sha256 !== review.intent_sha256 ||
        receipt.data.original_invoice_id !== review.original.invoice_id || receipt.data.environment !== review.environment ||
        receipt.data.outcome !== parsedOutcome.data) {
        setSubmission({ kind: 'error', message: decisionUnconfirmed })
        return
      }
      setView({
        kind: 'ready',
        review: {
          ...review, status: 'finance_decision_recorded',
          decision: { decision_id: receipt.data.decision_id, outcome: receipt.data.outcome, decided_at: receipt.data.decided_at },
        },
      })
      setSubmission({ kind: 'idle' })
    } catch {
      if (!controller.signal.aborted) setSubmission({ kind: 'error', message: decisionUnconfirmed })
    } finally {
      write.current = null
    }
  }

  return (
    <section aria-labelledby={heading} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={heading} className="font-semibold text-slate-950">Helkreditbegäran</h2>
        <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-60"
          onClick={reload} disabled={view.kind === 'loading' || saving}>Läs om ärendet</button>
      </div>
      {view.kind === 'loading' ? <p role="status">Läser ekonomigranskningen …</p> : null}
      {view.kind === 'error' ? <p role="alert" className="text-amber-900">{view.message}</p> : null}
      {view.kind === 'ready' ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div><dt className="font-semibold">Ärende-ID</dt><dd className="break-all">{view.review.intent_id}</dd></div>
            <div><dt className="font-semibold">Miljö</dt><dd>{view.review.environment === 'test' ? 'TEST' : 'Produktion'}</dd></div>
            <div><dt className="font-semibold">Begärd</dt><dd><time dateTime={view.review.requested_at}>{dateTime.format(new Date(view.review.requested_at))}</time></dd></div>
            <div><dt className="font-semibold">Motivering till begäran</dt><dd className="whitespace-pre-wrap break-words">{view.review.reason}</dd></div>
          </dl>
          <div className="space-y-3 rounded-lg bg-slate-50 p-4">
            <h3 className="font-semibold">Hela samlingsfakturan {view.review.original.invoice_number}</h3>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div><dt>Netto</dt><dd className="font-semibold tabular-nums">{frozenAmount(view.review.original.amount_ex_vat, view.review.original.currency)}</dd></div>
              <div><dt>Moms</dt><dd className="font-semibold tabular-nums">{frozenAmount(view.review.original.vat_amount, view.review.original.currency)}</dd></div>
              <div><dt>Brutto</dt><dd className="font-semibold tabular-nums">{frozenAmount(view.review.original.amount_inc_vat, view.review.original.currency)}</dd></div>
            </dl>
            <details>
              <summary className="cursor-pointer font-medium">Originalets identitet och kontrollsummor</summary>
              <dl className="mt-2 space-y-1 break-all">
                <div><dt>Faktura-ID</dt><dd className="font-mono text-xs">{view.review.original.invoice_id}</dd></div>
                <div><dt>Ärende</dt><dd className="font-mono text-xs">{view.review.intent_sha256}</dd></div>
                <div><dt>Originalets attest</dt><dd className="font-mono text-xs">{view.review.original.review_hash}</dd></div>
                <div><dt>Originaldokument</dt><dd className="font-mono text-xs">{view.review.original.document_sha256}</dd></div>
                <div><dt>Fryst beräkning</dt><dd className="font-mono text-xs">{view.review.original.calculation_sha256}</dd></div>
              </dl>
            </details>
          </div>
          {view.review.status === 'finance_decision_recorded' ? (
            <div role="status" className="space-y-2 rounded-lg border border-slate-200 p-4">
              <p className="font-semibold">Ekonomibeslut registrerat</p>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt>Beslut</dt><dd>{outcomeLabels[view.review.decision.outcome]}</dd></div>
                <div><dt>Beslutstid</dt><dd><time dateTime={view.review.decision.decided_at}>{dateTime.format(new Date(view.review.decision.decided_at))}</time></dd></div>
                <div><dt>Besluts-ID</dt><dd className="break-all">{view.review.decision.decision_id}</dd></div>
              </dl>
              {view.review.decision.outcome === 'rejected' ? <p>Ärendet är avslutat. Samlingsfaktura {view.review.original.invoice_number} gäller oförändrad.</p>
                : <CreditIssue test={view.review.environment === 'test'} url={url} decisionId={view.review.decision.decision_id} intentSha256={view.review.intent_sha256}
                    invoiceId={view.review.original.invoice_id} invoiceNumber={view.review.original.invoice_number} />}
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3" aria-busy={saving}>
              <p role="status">Väntar på ekonomigranskning</p>
              <fieldset disabled={saving || requiresReload} className="space-y-3">
                <label className="block font-semibold">
                  Ekonomibeslut
                  <select name="outcome" required value={selectedOutcome} onChange={event => {
                    const next = outcome.safeParse(event.target.value)
                    setSelectedOutcome(next.success ? next.data : '')
                  }} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal">
                    <option value="">Välj beslut</option>
                    <option value="approved">Godkänn för fortsatt hantering</option>
                    <option value="rejected">Avslå begäran</option>
                  </select>
                </label>
                <label className="block font-semibold">
                  Anteckning (valfri)
                  <textarea name="note" rows={3} maxLength={2_000} value={note} onChange={event => setNote(event.target.value)}
                    aria-describedby={noteInfo} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
                </label>
                <p id={noteInfo} className="text-slate-600">Högst 1 000 tecken.</p>
                <button type="submit" className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white">
                  {saving ? 'Sparar ekonomibeslut …' : 'Registrera ekonomibeslut'}
                </button>
              </fieldset>
              {submission.kind === 'error' ? <p role="alert" className="text-amber-900">{submission.message}</p> : null}
            </form>
          )}
        </>
      ) : null}
    </section>
  )
}

type Issued = { kind: 'issued'; number: string; noteId: string | null; amount: string | null; customerNotice: string | null }

/** After an approval: the last step. In production an ordinary credit note is issued and mailed; in test an internal one. */
export function CreditIssue({ test, url, decisionId, intentSha256, invoiceId, invoiceNumber }: {
  test: boolean; url: string; decisionId: string; intentSha256: string; invoiceId: string; invoiceNumber: string
}) {
  const [state, setState] = useState<{ kind: 'idle' | 'saving' } | { kind: 'error'; message: string } | Issued>({ kind: 'idle' })
  const unconfirmed = `${test ? 'Testkrediten' : 'Kreditnotan'} kunde inte bekräftas. Försök igen: den utfärdas bara en gång.`
  async function issue() {
    if (state.kind === 'saving') return
    setState({ kind: 'saving' })
    try {
      const response = await fetch(`${url}/${test ? 'test-credit' : 'credit'}`, {
        method: 'POST', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision_id: decisionId, intent_sha256: intentSha256 }),
      })
      const body = await response.json().catch(() => null) as Record<string, unknown> | null
      const text = (key: string) => typeof body?.[key] === 'string' ? body[key] : null
      const number = text('credit_number')
      if (response.ok && number && body?.original_invoice_id === invoiceId) {
        setState({ kind: 'issued', number, noteId: text('credit_note_id'), amount: text('amount_inc_vat'), customerNotice: text('customer_notice') })
      } else setState({ kind: 'error', message: !response.ok ? text('error') ?? unconfirmed : unconfirmed })
    } catch {
      setState({ kind: 'error', message: unconfirmed })
    }
  }
  if (state.kind === 'issued' && test) return <p className="font-semibold">Testkreditnota {state.number} är utfärdad och ändrar hela samlingsfaktura {invoiceNumber}. Ärendet är klart i test.</p>
  if (state.kind === 'issued') return (
    <div className="space-y-1">
      <p className="font-semibold">Kreditnota {state.number} är utfärdad.</p>
      <p>Den ändrar samlingsfaktura {invoiceNumber}{state.amount ? ` med ${frozenAmount(state.amount, 'SEK')} inkl. moms` : ''}. När samlingsfakturans fil är skapad dras beloppet av på kundens nästa faktura. Hur mycket som återstår att dra av syns på kundkortet.</p>
      {state.customerNotice ? <p>{state.customerNotice}</p> : null}
      {state.noteId ? <a href={`/api/internal/invoices/${invoiceId}/credit/${state.noteId}`} className="inline-block font-semibold underline">Ladda ner kreditnota (PDF)</a> : null}
      <InvoiceRebillForm invoiceId={invoiceId} />
      <p>Du kan också fakturera om senare, från kundens fakturor på kundkortet.</p>
    </div>
  )
  return (
    <div className="space-y-2">
      {test ? null : <p>Kreditnotan får ett eget nummer, skickas till kunden och kan sedan inte ändras eller tas bort. Om kreditnotor redan drogs av på fakturan krediteras det belopp kunden hade att betala.</p>}
      <button type="button" onClick={issue} disabled={state.kind === 'saving'} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">
        {state.kind === 'saving' ? 'Utfärdar …' : test ? 'Utfärda testkreditnota' : 'Utfärda kreditnota'}
      </button>
      {state.kind === 'error' ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
    </div>
  )
}
