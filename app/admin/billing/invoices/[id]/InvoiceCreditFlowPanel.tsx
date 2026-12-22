'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useId, useRef, useState, type FormEvent } from 'react'
import { InvoiceRebillForm, InvoiceRebillStatus } from '@/components/admin/billing/InvoiceRebill'
import type { InvoiceCreditFlow } from '@/lib/billing/invoiceCreditFlow'
import { formatInvoiceMoney } from '@/lib/format/money'
import { createInvoiceCorrectionTaskAction, type CorrectionTaskState } from './correction-task-actions'

type CreditLine = { original_line_id: string; vat_rate: string; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string }
type CreditResult = {
  original_invoice_number: string; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string
  original_status: string; remaining_amount_inc_vat: string; lines: CreditLine[]
}
type RequestedLine = { line_id: string; amount_ex_vat?: string }
type Shown = { result: CreditResult; lines: RequestedLine[]; reason: string; key: string }
type State =
  | { kind: 'edit'; message?: string }
  | { kind: 'loading' }
  | { kind: 'review'; shown: Shown; message?: string }
  | { kind: 'issuing'; shown: Shown }
  | { kind: 'issued'; number: string; noteId: string; originalNumber: string; amount: string; customerNotice: string | null }

const money = (value: string) => formatInvoiceMoney(Number(value), 'SEK')
const unconfirmed = 'Svaret kunde inte bekräftas. Försök igen med samma knapp: kreditnotan kan inte utfärdas två gånger.'

/** "1 250,50" → "1250.50"; null when it is not a positive amount with at most two decimals. */
export function creditAmountInput(value: string): string | null {
  const normalized = value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  return /^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(normalized) && Number(normalized) > 0 ? normalized : null
}

function isResult(value: unknown): value is CreditResult {
  const row = value as CreditResult | null
  return Boolean(row && typeof row === 'object' && typeof row.original_invoice_number === 'string'
    && [row.amount_ex_vat, row.vat_amount, row.amount_inc_vat, row.remaining_amount_inc_vat].every(amount => typeof amount === 'string' && /^-?\d+\.\d{2}$/.test(amount))
    && Array.isArray(row.lines) && row.lines.length > 0)
}

export default function InvoiceCreditFlowPanel({ flow, canCredit, canCorrect, canRebill }: { flow: InvoiceCreditFlow; canCredit: boolean; canCorrect: boolean; canRebill: boolean }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
      <div>
        <h2 id={headingId} className="font-semibold text-slate-950">Kreditera eller rätta fakturan</h2>
        <p className="mt-1 text-slate-600">En utfärdad faktura ändras aldrig. En kreditnota tar bort hela eller delar av beloppet, och när hela fakturan är krediterad kan du fakturera om perioden med rätt pris och mätvärden.</p>
      </div>
      {flow.notes.length > 0 ? (
        <div>
          <h3 className="font-semibold text-slate-900">Utfärdade kreditnotor</h3>
          <ul className="mt-2 space-y-2">
            {flow.notes.map(note => (
              <li key={note.id} className="rounded-xl border border-slate-200 p-3">
                <p className="font-medium text-slate-950">{note.number} · {note.date} · {money(note.amountIncVat)} inkl. moms</p>
                <p className="mt-1 text-slate-600">Skäl: {note.reason}</p>
                {note.deduction ? <p className="mt-1 text-slate-600">{note.deduction}</p> : null}
                <a href={`/api/internal/invoices/${flow.invoiceId}/credit/${note.id}`} className="mt-1 inline-block font-semibold underline">Ladda ner kreditnota (PDF)</a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {flow.rebill ? <InvoiceRebillStatus link={flow.rebill} /> : null}
      {flow.fullyCredited && !flow.rebill?.replacedBy ? canRebill ? <InvoiceRebillForm invoiceId={flow.invoiceId} />
        : <p className="text-slate-600">Fakturan är helt krediterad. Perioden faktureras om av den som får besluta om kredit.</p> : null}
      <CorrectionPart flow={flow} canCorrect={canCorrect} />
      {!flow.creditable ? <p className="text-slate-600">Fakturan kan inte krediteras i sitt nuvarande läge.</p>
        : canCredit ? <CreditNoteForm flow={flow} />
        : <p className="text-slate-600">Kreditnotor utfärdas av ekonomi. Du saknar den behörigheten i bolaget.</p>}
    </section>
  )
}

/** What a withdrawal means for this invoice's credit note. */
export function withdrawalAdviceText(advice: NonNullable<InvoiceCreditFlow['withdrawal']>): string {
  const paid = `Kunden har ångrat avtalet och betalar bara elen till och med ${advice.deliveredTo}, utan andra avgifter.`
  if (advice.kind === 'none') return `${paid} Inget mer ska krediteras på fakturan.`
  if (advice.kind === 'full') return `${paid} Fakturan har ingen sådan el: kreditera allt som återstår, ${money(advice.creditIncVat)} inkl. moms.`
  return `${paid} Gör en delkredit på ${money(advice.creditIncVat)} inkl. moms, så återstår ${money(advice.keepIncVat)} för den elen. Krediterar du hela fakturan måste de dagarna faktureras om efteråt.`
}

function CreditNoteForm({ flow }: { flow: InvoiceCreditFlow }) {
  const router = useRouter()
  const reasonId = useId()
  const [scope, setScope] = useState<'full' | 'lines'>('full')
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [state, setState] = useState<State>({ kind: 'edit' })
  const busy = useRef(false)
  const labels = new Map(flow.lines.map(line => [line.id, line.label]))
  const advice = flow.withdrawal
  const correctionCredits = flow.correction.kind !== 'none' && flow.correction.credit !== null

  async function post(mode: string, body: unknown): Promise<{ ok: boolean; body: Record<string, unknown> | null }> {
    const response = await fetch(`/api/internal/invoices/${encodeURIComponent(flow.invoiceId)}/credit?mode=${mode}`, {
      method: 'POST', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { ok: response.ok, body: await response.json().catch(() => null) as Record<string, unknown> | null }
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const trimmed = reason.trim()
    if (!trimmed || Array.from(trimmed).length > 1000) return setState({ kind: 'edit', message: 'Ange ett skäl på högst 1 000 tecken.' })
    const lines: RequestedLine[] = []
    if (scope === 'lines') {
      for (const line of flow.lines) {
        if (!Object.hasOwn(chosen, line.id)) continue
        const raw = chosen[line.id].trim()
        const amount = raw ? creditAmountInput(raw) : null
        if (raw && !amount) return setState({ kind: 'edit', message: `Ange beloppet för "${line.label}" i kronor med högst två decimaler, till exempel 125,50.` })
        lines.push(amount ? { line_id: line.id, amount_ex_vat: amount } : { line_id: line.id })
      }
      if (lines.length === 0) return setState({ kind: 'edit', message: 'Välj minst en rad.' })
    }
    busy.current = true
    setState({ kind: 'loading' })
    try {
      const response = await post('single_invoice_credit_preview', lines.length > 0 ? { lines } : {})
      if (!response.ok || !isResult(response.body)) {
        setState({ kind: 'edit', message: typeof response.body?.error === 'string' ? response.body.error : 'Förhandsvisningen kunde inte läsas. Försök igen.' })
        return
      }
      setState({ kind: 'review', shown: { result: response.body, lines, reason: trimmed, key: `credit-${crypto.randomUUID()}` } })
    } catch {
      setState({ kind: 'edit', message: 'Förhandsvisningen kunde inte läsas. Försök igen.' })
    } finally {
      busy.current = false
    }
  }

  async function issue(shown: Shown) {
    if (busy.current) return
    busy.current = true
    setState({ kind: 'issuing', shown })
    try {
      const { ok, body } = await post('single_invoice_credit', { idempotency_key: shown.key, reason: shown.reason, ...(shown.lines.length > 0 ? { lines: shown.lines } : {}) })
      if (!ok) {
        setState({ kind: 'review', shown, message: typeof body?.error === 'string' ? body.error : unconfirmed })
        return
      }
      const number = body?.credit_number, noteId = body?.credit_note_id
      if (typeof number !== 'string' || typeof noteId !== 'string' || !isResult(body)) {
        setState({ kind: 'review', shown, message: unconfirmed })
        return
      }
      setState({ kind: 'issued', number, noteId, originalNumber: body.original_invoice_number, amount: body.amount_inc_vat,
        customerNotice: 'customer_notice' in body && typeof body.customer_notice === 'string' ? body.customer_notice : null })
      router.refresh()
    } catch {
      setState({ kind: 'review', shown, message: unconfirmed })
    } finally {
      busy.current = false
    }
  }

  if (state.kind === 'issued') {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
        <p className="font-semibold">Kreditnota {state.number} är utfärdad.</p>
        <p className="mt-1">Den ändrar faktura {state.originalNumber} med {money(state.amount)} inkl. moms. När fakturan är skickad dras beloppet av på kundens nästa faktura. Hur mycket som återstår att dra av syns på kundkortet. Är hela fakturan krediterad kan du nu fakturera om perioden.</p>
        {state.customerNotice ? <p className="mt-1">{state.customerNotice}</p> : null}
        <a href={`/api/internal/invoices/${flow.invoiceId}/credit/${state.noteId}`} className="mt-2 inline-block font-semibold underline">Ladda ner kreditnota (PDF)</a>
      </div>
    )
  }
  if (state.kind === 'review' || state.kind === 'issuing') {
    const { shown } = state
    return (
      <div className="space-y-3 rounded-xl border border-slate-300 p-4" aria-busy={state.kind === 'issuing'}>
        <h3 className="font-semibold text-slate-950">Förhandsvisning: kreditnota på faktura {shown.result.original_invoice_number}</h3>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead><tr><th scope="col" className="pr-4">Rad</th><th scope="col" className="pr-4 text-right">Exkl. moms</th><th scope="col" className="pr-4 text-right">Moms</th><th scope="col" className="text-right">Inkl. moms</th></tr></thead>
            <tbody>{shown.result.lines.map(line => (
              <tr key={line.original_line_id}>
                <td className="pr-4">{labels.get(line.original_line_id) ?? 'Fakturarad'}</td>
                <td className="pr-4 text-right tabular-nums">{money(line.amount_ex_vat)}</td>
                <td className="pr-4 text-right tabular-nums">{money(line.vat_amount)}</td>
                <td className="text-right tabular-nums">{money(line.amount_inc_vat)}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr className="font-semibold"><td className="pr-4">Totalt</td><td className="pr-4 text-right tabular-nums">{money(shown.result.amount_ex_vat)}</td>
              <td className="pr-4 text-right tabular-nums">{money(shown.result.vat_amount)}</td><td className="text-right tabular-nums">{money(shown.result.amount_inc_vat)}</td></tr></tfoot>
          </table>
        </div>
        <p>Skäl: {shown.reason}</p>
        <p>{shown.result.original_status === 'credited' ? 'Fakturan blir helt krediterad.' : `Kvar att kreditera efteråt: ${money(shown.result.remaining_amount_inc_vat)}.`}</p>
        {advice?.kind === 'partial' && shown.result.original_status === 'credited' ? <p className="font-medium text-amber-900">{withdrawalAdviceText(advice)}</p> : null}
        <p className="text-slate-600">Kreditnotan får ett eget nummer när den utfärdas och kan sedan inte ändras eller tas bort.</p>
        {state.kind === 'review' && state.message ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={state.kind === 'issuing'} onClick={() => issue(shown)} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">
            {state.kind === 'issuing' ? 'Utfärdar …' : 'Utfärda kreditnotan'}
          </button>
          <button type="button" disabled={state.kind === 'issuing'} onClick={() => setState({ kind: 'edit' })} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-60">Ändra</button>
        </div>
      </div>
    )
  }
  const loading = state.kind === 'loading'
  return (
    <details className="rounded-xl border border-slate-200 p-4">
      <summary className="cursor-pointer font-semibold text-slate-950">Skapa kreditnota</summary>
      <form onSubmit={preview} className="mt-3 space-y-3" aria-busy={loading}>
        {correctionCredits ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">En rättelse som krediterar fakturan finns redan. Kreditera inte samma belopp en gång till.</p> : null}
        {advice ? (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <p>{withdrawalAdviceText(advice)}</p>
            {advice.kind === 'partial' ? (
              <button type="button" disabled={loading} onClick={() => {
                setScope('lines')
                setChosen(Object.fromEntries(advice.lines.map(line => [line.lineId, line.amountExVat.replace('.', ',')])))
              }} className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold disabled:opacity-60">Fyll i delkrediten</button>
            ) : null}
          </div>
        ) : null}
        <fieldset disabled={loading} className="space-y-2">
          <legend className="font-semibold">Vad ska krediteras?</legend>
          <label className="flex gap-2"><input type="radio" name="scope" checked={scope === 'full'} onChange={() => setScope('full')} />Allt som återstår på fakturan</label>
          <label className="flex gap-2"><input type="radio" name="scope" checked={scope === 'lines'} onChange={() => setScope('lines')} />Valda rader</label>
          {scope === 'lines' ? (
            <ul className="space-y-2 pl-5">{flow.lines.map(line => (
              <li key={line.id} className="flex flex-wrap items-center gap-2">
                <label className="flex gap-2"><input type="checkbox" checked={Object.hasOwn(chosen, line.id)}
                  onChange={event => setChosen(current => {
                    const next = { ...current }
                    if (event.target.checked) next[line.id] = ''
                    else delete next[line.id]
                    return next
                  })} />{line.label}</label>
                {Object.hasOwn(chosen, line.id) ? (
                  <input inputMode="decimal" value={chosen[line.id]} aria-label={`Belopp exkl. moms för ${line.label}`} placeholder="Hela raden, eller belopp exkl. moms"
                    onChange={event => setChosen(current => ({ ...current, [line.id]: event.target.value }))} className="w-64 rounded-lg border border-slate-300 px-2 py-1" />
                ) : null}
              </li>
            ))}</ul>
          ) : null}
          <label htmlFor={reasonId} className="block font-semibold">Skäl</label>
          <textarea id={reasonId} required maxLength={2000} rows={3} value={reason} onChange={event => setReason(event.target.value)} className="block w-full rounded-lg border border-slate-300 px-3 py-2" />
          <p className="text-slate-600">Högst 1 000 tecken. Skälet sparas med kreditnotan men skrivs inte på den.</p>
        </fieldset>
        {state.kind === 'edit' && state.message ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
        <button type="submit" disabled={loading} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">{loading ? 'Räknar …' : 'Förhandsgranska'}</button>
      </form>
    </details>
  )
}

function CorrectionPart({ flow, canCorrect }: { flow: InvoiceCreditFlow; canCorrect: boolean }) {
  const { correction } = flow
  const legs = correction.kind === 'none' ? null : (
    <ul className="mt-2 space-y-1">
      {correction.credit ? <li>Kredit av den tidigare förbrukningen: {correction.credit.quantityKwh?.replace('.', ',') ?? '—'} kWh, {billed(correction.credit)}</li> : null}
      {correction.charge ? <li>Ny debitering med rätt förbrukning: {correction.charge.quantityKwh?.replace('.', ',') ?? '—'} kWh, {billed(correction.charge)}</li> : null}
    </ul>
  )
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <h3 className="font-semibold text-slate-950">Rättelse av förbrukningen</h3>
      {correction.kind === 'registered' ? (
        <>
          <p className="mt-1">Rättelsen av faktura {flow.invoiceNumber} registrerades {correction.registeredOn}. Skäl: {correction.reason}</p>
          {legs}
          <p className="mt-2 text-slate-600">{correction.charge?.invoiceNumber ? 'Rättelsen är klar: det rätta beloppet är fakturerat.' : 'Rättelsen är klar när den nya fakturan är godkänd och skickad.'}</p>
        </>
      ) : correction.kind === 'prepared' ? (
        <>
          <p className="mt-1">Slutliga mätvärden har gett ett rättat underlag för faktura {flow.invoiceNumber}.</p>
          {legs}
          {correction.registration && canCorrect ? <RegisterCorrection flow={flow} registration={correction.registration} />
            : flow.provider === 'capway' ? <p className="mt-2 text-slate-600">Capway-fakturor kan inte knytas till rättelsen här. Kontrollera att beloppen ovan kommer med i fakturagranskningen för månaden. Skapa en uppgift om något saknas.</p>
            : <p className="mt-2 text-slate-600">Rättelsen följer nu den vanliga fakturagranskningen.</p>}
        </>
      ) : <p className="mt-1 text-slate-600">Inget rättat underlag finns. {flow.fullyCredited ? 'Fakturera om perioden ovan när pris och mätvärden är rättade.' : 'Kreditera hela fakturan med en kreditnota och fakturera sedan om perioden med rätt pris och mätvärden.'}</p>}
      {correction.kind !== 'registered' && canCorrect ? flow.openTaskId
        ? <p className="mt-2 font-medium">En uppgift om att rätta fakturan är öppen.</p>
        : <CorrectionTaskForm invoiceId={flow.invoiceId} /> : null}
    </div>
  )
}

function billed(leg: { month: string; invoiceNumber: string | null }) {
  return leg.invoiceNumber ? `på faktura ${leg.invoiceNumber}` : `väntar på fakturering för ${leg.month}`
}

function CorrectionTaskForm({ invoiceId }: { invoiceId: string }) {
  const id = useId()
  const [state, action, pending] = useActionState<CorrectionTaskState, FormData>(createInvoiceCorrectionTaskAction, { status: 'idle', message: '' })
  if (state.status === 'success') return <p role="status" className="mt-2 font-medium">{state.message}</p>
  return (
    <details className="mt-2">
      <summary className="cursor-pointer font-semibold">Skapa uppgift om rättelse</summary>
      <form action={action} className="mt-2 space-y-2">
        <input type="hidden" name="invoice_id" value={invoiceId} />
        <label htmlFor={id} className="block font-semibold">Vad är fel?</label>
        <textarea id={id} name="reason" required maxLength={1000} rows={2} className="block w-full rounded-lg border border-slate-300 px-3 py-2" />
        {state.status === 'error' ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
        <button disabled={pending} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-60">Skapa uppgift</button>
      </form>
    </details>
  )
}

function RegisterCorrection({ flow, registration }: { flow: InvoiceCreditFlow; registration: { underlayId: string; sourceValueId: string } }) {
  const router = useRouter()
  const id = useId()
  const [reason, setReason] = useState('')
  const [state, setState] = useState<{ kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' })
  const originalUnderlayId = flow.originalUnderlayId

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = reason.trim()
    if (state.kind === 'saving') return
    if (!trimmed || Array.from(trimmed).length > 1000) return setState({ kind: 'error', message: 'Ange ett skäl på högst 1 000 tecken.' })
    setState({ kind: 'saving' })
    try {
      const response = await fetch(`/api/internal/invoices/${encodeURIComponent(flow.invoiceId)}/corrections`, {
        method: 'POST', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ original_underlay_id: originalUnderlayId, corrected_underlay_id: registration.underlayId, source_value_id: registration.sourceValueId, reason: trimmed }),
      })
      const body = await response.json().catch(() => null) as Record<string, unknown> | null
      if (!response.ok || body?.original_invoice_id !== flow.invoiceId) {
        setState({ kind: 'error', message: typeof body?.error === 'string' ? body.error : 'Rättelsen kunde inte bekräftas. Försök igen med samma skäl.' })
        return
      }
      setState({ kind: 'saved' })
      router.refresh()
    } catch {
      setState({ kind: 'error', message: 'Rättelsen kunde inte bekräftas. Försök igen med samma skäl.' })
    }
  }

  if (state.kind === 'saved') return <p role="status" className="mt-2 font-medium">Rättelsen är registrerad mot faktura {flow.invoiceNumber}. Nya beloppet granskas och godkänns i den vanliga fakturagranskningen.</p>
  return (
    <form onSubmit={submit} className="mt-3 space-y-2" aria-busy={state.kind === 'saving'}>
      <label htmlFor={id} className="block font-semibold">Skäl till rättelsen</label>
      <textarea id={id} required maxLength={2000} rows={2} value={reason} onChange={event => setReason(event.target.value)} className="block w-full rounded-lg border border-slate-300 px-3 py-2" />
      {state.kind === 'error' ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
      <button disabled={state.kind === 'saving'} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">{state.kind === 'saving' ? 'Registrerar …' : 'Registrera rättelsen'}</button>
    </form>
  )
}
