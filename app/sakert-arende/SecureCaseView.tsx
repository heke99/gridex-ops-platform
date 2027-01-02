'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { openCaseAction, requestCodeAction, resumeCaseAction, type CaseAnswer } from './actions'

const BUTTON = 'rounded-xl bg-slate-950 px-5 py-3 font-semibold text-white disabled:opacity-60'

export function SecureCaseView() {
  const token = useRef('')
  const [step, setStep] = useState<'start' | 'code' | 'open' | 'stopped'>('start')
  const [message, setMessage] = useState('')
  const [code, setCode] = useState('')
  const [details, setDetails] = useState<Extract<CaseAnswer, { ok: true }>['details']>()
  const [pending, start] = useTransition()

  const show = (found: NonNullable<typeof details>) => {
    token.current = ''
    // Ärendets id är inte hemligt. Utan sessionskakan visar det ingenting.
    window.history.replaceState(null, '', `${window.location.pathname}#${found.link}`)
    setMessage(''); setDetails(found); setStep('open')
  }

  useEffect(() => {
    const reference = window.location.hash.slice(1)
    if (!reference) return
    start(async () => {
      // Ett ärende som redan är öppnat i webbläsaren visas igen efter en omladdning.
      const answer = await resumeCaseAction(reference).catch(() => null)
      if (answer?.ok && answer.details) { show(answer.details); return }
      if (answer && !answer.ok) { setMessage(answer.message); if (answer.final) { setStep('stopped'); return } }
      if (reference.length < 40) { if (!answer) setMessage('Tiden har gått ut, eller så öppnades ärendet i en annan webbläsare. Svara på mejlet så skickar vi en ny länk.'); setStep('stopped'); return }
      token.current = reference
      // Det hemliga ska inte ligga kvar i adressfältet eller i historiken.
      window.history.replaceState(null, '', window.location.pathname)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- adressen läses en gång, när sidan öppnas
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
    if (answer.details) show(answer.details)
  })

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
      {step === 'open' && details ? <>
        <p>Du kan ladda om sidan i den här webbläsaren i 30 minuter från att du öppnade ärendet. Sedan går uppgifterna inte att visa igen.</p>
        <dl className="grid gap-3 sm:grid-cols-[14rem_1fr]">
          {([['Ärendenummer', details.caseReference], ['Begäran kommer från', details.company], [details.supplier ? 'Nuvarande elhandelsföretag' : 'Nätägare', details.recipient], ['Kundens namn', details.name],
            ['Person- eller organisationsnummer', details.identity], [`Kundnummer hos ${details.company}`, details.customerNumber], ['Anläggningens adress', details.address],
            ['Anläggnings-ID', details.facilityId], ['Fullmaktens referens', details.poaReference], ['Fullmaktens verifikatsnummer', details.poaVerification]] as const)
            .filter(([, value]) => value).map(([label, value]) => <div key={label} className="contents"><dt className="font-semibold">{label}</dt><dd className="break-words">{value}</dd></div>)}
        </dl>
        {details.asks.length ? <div><h2 className="font-semibold">Vi behöver</h2><ul className="list-disc pl-5">{details.asks.map(ask => <li key={ask}>{ask}</li>)}</ul></div> : null}
        <form method="post" action="/sakert-arende/fullmakt">
          <input type="hidden" name="case" value={details.link} />
          <button type="submit" className={BUTTON}>Hämta fullmakten (PDF)</button>
        </form>
        <p>Svara på mejlet med ärendenumret i ämnesraden. Skriv inte personnummer i svaret.</p>
      </> : null}
    </div>
  )
}
