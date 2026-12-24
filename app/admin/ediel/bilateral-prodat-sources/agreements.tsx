'use client'
// r4456: AV05
import { useActionState } from 'react'
import { registerBilateralAgreementAction, withdrawBilateralAgreementAction, type BilateralAgreementResult } from './actions'

export type RegisteredAgreement = { id: string; label: string }
const control = 'mt-1 w-full rounded border border-gray-400 bg-white p-2 text-black'
const button = 'min-h-11 rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50'
const Result = ({ result }: { result: BilateralAgreementResult }) => result
  ? 'error' in result ? <p role="alert" className="text-red-800">{result.error}</p> : <p role="status" className="text-emerald-800">{result.saved}</p> : null

export default function BilateralAgreements({ gridOwners, agreements }: { gridOwners: { id: string; label: string }[]; agreements: RegisteredAgreement[] }) {
  const [registered, register, registering] = useActionState(registerBilateralAgreementAction, null)
  const [withdrawn, withdraw, withdrawing] = useActionState(withdrawBilateralAgreementAction, null)
  return <div className="mb-8 space-y-8">
    <section aria-labelledby="register-title"><h2 id="register-title" className="text-xl font-semibold">Registrera överenskommelse om H</h2>
      <p>H (orsak Z25) får bara användas om ni har kommit överens om det med nätföretaget. Registreringen räcker inte för att sända: originalet ska också lämnas in och granskas av en annan person.</p>
      <form action={register} className="mt-3 space-y-4">
        <label className="block">Nätföretag<select name="grid_owner_id" required defaultValue="" className={control}><option value="">Välj nätföretag</option>{gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.label}</option>)}</select></label>
        <label className="block">Vad gäller den?<select name="kind" required defaultValue="" className={control}><option value="">Välj</option><option value="normal_start_h">Start: Z03 och svaret Z04</option><option value="own_end_h">Slut: Z05</option></select></label>
        <label className="block">Ska nätföretagets meddelande starta eller avsluta leveransen i systemet?<select name="agreed" required defaultValue="" className={control}><option value="">Välj</option><option value="yes">Ja, det står i överenskommelsen</option><option value="no">Nej eller oklart, en handläggare avgör varje gång</option></select></label>
        <label className="block">Första dag<input type="date" name="first_day" required className={control} /></label>
        <label className="block">Sista dag, om den har en<input type="date" name="last_day" className={control} /></label>
        <label className="block">Överenskommelsens beteckning<input name="source_reference" required maxLength={200} autoComplete="off" className={control} /></label>
        <button className={button} disabled={registering}>Registrera överenskommelsen</button><Result result={registered} />
      </form></section>
    {agreements.length ? <section aria-labelledby="withdraw-title"><h2 id="withdraw-title" className="text-xl font-semibold">Avsluta överenskommelse</h2>
      <p>Den slutar gälla direkt. Ett Z03 med H som väntar i kö skickas då inte.</p>
      <form action={withdraw} className="mt-3 space-y-4">
        <label className="block">Överenskommelse<select name="agreement_id" required defaultValue="" className={control}><option value="">Välj överenskommelse</option>{agreements.map(agreement => <option key={agreement.id} value={agreement.id}>{agreement.label}</option>)}</select></label>
        <label className="block">Varför avslutas den?<input name="reason" required maxLength={500} autoComplete="off" className={control} /></label>
        <button className={button} disabled={withdrawing}>Avsluta överenskommelsen</button></form></section> : null}
    <Result result={withdrawn} />
  </div>
}
