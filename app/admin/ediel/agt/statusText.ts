import type { EdielMessageStatus, EdielTestRunStatus } from '@/lib/ediel/types'

const statuses: Record<EdielMessageStatus | EdielTestRunStatus, string> = {
  draft: 'Utkast', running: 'Pågår', passed: 'Godkänd', failed: 'Misslyckades',
  cancelled: 'Avbruten', prepared: 'Förberett', queued: 'Väntar på att skickas',
  dispatching: 'Skickas', provider_accepted: 'Mottaget av utskickstjänsten',
  sent: 'Skickat', delivered: 'Levererat', received: 'Mottaget', parsed: 'Inläst',
  validated: 'Kontrollerat', acknowledged: 'Kvitterat', validation_failed: 'Underkänt vid kontroll',
}

export function statusText(value: EdielMessageStatus | EdielTestRunStatus) {
  return statuses[value] ?? 'Okänd status'
}
