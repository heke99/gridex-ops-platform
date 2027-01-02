import { inCompanyView } from './mail-freeze'
import { readPause } from './shared-pause'
import SharedPauseForm from './SharedPauseForm'

export async function sharedPausePanel() {
  if (await inCompanyView().catch(() => true)) return null
  const pause = await readPause().catch(() => null)
  if (!pause) return <p role="alert">Det gick inte att läsa det gemensamma stoppet. Ladda om sidan.</p>
  return <section className="rounded-xl border bg-white p-5 text-slate-900">
    <h2 className="text-lg font-semibold" role="status">{pause.stopped
      ? 'Det gemensamma stoppet för alla bolag är på'
      : 'Det gemensamma stoppet för alla bolag är av'}</h2>
    <p className="mt-2 text-sm">Gäller nya försök att skicka marknadsmeddelanden, mejl, fakturor och automatiska besked till anslutna tjänster. Det som redan har lämnats vidare kan inte återkallas.</p>
    <p className="mt-2 text-sm">När stoppet hävs kan köade utskick gå iväg. Mejlspärren och varje bolags egna spärrar gäller fortfarande.</p>
    <SharedPauseForm key={pause.revision} stopped={pause.stopped} revision={pause.revision} />
    <details className="mt-4">
      <summary>Senaste 20 ändringar</summary>
      {!pause.history.length && <p>Ingen ändring har gjorts.</p>}
      <ol>{pause.history.map(entry => <li key={entry.revision} className="mt-2 break-words">
        {new Date(entry.changed_at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' })} · {entry.stopped ? 'Stoppat' : 'Stopp hävt'} · {entry.reason}
        <details><summary>Vem ändrade?</summary>{entry.actor}</details>
      </li>)}</ol>
    </details>
  </section>
}
