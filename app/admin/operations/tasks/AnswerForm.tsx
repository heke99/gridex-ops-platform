'use client'
import { adminProblem } from '@/lib/admin/adminProblem'

import { useState, useTransition } from 'react'
import type { AnswerInput, AnswerOutcome, AnswerPage, AnswerView, SearchHit, SwitchOption } from '@/lib/ediel/answers/gridOwnerAnswer'
import { formatAdminDateTime } from '@/lib/ui/format'
import { answeredElsewhereAction, checkAgainAction, searchAnswerAction, sendAnswerAction } from './answerActions'

const EVENT: Record<string, string> = {
  Z02: 'Nätägaren har svarat på en fråga om en anläggning.', Z04: 'Nätägaren har bekräftat en leverans eller ett byte.', Z05: 'Nätägaren meddelar att en leverans upphör.',
  Z06: 'Nätägaren har ändrat uppgifter om en anläggning.', Z10: 'Nätägaren har bytt mätare eller mätmetod.', Z14: 'Nätägaren har svarat på en begäran om mätvärden.', Z15: 'Nätägaren meddelar att ett uppdrag om mätvärden upphör.',
}
const REFUSAL: Record<string, { label: string; sent: string; family: string; error: string; detail: string }> = {
  point_unknown: {
    label: 'Vi känner inte igen anläggningen', sent: 'Anläggningen kan inte identifieras',
    family: 'APERAK', error: '40', detail: '105',
  },
}

export function RefusalSummary({ reason, isPlatformAdmin }: { reason: string; isPlatformAdmin: boolean }) {
  const refusal = REFUSAL[reason]
  return <>Nej. {refusal.sent}.
    {isPlatformAdmin ? <details className="text-xs"><summary>Koder</summary>
      <dl>
        <dt>Typ av kvittens</dt><dd>{refusal.family}</dd>
        <dt>Felkod</dt><dd>ERC {refusal.error}</dd>
        <dt>Förklaring</dt><dd>FTX {refusal.detail}</dd>
      </dl>
    </details> : null}
  </>
}

const button = 'inline-flex min-h-11 items-center rounded-2xl px-4 text-sm font-semibold disabled:opacity-50'
const primary = `${button} bg-emerald-700 text-white hover:bg-emerald-800`, secondary = `${button} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`
const card = 'rounded-2xl border border-slate-200 bg-white p-4'

function Copy({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return <button type="button" className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold" onClick={() => { void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => setCopied(false)) }}>
    {copied ? 'Kopierat' : 'Kopiera'}</button>
}

function Compare({ option }: { option: SwitchOption }) {
  return <span className="mt-1 block text-xs text-slate-700">
    {option.same.length ? <span className="block">Lika: {option.same.join(', ')}.</span> : null}
    {option.differs.map(item => <span key={item} className="block text-amber-900">Skiljer. {item}.</span>)}
  </span>
}

// Display a candidate only. Even a single result can differ from the message.
export function singleSwitchToShow(result: { hits: SearchHit[]; more?: boolean }, lineCount: number) {
  if (lineCount !== 1 || result.more !== false || result.hits.length !== 1) return null
  const [hit] = result.hits
  return hit.company === null && hit.switches.length === 1 ? hit.switches[0] : null
}

export default function AnswerForm({ view, page, isPlatformAdmin, now }: { view: AnswerView; page: AnswerPage; isPlatformAdmin: boolean; now: string }) {
  const [picked, setPicked] = useState<Record<number, string>>({})
  const [extra, setExtra] = useState<SwitchOption[]>([])
  const [confirming, setConfirming] = useState(false)
  const [outcome, setOutcome] = useState<AnswerOutcome | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<{ hits: SearchHit[]; message: string; more?: boolean } | null>(null)
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()

  const replies = view.answers.filter(answer => answer.family === 'APERAK'), elsewhere = view.choices.find(choice => choice.choice === 'elsewhere')
  const answered = view.openLines.length === 0 && !view.contrlMissing
  const uncertain = view.obstacle !== null, late = view.dueAt !== null && view.dueAt <= now
  const receiver = page.sender.name ?? (page.sender.edielId ? `nätägaren med Ediel-id ${page.sender.edielId}` : null)
  const canChoose = view.mayAnswer && !answered && !elsewhere && !uncertain && receiver !== null && page.lines.length === view.openLines.length && view.openLines.length > 0
  const complete = canChoose && page.lines.every(line => picked[line.line])
  const candidate = search && canChoose && ['Z04', 'Z05'].includes(view.code)
    ? singleSwitchToShow(search, page.lines.length) : null
  const suggestions = candidate && !extra.some(item => item.id === candidate.id) ? [...extra, candidate] : extra
  const switchesFor = (line: AnswerPage['lines'][number]) => [...line.switches, ...suggestions.filter(item => !line.switches.some(own => own.id === item.id))]
  const showSwitches = (options: SwitchOption[]) => setExtra(all => [...all, ...options.filter(item => !all.some(own => own.id === item.id))])
  const findSwitch = () => start(async () => {
    const result = await searchAnswerAction(view.taskId, query)
      .catch(() => ({ hits: [], message: adminProblem('GX-OPERATIONS-D141', 'Sökningen kunde inte göras. Försök igen.') }))
    setSearch(result)
  })
  const run = (work: () => Promise<AnswerOutcome>) => start(async () => {
    setOutcome(await work().catch(() => ({ ok: false, message: adminProblem('GX-OPERATIONS-D142', 'Det gick inte att slutföra. Läs in sidan igen och kontrollera om svaret är skickat.', 'verify') })))
    setConfirming(false)
  })
  const choices = (): AnswerInput[] => page.lines.map(line => {
    const [choice, value] = picked[line.line].split(':')
    return choice === 'refuse' ? { line: line.line, choice, reason: value } : { line: line.line, choice: 'match', switchId: value }
  })

  return <>
    {outcome ? <p role={outcome.ok ? 'status' : 'alert'} className={`rounded-2xl border p-4 text-sm font-semibold ${outcome.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{outcome.message}{!outcome.ok ? ' Kontakta Gridex om du behöver hjälp med uppgiften.' : null}</p> : null}

    <section className={card}>
      <h2 className="text-lg font-semibold">Det här har hänt</h2>
      <p className="mt-1 text-sm">{EVENT[view.code] ?? 'Nätägaren har skickat ett meddelande.'} Det kom {formatAdminDateTime(view.receivedAt)}.</p>
      {!answered && !elsewhere ? <p className={`mt-1 text-sm font-semibold ${late ? 'text-red-800' : ''}`}>
        {view.dueAt === null ? 'Svara så snart det går.' : late ? `Svaret skulle ha skickats senast ${formatAdminDateTime(view.dueAt)}. Det går fortfarande att svara. Gör det så snart du kan.` : `Svara senast ${formatAdminDateTime(view.dueAt)}.`}</p> : null}
      <p className="mt-1 text-sm">Nätägare: {receiver ?? 'okänd'}. Svaret skickas från {view.companyName}.</p>
      {replies.map(reply => <p key={reply.id} role="status" className="mt-2 text-sm font-semibold text-emerald-800">
        {reply.status === 'sent' ? `Skickat kl. ${formatAdminDateTime(reply.at)}` : reply.status === 'delivery_uncertain' ? `Osäkert om svaret från ${formatAdminDateTime(reply.at)} kom fram. Kontrollera med nätägaren innan du svarar igen` : `Klart och på väg sedan ${formatAdminDateTime(reply.at)}`}. {reply.outcome === 'negative' ? 'Svaret var nej.' : 'Svaret var ja.'}
      </p>)}
      {elsewhere ? <p className="mt-2 text-sm font-semibold">Nätägaren fick svaret på annat sätt. Anteckning {formatAdminDateTime(elsewhere.at)}: {elsewhere.note}</p> : null}
    </section>

    {page.lines.map(line => <section key={line.line} className={card}>
      <h2 className="text-lg font-semibold">Anläggning {page.lines.length > 1 ? line.line : ''}</h2>
      <dl className="mt-2 grid gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2"><dt className="font-semibold">Anläggnings-id och mätpunkt</dt><dd className="break-all font-mono text-base">{line.point ?? 'saknas i meddelandet'}</dd>{line.point ? <Copy value={line.point} /> : null}</div>
        <div className="flex flex-wrap items-center gap-2"><dt className="font-semibold">Ärendereferens</dt><dd className="break-all">{line.reference ?? 'saknas eller är inte entydig'}</dd>{line.reference ? <Copy value={line.reference} /> : null}</div>
        {line.start ? <div className="flex gap-2"><dt className="font-semibold">Datum</dt><dd>{line.start}</dd></div> : null}
      </dl>
      <div className="mt-3 text-sm">
        {line.hits.filter(hit => hit.company === null).length === 0 ? <p>{isPlatformAdmin ? `Finns inte hos ${view.companyName}.` : 'Finns inte hos er.'} Kontrollera numret eller sök på kundens namn.</p> : null}
        {line.hits.map(hit => <p key={hit.key} className={hit.company ? 'text-amber-900' : ''}>{hit.company ? `Finns i ett annat bolag, ${hit.company}: ${hit.label}. Svaret skickas ändå från ${view.companyName} och kopplas inte dit.` : `Finns hos oss: ${hit.label}`}</p>)}
      </div>
      {canChoose ? <fieldset disabled={pending || confirming} className="mt-3 space-y-2">
        <legend className="font-semibold">Välj svar</legend>
        {switchesFor(line).map(option => <label key={option.id} className="flex gap-3 rounded-xl border border-slate-200 p-3 text-sm">
          <input type="radio" name={`line-${line.line}`} checked={picked[line.line] === `match:${option.id}`} onChange={() => {
            if (option === candidate) showSwitches([option])
            setPicked(all => ({ ...all, [line.line]: `match:${option.id}` }))
          }} />
          <span><span className="font-semibold">Koppla till bytet och godkänn</span><span className="block">{option.label}</span><Compare option={option} /></span></label>)}
        {['Z04', 'Z05'].includes(view.code) && !switchesFor(line).length ? <p className="text-sm">Inget öppet byte liknar det här. Sök nedan om du vet vilket det är.</p> : null}
        {line.refusals.map(reason => <label key={reason} className="flex gap-3 rounded-xl border border-slate-200 p-3 text-sm">
          <input type="radio" name={`line-${line.line}`} checked={picked[line.line] === `refuse:${reason}`} onChange={() => setPicked(all => ({ ...all, [line.line]: `refuse:${reason}` }))} />
          <span><span className="font-semibold">Nej, svara nätägaren</span><span className="block">{REFUSAL[reason].label}</span></span></label>)}
        {!line.refusals.length ? <p className="text-sm">Reglerna ger inget säkert nej för den här raden. Stämmer uppgifterna inte, kontakta nätägaren.</p> : null}
      </fieldset> : null}
    </section>)}

    {!view.mayAnswer && !answered && !elsewhere ? <section className={card}><p className="text-sm font-semibold">Du får inte svara på det här meddelandet. Be någon med rätt att svara ta hand om det.</p>
      <p className="text-sm">{view.answerers.length ? `Får svara: ${view.answerers.join(', ')}.` : 'Ingen i bolaget får svara. Kontakta Gridex.'}</p></section> : null}

    {!answered && !elsewhere ? <section className={card}>
      <h2 className="text-lg font-semibold">Sök kund eller anläggning</h2>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); findSwitch() }}>
        <input type="search" aria-label="Anläggnings-id, mätpunkt, namn, kundnummer, adress eller referens" placeholder="Anläggnings-id, namn, kundnummer, adress eller referens" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} className="h-11 min-w-0 flex-1 rounded-2xl border border-slate-300 px-4 text-sm" />
        <button disabled={pending} className={secondary}>Sök</button>
      </form>
      <p className="mt-1 text-xs text-slate-700">{isPlatformAdmin ? 'Du söker i alla bolag.' : `Du söker hos ${view.companyName}.`}</p>
      {search ? <div className="mt-2 space-y-2 text-sm"><p role="status">{search.message}</p>
        {search.hits.map(hit => <div key={hit.key} className="rounded-xl border border-slate-200 p-3"><p>{hit.label}{hit.company ? ` · bolag ${hit.company}, kan inte kopplas` : ''}</p>
          {hit.switches.length ? canChoose && page.lines.length === 1 && hit.switches.length === 1 &&
            switchesFor(page.lines[0]).some(option => option.id === hit.switches[0].id)
            ? <p className="text-xs">Bytet visas bland svaren ovan. Du väljer själv vilket svar som är rätt.</p>
            : <button type="button" disabled={!canChoose || pending || confirming} className={`${secondary} mt-2`} onClick={() => showSwitches(hit.switches)}>Visa bytet bland svaren</button>
            : hit.company ? null : <p className="text-xs">Inget öppet byte finns här. Kontrollera att du har valt rätt anläggning.</p>}</div>)}</div> : null}
    </section> : null}

    {uncertain ? <section className={card}><h2 className="text-lg font-semibold">Inget entydigt svar</h2>
      <p className="mt-1 text-sm">Reglerna säger inte säkert vilket svar som är rätt, så systemet skickar inget. Kontakta nätägaren och kom överens om svaret.</p></section> : null}

    {!answered && !elsewhere ? <section className={card}>
      {confirming ? <div role="group" aria-label="Bekräfta svaret">
        <h2 className="text-lg font-semibold">Det här skickas</h2>
        <p className="mt-1 text-sm">Skickas via Ediel till {receiver}, från {view.companyName}.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{page.lines.map(line => {
          const [choice, value] = picked[line.line].split(':')
          return <li key={line.line}>{line.point ?? `Rad ${line.line}`}: {choice === 'refuse' ? <RefusalSummary reason={value} isPlatformAdmin={isPlatformAdmin} /> : `Ja, godkänt för ${switchesFor(line).find(item => item.id === value)?.label ?? 'valt byte'}. Systemet prövar först att det stämmer. Stämmer det inte skickas inget.`}</li>
        })}</ul>
        <p className="mt-2 text-sm">Ett skickat svar går inte att ändra.</p>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={pending} className={primary} onClick={() => run(() => sendAnswerAction(view.taskId, choices()))}>{pending ? 'Skickar' : 'Skicka svaret'}</button>
          <button type="button" disabled={pending} className={secondary} onClick={() => setConfirming(false)}>Ändra</button></div>
      </div> : <div className="flex flex-wrap gap-2">
        {canChoose ? <button type="button" disabled={!complete || pending} className={primary} onClick={() => { setOutcome(null); setConfirming(true) }}>Granska svaret</button> : null}
        {view.mayAnswer ? <button type="button" disabled={pending} className={secondary} onClick={() => run(() => checkAgainAction(view.taskId))}>{pending ? 'Kontrollerar' : 'Kontrollera igen'}</button> : null}
        {receiver ? <p className="w-full text-xs text-slate-700">Skickas via Ediel. Kontrollera igen när du har rättat uppgifter om kunden eller bytet.</p> : <p role="alert" className="w-full text-sm text-amber-900">Det går inte att avgöra vem som ska få svaret. Kontakta Gridex för att kontrollera nätägarens uppgifter.</p>}
      </div>}
    </section> : null}

    {!answered && !elsewhere ? <section className={card}>
      <h2 className="text-lg font-semibold">Kontakta nätägaren</h2>
      <p className="mt-1 text-sm">{page.sender.phone || page.sender.email ? [page.sender.phone, page.sender.email].filter(Boolean).join(' · ') : 'Kontaktuppgifter saknas. Lägg in dem på nätägaren.'}</p>
      {view.mayAnswer ? <details className="mt-3" open={uncertain}><summary className="cursor-pointer text-sm font-semibold">Nätägaren har fått svaret på annat sätt</summary>
        <form className="mt-2 space-y-2" onSubmit={event => { event.preventDefault(); run(() => answeredElsewhereAction(view.taskId, note)) }}>
          <label className="block text-sm">Hur och när fick nätägaren svaret? Skriv inga personuppgifter.
            <textarea required minLength={10} maxLength={1000} rows={3} value={note} onChange={event => setNote(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 p-2" /></label>
          <button disabled={pending || note.trim().length < 10} className={secondary}>Spara och stäng uppgiften</button>
        </form></details> : null}
    </section> : null}
  </>
}
