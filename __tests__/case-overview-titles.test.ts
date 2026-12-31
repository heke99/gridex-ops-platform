// Rubrikerna som koden och databasen verkligen skriver får inte visa tekniska ord för bolagets personal.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { caseTitle, plainText } from '@/lib/cases/casePresentation'

const TABLES = /customer_operation_tasks|customer_cases|customer_blockers|customer_operation_events/
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : [])
function realTitles(): string[] {
  const found = new Set<string>()
  for (const file of [...files('lib'), ...files('app')]) {
    const text = readFileSync(file, 'utf8')
    if (!TABLES.test(text)) continue
    // Det som sätts in i en mall blir här ett meddelandenamn, som är det vanliga.
    for (const [, , title] of text.matchAll(/\b(?:title|description):\s*(['"`])([^\n]{4,200}?)\1/g)) found.add(title.replace(/\$\{[^}]*\}/g, 'APERAK'))
  }
  const sql = readFileSync('supabase/schema.sql', 'utf8')
  for (const [body] of sql.matchAll(/insert into public\.(?:customer_operation_tasks|customer_cases|customer_blockers|customer_operation_events)\b[^;]*/gi)) {
    for (const [, title] of body.matchAll(/'([A-ZÅÄÖ][^'\n]{6,200})'/g)) if (!title.startsWith('YYYY')) found.add(title)
  }
  return [...found]
}
// Egen kontroll, oberoende av filtret: koder, meddelandenamn, engelska systemord och id.
const CODES = /\b[A-Z]{1,2}\d{2,}[A-Z]*\b|\b(?:PRODAT|UTILTS|MSCONS|APERAK|CONTRL|EDIFACT|NAD|ACK|API|SMTP|RPC|JSON|UUID)\b|\w_\w|in-?bound|outbound|webhook|tenant|payload|readiness|mailbox|route|korrelation|masterdata|supplier-switch|domänprocess|Ediel-(?:mail|meddelande)|[0-9a-f]{8}-[0-9a-f]{4}/i
const show = (title: string) => caseTitle({ source: 'customer_operation_tasks', type: 'ovrigt', tab: 'atgard', kind: 'okand_typ', party: null, title, status: 'open' })

describe('verkliga rubriker', () => {
  const titles = realTitles()
  it('inga tekniska ord når personalen', () => {
    expect(titles.length).toBeGreaterThan(120)
    expect(titles.filter(title => CODES.test(title)).length).toBeGreaterThan(20)
    expect(titles.map(title => [title, show(title)]).filter(([, shown]) => CODES.test(shown))).toEqual([])
  })
  it('vanliga rubriker behålls som de är', () => {
    const plain = titles.filter(title => !CODES.test(title) && !/[%\\]|^\w+:? ?$/.test(title))
    const lost = plain.filter(title => show(title) === 'Uppgift att följa upp')
    expect(lost.length / plain.length, lost.join('\n')).toBeLessThan(0.1)
  })
  it.each(['Inbound ACK saknar källkoppling', 'API-anrop misslyckades', 'Webhook svarar inte', 'MSCONS saknas', 'NAD-parter stämmer inte',
    'Uppgift 3f2a91bc-1d2e-4f3a-8b4c-000000000001', 'Inkommande Ediel-mail kräver manuell matchning', 'ERC-fel i svaret', 'XYZQ saknas i filen'])('"%s" visas inte', title => {
    expect(show(title)).toBe('Uppgift att följa upp')
  })
  it('böjer kvittens rätt', () => {
    for (const name of ['APERAK', 'CONTRL']) expect(plainText(`Motstridigt ${name} kräver manuell granskning`)).toBe('Motstridig kvittens kräver manuell granskning')
  })
  it('behåller nätägarens egna ord och vanliga förkortningar', () => {
    for (const text of ['KUNDEN HAR REDAN ETT BYTE', 'Ompröva begränsning av behandling (GDPR art. 18)', 'Kontrollera Ediel-id i Edielportalen', 'Provnät AB har svarat']) expect(plainText(text)).toBe(text)
  })
})
