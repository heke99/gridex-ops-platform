import type { AnswerAlarmTaskStatus } from '@/lib/ediel/operations/answerAlarm'

const MAIL = {
  sent: 'Mejl om uppgiften är skickat.',
  waiting: 'Mejl om uppgiften är på väg.',
  failed: 'Mejlet om uppgiften gick inte iväg som det ska.',
  not_sent: 'Inget mejl om uppgiften har gått iväg.',
} as const

/** Visar om larmet gick iväg och vem som får svara. Själva svaret ges i en egen del. */
export default function AnswerAlarmNote({ status }: { status: AnswerAlarmTaskStatus | undefined }) {
  if (!status) return null
  const warning = status.ownerMissing || status.mail === 'failed' || status.mail === 'not_sent'
  return <div role={warning ? 'alert' : undefined} className={`mt-3 space-y-1 rounded-xl border p-3 text-sm ${warning ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
    <p>{MAIL[status.mail]}{status.mayAnswer.length > 0 && (status.mail === 'failed' || status.mail === 'not_sent') ? ' Ring den som får svara.' : ''}</p>
    {status.ownerMissing ? <p>Bolaget har ingen aktiv ägare med inloggning. Be Gridex kontrollera vem som ska vara registrerad som ägare.</p> : null}
    <p>{status.mayAnswer.length ? `Får svara: ${status.mayAnswer.join(', ')}.` : 'Ingen i bolaget har rätt att svara. Kontakta Gridex för hjälp med behörigheten.'}</p>
  </div>
}
