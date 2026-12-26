// A-UNB-DUBBLETT på ombudsnivå (steg 8, del 1). Ett återanvänt UNB/0020 från
// samma avsändare i samma miljö är en dubblett på överföringsnivå och avvisas
// med negativ CONTRL (T 24.A r7 s. 13, 24), inte med APERAK 103 som gäller
// BGM/1004 (P 26.A r4 s. 95). Kontrollen görs innan bolaget är känt.
import { createHash } from 'node:crypto'
import type { InboundServiceFinding } from '@/lib/ediel/core/inboundServiceChecks'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'

// service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: UNB/0020 på ombudsnivå. Läs endast teknisk identitet och mottagningstid med tidskälla.
const receivedMail = <Columns extends string>(environment: 'test' | 'production', columns: Columns) => supabaseService.from('inbound_email_messages').select(columns)
  .eq('environment', environment)

/** Samma Message-ID och samma innehåll finns redan: brevlådan är läst igen, eller mejlet kom till två brevlådor. Är innehållet tömt (SV.11) jämförs dess hash. */
export async function isSameMailAgain(mail: { id: string; messageId: string | null; payload: string | null }, environment: 'test' | 'production'): Promise<boolean> {
  if (!mail.messageId || !mail.payload) return false
  const { data, error } = await receivedMail(environment, 'id,internet_message_id,raw_edifact_payload,match_status,match_payload')
    .eq('internet_message_id', mail.messageId).neq('id', mail.id).limit(10)
  if (error) throw error
  const hash = createHash('sha256').update(mail.payload, 'utf8').digest('hex')
  return (data ?? []).some(other => other.internet_message_id === mail.messageId && (other.raw_edifact_payload === mail.payload
    || (other.match_status === 'wrong_recipient_erased' && (other.match_payload as { payloadSha256?: unknown } | null)?.payloadSha256 === hash)))
}

export async function findInterchangeReferenceReuse(input: {
  requireOwnReception?: boolean
  requireSuccessfulRead?: boolean
  allowUnindexedSource?: boolean
  requireStoredMatch?: boolean
  inboundEmailMessageId: string
  environment: 'test' | 'production'
  senderEdielId: string | null
  interchangeReference: string | null
}): Promise<InboundServiceFinding[]> {
  const requireOwn = input.requireOwnReception || input.requireStoredMatch
  if (requireOwn && (!input.inboundEmailMessageId?.trim() || !input.senderEdielId?.trim() || !input.interchangeReference?.trim())) {
    throw new Error('interchange_reception_scope_required')
  }
  if (!input.senderEdielId || !input.interchangeReference) return []
  const sender = input.senderEdielId
  const reference = input.interchangeReference
  const mail = <Columns extends 'id,received_at,received_at_source' | 'id,imap_uid,split_parent_id'>(columns: Columns) => receivedMail(input.environment, columns)
  const receipts = () => mail('id,received_at,received_at_source')
    .eq('sender_ediel_id', sender)
    .eq('interchange_reference', reference)
  const { data, error } = await receipts().limit(3)
  const strict = input.requireSuccessfulRead || requireOwn
  if (error || !Array.isArray(data) || data.some(row => typeof row?.id !== 'string' || !row.id.trim())) {
    if (strict) throw new Error('interchange_reception_unproven')
    return []
  }
  if (!data.some(row => row.id === input.inboundEmailMessageId) && strict && !requireOwn && !input.allowUnindexedSource) {
    // A linked IMAP original must still exist in the same scope in S2.
    // Split and manual originals can lack physical cleartext UNB keys.
    const linked = await mail('id,imap_uid,split_parent_id').eq('id', input.inboundEmailMessageId).maybeSingle()
    const source = linked.data
    if (linked.error || !source || source.id !== input.inboundEmailMessageId) throw new Error('interchange_reception_unproven')
    // NY.54: en del är härledd ur sin fil och har ingen egen mottagning. Filen avgör om referensen är
    // återanvänd, så delen räknas aldrig som dubblett av den fil den själv kom med.
    if (source.split_parent_id) return findInterchangeReferenceReuse({ ...input, inboundEmailMessageId: source.split_parent_id })
    if (source.imap_uid != null && data.length < 3) throw new Error('interchange_reception_unproven')
  }
  let candidates = data
  if (data.length === 3) {
    // The sample may omit the first arrival or a receipt whose clock cannot
    // be compared. Check the complete scope before using a bounded pair.
    const uncertain = await receipts().or('received_at_source.is.null,received_at_source.neq.imap_internal_date').limit(1)
    if (uncertain.error || uncertain.data?.length !== 0) throw new Error('interchange_reception_unproven')
    const pair = await receipts().order('received_at', { ascending: true, nullsFirst: true }).limit(2)
    if (pair.error || pair.data?.length !== 2) throw new Error('interchange_reception_unproven')
    candidates = pair.data
  }
  let own = candidates.find(row => row.id === input.inboundEmailMessageId)
  if (!own && data.length === 3) {
    const match = await receipts().eq('id', input.inboundEmailMessageId).limit(1)
    if (match.error || match.data?.length !== 1 || match.data[0]?.id !== input.inboundEmailMessageId) {
      throw new Error('interchange_reception_unproven')
    }
    own = match.data[0]
  }
  if (!own && requireOwn) throw new Error('interchange_reception_unproven')
  const earlier = candidates.some(row => row.id !== input.inboundEmailMessageId)
  // Two workers can start after both mail rows have arrived. Neither query
  // order nor the first job to finish establishes the physical original.
  const requireClock = requireOwn || (strict && !input.allowUnindexedSource)
  if (earlier && own && (requireClock || candidates.some(row => row.received_at_source != null))) {
    const instant = (row: typeof data[number]) => {
      const at = parseSourceReceiptInstant(row.received_at)
      if (!row.id || at === null || row.received_at_source !== 'imap_internal_date') throw new Error('interchange_reception_unproven')
      return at
    }
    const [a, b] = candidates
    const t1 = instant(a), t2 = instant(b), at = instant(own)
    if (a.id === b.id || t1 === t2) throw new Error('interchange_reception_unproven')
    if ((t1 < t2 ? a : b).id === own.id) return []
    if (at <= (t1 < t2 ? t1 : t2)) throw new Error('interchange_reception_unproven')
  }
  return earlier ? [Object.freeze({ defectId: 'A-UNB-DUBBLETT', code: 'interchange_reference_reused',
    message: 'UNB/0020 har redan tagits emot från samma avsändare i samma miljö.', syntaxErrorCode: '26' })] : []
}
