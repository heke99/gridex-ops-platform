import { stockholmDateTimeInputValue } from '@/lib/time/stockholm'

export type Resolution = 'month' | 'day' | 'hour' | 'quarter_hour'
export type Span = readonly [string, string]
export const RESOLUTION_LABELS: Record<Resolution, string> = { month: 'ett värde per månad', day: 'ett värde per dygn', hour: 'ett värde per timme', quarter_hour: 'ett värde per kvart' }

const wall = (value: string) => stockholmDateTimeInputValue(new Date(value)).replace('T', ' ')
export const spanText = (span: Span) => `från ${wall(span[0])} till ${wall(span[1])}`

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Bara det nätägaren behöver för att hitta värdena. Kundens namn, nummer och adress skickas aldrig. */
export function renderMeteringValuesMail(input: {
  kind: 'request' | 'supplement' | 'reminder' | 'last_reminder'
  caseReference: string; companyName: string; organizationNumber: string | null; facilityId: string; gridArea: string | null
  period: Span; resolution: Resolution; missing: readonly Span[]; replyTo: string
}): { subject: string; bodyText: string; bodyHtml: string } {
  const whole = input.missing.length === 1 && Date.parse(input.missing[0][0]) === Date.parse(input.period[0]) && Date.parse(input.missing[0][1]) === Date.parse(input.period[1])
  const missing = whole || !input.missing.length ? ['Alla värden för perioden saknas.']
    : [...input.missing.slice(0, 20).map(span => `- ${spanText(span)}`), ...(input.missing.length > 20 ? [`- och ${input.missing.length - 20} kortare luckor till`] : [])]
  const opening = input.kind === 'request' ? 'Vi behöver mätvärden för en anläggning som vi levererar el till. Vår elektroniska begäran gav inga värden, därför mejlar vi.'
    : input.kind === 'supplement' ? 'Tack för ert svar. Vi kunde inte använda alla värden, så vi behöver det som står nedan.'
    : input.kind === 'reminder' ? 'Vi har ännu inte fått mätvärdena som vi bad om i vårt tidigare mejl.'
      : 'Det här är vår sista påminnelse om mätvärdena nedan. Svara gärna även om ni inte kan lämna dem, och skriv då varför.'
  const bodyText = ['Hej,', '', opening, '',
    `Ärende: ${input.caseReference}`, `Anläggnings-id: ${input.facilityId}`, ...(input.gridArea ? [`Nätområde: ${input.gridArea}`] : []),
    `Period: ${spanText(input.period)} (svensk tid)`, `Upplösning: ${RESOLUTION_LABELS[input.resolution]}`, '', 'Det här saknas:', ...missing, '',
    'Skicka gärna värdena som en Excel- eller CSV-fil med anläggnings-id, starttid, sluttid, värde och enhet.',
    `Svara på det här mejlet till ${input.replyTo} och behåll ärendenumret i ämnesraden.`, '',
    'Med vänlig hälsning', input.companyName, ...(input.organizationNumber ? [`Organisationsnummer: ${input.organizationNumber}`] : [])].join('\n')
  const prefix = input.kind === 'request' ? '' : input.kind === 'supplement' ? 'Komplettering: ' : 'Påminnelse: '
  return { subject: `[${input.caseReference}] ${prefix}Begäran om mätvärden – ${input.companyName}`, bodyText,
    bodyHtml: `<pre style="font-family: inherit; white-space: pre-wrap; margin: 0;">${escapeHtml(bodyText)}</pre>` }
}
