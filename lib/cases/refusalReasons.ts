import 'server-only'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { readByIds } from '@/lib/db/completeRead'
import type { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { plainText } from './casePresentation'

// Bara betydelser som regelregistret anger för en anmälan (lib/ediel/rules, process.prodat.04).
const PROCESSING: Record<string, string> = { '105': 'Nätägaren känner inte igen anläggningen.' }
const FIELDS: Record<string, string> = { '209': 'Anläggnings-id godtogs inte.' }
const part = (value: string | undefined) => (value ?? '').split(':')

/** Skälet i nätägarens svar på en anmälan. Går det inte att avgöra säkert ges inget skäl. */
export function switchRefusalReason(raw: string | null): string | null {
  let segments: ReturnType<typeof tokenizeEdifact>['segments']
  try { segments = tokenizeEdifact(raw ?? '').segments } catch { return null }
  const errors = segments.flatMap((segment, index) => segment.tag === 'ERC' && part(segment.elements[1])[0] !== '100' ? [index] : [])
  // Flera fel kan gälla olika kunder i samma sändning. Då gissar vi inte vilket som är den här kundens.
  if (errors.length !== 1) return null
  const [index] = errors
  const error = part(segments[index].elements[1])[0], text = segments[index + 1]?.tag === 'FTX' ? segments[index + 1] : null
  const code = part(text?.elements[3])[0]
  const known = error === '40' ? PROCESSING[code] : error === '41' || error === '42' ? FIELDS[code] : undefined
  if (known) return known
  const written = plainText(text?.elements[4]?.replace(/:+/g, ' '))
  return written ? `Nätägaren skriver: ${written}` : null
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>
type Message = { id: string; company_id: string; related_message_id: string | null; ack_outcome: string | null; message_family: string; direction: string }

/**
 * Skälen för de nekade bytena på sidan, lästa samlat. Läsarens egna rättigheter avgör vilka svar som får läsas.
 * Själva meddelandet är stängt för inloggade. Servern läser det bara för de svaren, inom ärendets bolag.
 */
export async function readSwitchRefusals(client: Client, rows: ReadonlyArray<{ id: string; company_id: string }>): Promise<Map<string, string>> {
  if (rows.length === 0) return new Map()
  const company = new Map(rows.map(row => [row.id, row.company_id]))
  const switches = await readByIds<{ id: string; company_id: string; outbound_z03_message_id: string | null }>([...company.keys()], (ids, from, to) =>
    client.from('supplier_switch_requests').select('id,company_id,outbound_z03_message_id').in('id', ids).order('id').range(from, to))
  const messages = async (ids: Array<string | null>) => new Map((await readByIds<Message>([...new Set(ids.filter((id): id is string => Boolean(id)))], (chunk, from, to) =>
    client.from('ediel_messages').select('id,company_id,related_message_id,ack_outcome,message_family,direction').in('id', chunk).order('id').range(from, to)))
    .map(message => [message.id, message]))
  const sent = await messages(switches.map(row => row.outbound_z03_message_id))
  const answers = await messages([...sent.values()].filter(message => message.ack_outcome === 'negative').map(message => message.related_message_id))
  const refusals = switches.flatMap(row => {
    const answer = answers.get(sent.get(row.outbound_z03_message_id ?? '')?.related_message_id ?? '')
    if (!answer || answer.company_id !== company.get(row.id) || answer.direction !== 'inbound' || answer.message_family !== 'APERAK') return []
    return [{ switchId: row.id, companyId: answer.company_id, answerId: answer.id }]
  })
  const originals = new Map<string, string | null>()
  for (const companyId of new Set(refusals.map(row => row.companyId))) {
    const ids = [...new Set(refusals.flatMap(row => row.companyId === companyId ? [row.answerId] : []))]
    const own = await readByIds<{ id: string; raw_payload: string | null }>(ids, (chunk, from, to) =>
      tenantSelect(companyId, 'ediel_messages', 'id,raw_payload').in('id', chunk).order('id').range(from, to))
    for (const row of own) originals.set(row.id, row.raw_payload)
  }
  return new Map(refusals.flatMap(row => {
    const reason = switchRefusalReason(originals.get(row.answerId) ?? null)
    return reason ? [[row.switchId, reason] as const] : []
  }))
}
