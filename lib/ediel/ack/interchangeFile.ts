// NY.54, R5.20: en mottagen fil med flera meddelanden kvitteras med en enda CONTRL. Filen har ett eget tekniskt
// original utan bolag. Varje meddelande ligger på en egen del hos sitt bolag, och delen får ingen egen CONTRL.
import { parseInterchange } from '@/lib/ediel/core/parsedInterchange'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export function isInterchangeFile(rawPayload: string | null): boolean {
  if (!rawPayload) return false
  try { return parseInterchange(rawPayload).messages.length > 1 } catch { return false }
}

type PartQuery = { eq: (column: string, value: string) => { maybeSingle: () => PromiseLike<{ data: { split_parent_id: string | null } | null; error: unknown }> } }
/** Är originalet en del av en delad fil? Mejlraden pekar då på filen. */
export async function isInterchangeFilePart(message: Pick<EdielMessageRow, 'company_id' | 'inbound_email_message_id'>): Promise<boolean> {
  if (!message.company_id || !message.inbound_email_message_id) return false
  const { data, error } = await (tenantDb(message.company_id).from('inbound_email_messages').select('split_parent_id') as PartQuery)
    .eq('id', message.inbound_email_message_id).maybeSingle()
  if (error) throw error
  return Boolean(data?.split_parent_id)
}

type Rpc = (name: 'ediel_read_file_acknowledgement_v1', args: { p_company_id: string; p_message_id: string }) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
export type FileAcknowledgement = { status: 'sent' | 'prepared' | 'missing'; outcome: string | null; reference: string | null; sentAt: string | null }

/** Kvittensen på filen som bolagets meddelande kom i. Null när meddelandet inte är en del av en fil. Inget om filens andra meddelanden lämnas ut. */
export async function readFileAcknowledgement(input: { companyId: string; messageId: string }): Promise<FileAcknowledgement | null> {
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'ediel_read_file_acknowledgement_v1', { p_company_id: input.companyId, p_message_id: input.messageId })
  if (error) throw error
  return data as FileAcknowledgement | null
}

export function fileAcknowledgementText(ack: FileAcknowledgement): string {
  if (ack.status === 'missing') return 'Filen är inte kvitterad.'
  const outcome = ack.outcome === 'negative' ? 'Negativ CONTRL' : 'CONTRL'
  return ack.status === 'sent' ? `${outcome} ${ack.reference ?? ''} är skickad för hela filen.` : `${outcome} ${ack.reference ?? ''} är skapad för hela filen men inte skickad.`
}
