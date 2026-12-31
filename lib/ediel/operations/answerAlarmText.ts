// Ägarbeslut 2026-12-31: mejlet när ett mottaget meddelande måste besvaras av en person. Enkel svenska.
// Inga kunduppgifter, anläggningar, referenser eller koder: e-post är oskyddad.
import { getBaseAppUrl } from '@/lib/auth/urls'
import { formatAdminDateTime } from '@/lib/ui/format'

export type AnswerAlarm = { kind: string; company_name: string | null; due_at: string | null; link_path: string }
export const isAnswerAlarm = (alarm: { kind: string }): boolean => alarm.kind.startsWith('answer_')
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)

export function renderAnswerAlarm(alarm: AnswerAlarm, now = new Date()): { subject: string; html: string; text: string } {
  const reminder = alarm.kind.endsWith('_reminder'), confirmation = alarm.kind.startsWith('answer_switch_')
  const passed = alarm.due_at !== null && new Date(alarm.due_at) <= now
  const at = alarm.due_at ? `${formatAdminDateTime(alarm.due_at)} svensk tid` : null
  const paragraphs = [
    confirmation
      ? 'Nätföretaget har skickat en bekräftelse på ett byte eller en inflyttning, men vi hittar inget byte hos oss som den hör till.'
      : 'Nätföretaget eller en annan motpart har skickat ett meddelande som systemet inte kan besvara själv.',
    ...(alarm.company_name ? [`Bolag: ${alarm.company_name}.`] : []),
    at === null ? 'Inget svar väntar just nu, men en person behöver kontrollera bekräftelsen.'
      : passed ? `En person måste svara. Svaret skulle ha skickats senast ${at}. Svara så snart det går.`
        : `En person måste svara senast ${at}.`,
    ...(reminder ? ['Det här är en påminnelse. Uppgiften är fortfarande öppen och högst 10 minuter återstår.'] : []),
  ]
  const url = `${getBaseAppUrl()}${alarm.link_path}`
  const footer = 'Logga in för att se uppgiften och vem som får svara. Mejlet innehåller inga kunduppgifter.'
  const subject = at === null ? 'En bekräftelse behöver kontrolleras' : `${reminder ? 'Påminnelse: ett' : 'Ett'} meddelande måste besvaras`
  return {
    subject, text: [...paragraphs, `Öppna uppgiften: ${url}`, footer].join('\n\n'),
    html: `${paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('')}<p><a href="${escapeHtml(url)}">Öppna uppgiften</a></p><p>${footer}</p>`,
  }
}
