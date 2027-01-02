'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { openCaseAction, requestCodeAction, type CaseAnswer } from './actions'

const BUTTON = 'rounded-xl bg-slate-950 px-5 py-3 font-semibold text-white disabled:opacity-60'

export function SecureCaseView() {
  const token = useRef('')
  const [step, setStep] = useState<'start' | 'code' | 'open' | 'stopped'>('start')
  const [message, setMessage] = useState('')
  const [code, setCode] = useState('')
  const [opened, setOpened] = useState<Extract<CaseAnswer, { ok: true }> | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!window.location.hash) return
    token.current = window.location.hash.slice(1)
    // Det hemliga ska inte ligga kvar i adressfältet eller i historiken.
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  const refused = (answer: Extract<CaseAnswer, { ok: false }>) => {
    setMessage(answer.message)
    if (answer.final) setStep('stopped')
  }
  const sendCode = () => start(async () => {
    if (!token.current) { setMessage('Öppna sidan med länken i mejlet.'); return }
    const answer = await requestCodeAction(token.current)
    if (!answer.ok) { refused(answer); return }
    setCode(''); setStep('code'); setMessage('Vi har skickat en kod till adressen som fick mejlet.')
  })
  const open = () => start(async () => {
    const answer = await openCaseAction(token.current, code)
    if (!answer.ok) { refused(answer); return }
    token.current = ''
    setMessage(''); setOpened(answer); setStep('open')
  })

  const details = step === 'open' ? opened?.details : null
  return (
    <div className="mt-6 space-y-5 text-slate-800">
      {step === 'start' ? <>
        <p>Här hämtar du kundens uppgifter och fullmakten i ärendet. När du går vidare skickar vi en kod till adressen som fick mejlet.</p>
        <button type="button" className={BUTTON} disabled={pending} onClick={sendCode}>{pending ? 'Skickar…' : 'Skicka kod'}</button>
      </> : null}
      <p role="status" aria-live="polite" className={message ? '' : 'sr-only'}>{message}</p>
      {step === 'code' ? <form className="space-y-4" onSubmit={event => { event.preventDefault(); open() }}>
        <label className="block font-semibold" htmlFor="case-code">Kod ur mejlet</label>
        <input id="case-code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} value={code}
          onChange={event => setCode(event.target.value)} className="w-40 rounded-xl border border-slate-400 px-3 py-2 text-lg tracking-widest" />
        <p className="text-sm">Länken kan öppnas en gång. Uppgifterna visas i högst 30 minuter.</p>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={BUTTON} disabled={pending}>{pending ? 'Öppnar…' : 'Öppna ärendet'}</button>
          <button type="button" className="rounded-xl border border-slate-400 px-5 py-3 font-semibold" disabled={pending} onClick={sendCode}>Skicka en ny kod</button>
        </div>
      </form> : null}
      {details ? <>
        <p>Stäng inte sidan förrän du är klar. Länken går inte att öppna igen.</p>
        <dl className="grid gap-3 sm:grid-cols-[14rem_1fr]">
          {([['Ärendenummer', details.caseReference], ['Elhandelsföretag', details.company], ['Nätägare', details.gridOwner], ['Kundens namn', details.name],
            ['Person- eller organisationsnummer', details.identity], ['Kundnummer hos elhandelsföretaget', details.customerNumber], ['Anläggningens adress', details.address],
            ['Anläggnings-ID', details.facilityId], ['Fullmaktens referens', details.poaReference], ['Fullmaktens verifikatsnummer', details.poaVerification]] as const)
            .filter(([, value]) => value).map(([label, value]) => <div key={label} className="contents"><dt className="font-semibold">{label}</dt><dd className="break-words">{value}</dd></div>)}
        </dl>
        {details.asks.length ? <div><h2 className="font-semibold">Vi behöver</h2><ul className="list-disc pl-5">{details.asks.map(ask => <li key={ask}>{ask}</li>)}</ul></div> : null}
        <form method="post" action="/api/natagare/fullmakt">
          <input type="hidden" name="session" value={opened?.session ?? ''} />
          <button type="submit" className={BUTTON}>Hämta fullmakten (PDF)</button>
        </form>
        <p>Svara på mejlet med ärendenumret i ämnesraden. Skriv inte personnummer i svaret.</p>
      </> : null}
    </div>
  )
}
