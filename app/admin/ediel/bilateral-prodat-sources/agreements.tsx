'use client'
// r4456: AV05
import { useActionState } from 'react'
import type { BilateralAgreement } from '@/lib/ediel/production/bilateralAgreements'
import { approveBilateralAgreementAction, registerBilateralAgreementAction, withdrawBilateralAgreementAction, type BilateralAgreementResult } from './actions'

const control = 'mt-1 w-full rounded border border-gray-400 bg-white p-2 text-black'
const button = 'min-h-11 rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50'
const STATUS: Record<BilateralAgreement['status'], string> = {
  waiting: 'Avstängt. Väntar på superadmin', future: 'Godkänt. Börjar gälla första dagen', active: 'Påslaget', expired: 'Avstängt. Sista dagen har passerat', withdrawn: 'Avstängt. Återkallat',
}
const place = (environment: string) => environment === 'test' ? 'Test' : 'Produktion'
const Result = ({ result }: { result: BilateralAgreementResult }) => result
  ? 'error' in result ? <p role="alert" className="text-red-800">{result.error}</p> : <p role="status" className="text-emerald-800">{result.saved}</p> : null
const Choice = ({ agreements }: { agreements: BilateralAgreement[] }) => <label className="block">Avtal<select name="agreement_id" required defaultValue="" className={control}>
  <option value="">Välj avtal</option>{agreements.map(a => <option key={a.id} value={a.id}>{`${a.gridCompany ?? 'Okänt nätföretag'} · ${place(a.environment)} · ${a.sourceReference}`}</option>)}</select></label>

export default function BilateralAgreements({ gridOwners, agreements, canWrite, canApprove }: { gridOwners: { id: string; label: string }[]; agreements: BilateralAgreement[]; canWrite: boolean; canApprove: boolean }) {
  const [registered, register, registering] = useActionState(registerBilateralAgreementAction, null)
  const [approved, approve, approving] = useActionState(approveBilateralAgreementAction, null)
  const [withdrawn, withdraw, withdrawing] = useActionState(withdrawBilateralAgreementAction, null)
  const active = agreements.filter(a => a.status === 'active'), waiting = agreements.filter(a => a.status === 'waiting'), open = agreements.filter(a => a.status !== 'withdrawn')
  return <div className="mb-8 space-y-8">
    <section aria-labelledby="z03h-title" className="rounded border border-gray-300 p-4"><h2 id="z03h-title" className="text-xl font-semibold">{active.length ? 'Överenskommen anmälan är påslagen för vissa nätföretag' : 'Överenskommen anmälan är avstängd'}</h2>
      <p>{active.length ? `Det gäller bara ${active.map(a => `${a.gridCompany ?? 'okänt nätföretag'} (${place(a.environment).toLowerCase()})`).join(', ')}. För alla andra är den avstängd.` : 'Bolaget kan inte anmäla byten på det överenskomna sättet. Vanliga byten påverkas inte.'}</p>
      <p className="mt-2">Det här krävs för att slå på det, för ett nätföretag och en miljö i taget:</p>
      <ol className="ml-6 list-decimal"><li>Ni har ett avtal med nätföretaget om H.</li><li>Avtalet registreras här med första dag, eventuell sista dag och beteckning.</li><li>En superadmin läser avtalet och godkänner det.</li><li>H väljs på det enskilda bytet. Startdagen måste ligga inom avtalets dagar.</li></ol>
      <p className="mt-2">Alla andra kontroller gäller som vanligt: godkänd drift, roll, koppling och certifikat. När nätföretaget svarar ja startar leveransen som vid ett vanligt byte.</p>
      {agreements.length ? <table className="mt-4 w-full text-left"><caption className="sr-only">Bolagets avtal om överenskommen anmälan</caption><thead><tr><th scope="col">Nätföretag</th><th scope="col">Miljö</th><th scope="col">Avtal</th><th scope="col">Dagar</th><th scope="col">Läge</th></tr></thead>
        <tbody>{agreements.map(a => <tr key={a.id}><td>{a.gridCompany ?? 'Okänt'}</td><td>{place(a.environment)}</td><td>{a.sourceReference}</td><td>{a.firstDay} – {a.lastDay ?? 'tills vidare'}</td><td>{STATUS[a.status]}</td></tr>)}</tbody></table>
        : <p className="mt-2">Inget avtal är registrerat.</p>}</section>
    {canWrite ? <section aria-labelledby="register-title"><h2 id="register-title" className="text-xl font-semibold">Registrera avtal</h2>
      <p>Registreringen slår inte på något.</p>
      <form action={register} className="mt-3 space-y-4">
        <label className="block">Nätföretag<select name="grid_owner_id" required defaultValue="" className={control}><option value="">Välj nätföretag</option>{gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.label}</option>)}</select></label>
        <label className="block">Första dag<input type="date" name="first_day" required className={control} /></label>
        <label className="block">Sista dag, om avtalet har en<input type="date" name="last_day" className={control} /></label>
        <label className="block">Avtalets beteckning<input name="source_reference" required maxLength={200} autoComplete="off" className={control} /></label>
        <button className={button} disabled={registering}>Registrera avtalet</button></form></section> : null}
    <Result result={registered} />
    {canApprove && waiting.length ? <section aria-labelledby="approve-title"><h2 id="approve-title" className="text-xl font-semibold">Godkänn avtal (superadmin)</h2>
      <p>Läs själva avtalet först. Kontrollera parterna, miljön, dagarna och att det gäller anmälan av leverantörsbyte. Godkännandet slår på anmälan för just det nätföretaget.</p>
      <form action={approve} className="mt-3 space-y-4"><Choice agreements={waiting} />
        <label className="block">Vad har du kontrollerat?<input name="reason" required maxLength={500} autoComplete="off" className={control} /></label>
        <button className={button} disabled={approving}>Godkänn och slå på</button></form></section> : null}
    <Result result={approved} />
    {canWrite && open.length ? <section aria-labelledby="withdraw-title"><h2 id="withdraw-title" className="text-xl font-semibold">Återkalla avtal</h2>
      <p>Överenskommen anmälan stängs av direkt för nätföretaget. En anmälan som väntar i kö skickas inte. Svar på redan skickade anmälningar tas emot som vanligt.</p>
      <form action={withdraw} className="mt-3 space-y-4"><Choice agreements={open} />
        <label className="block">Varför återkallas det?<input name="reason" required maxLength={500} autoComplete="off" className={control} /></label>
        <button className={button} disabled={withdrawing}>Återkalla avtalet</button></form></section> : null}
    <Result result={withdrawn} />
  </div>
}
