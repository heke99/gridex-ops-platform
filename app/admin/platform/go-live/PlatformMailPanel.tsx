import MailFreezeForm from './MailFreezeForm'
import { inCompanyView, platformMailState } from './mail-freeze'

export async function platformMailPanel() {
  if (await inCompanyView().catch(() => true)) return null
  const state = await platformMailState().catch(() => null)
  if (!state) return <p role="alert">Det gick inte att läsa plattformens mejlspärr. Ladda om sidan innan du går vidare.</p>
  const { globallyFrozen, frozenChannels, updatedAt } = state
  const blocked = [
    ...(frozenChannels.includes('*') || frozenChannels.includes('customer_email') ? ['kundmejl'] : []),
    ...(frozenChannels.includes('*') || frozenChannels.includes('manual_email') ? ['manuella mejl och nätägarmejl'] : []),
  ]
  return (
    <section id="mejlstopp" className="rounded-xl border bg-white p-5 text-slate-900">
      <h2 className="text-lg font-semibold" role="status">{globallyFrozen
        ? 'Utskick av mejl är stoppade för hela plattformen'
        : 'Det gemensamma mejlstoppet är avstängt'}</h2>
      <p className="mt-2 text-sm">Spärren gäller alla bolag och alla kanaler som använder plattformens utskicksstopp. När den öppnas kan köade meddelanden gå iväg. Varje bolag behöver fortfarande godkännande för sitt första mejl.</p>
      {globallyFrozen && state.reason && <p className="mt-2 text-sm">Orsak till stoppet är {state.reason}</p>}
      {blocked.length > 0 && <p className="mt-2 font-medium">Separata spärrar gäller för {blocked.join(' samt ')}.</p>}
      <MailFreezeForm key={updatedAt} frozen={globallyFrozen} updatedAt={updatedAt} />
    </section>
  )
}
