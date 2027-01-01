// A-UNB-DUBBLETT på ombudsnivå (steg 8, del 1). Ett återanvänt UNB/0020 från
// samma avsändare i samma miljö är en dubblett på överföringsnivå och avvisas
// med negativ CONTRL (T 24.A r7 s. 13, 24), inte med APERAK 103 som gäller
// BGM/1004 (P 26.A r4 s. 95). Kontrollen görs innan bolaget är känt.
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { createHash } from 'node:crypto'
import type { InboundServiceFinding } from '@/lib/ediel/core/inboundServiceChecks'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb, unattributedDb } from '@/lib/supabase/tenantDb'

// service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: UNB/0020 på ombudsnivå. Läs endast teknisk identitet och mottagningstid med tidskälla.
const receivedMail = <Columns extends string>(environment: 'test' | 'production', columns: Columns) => supabaseService.from('inbound_email_messages').select(columns)
  .eq('environment', environment)

type SameMail = { id: string; company_id: string | null; ediel_mailboxes: { email_address: string | null } | null; internet_message_id: string | null; raw_edifact_payload: string | null; raw_email?: string | null; raw_mailbox_bytes_sha256: string | null; match_status: string | null; match_payload: unknown }
const SAME_MAIL = 'id,company_id,ediel_mailboxes(email_address),internet_message_id,raw_edifact_payload,raw_mailbox_bytes_sha256,match_status,match_payload'
/** Utfall där mejlets innehåll är prövat, även när inget original kunde sparas. */
const TREATED = new Set(['unassigned', 'ambiguous', 'utilts_packaging_review', 'interchange_file_rejected', 'interchange_split_per_unh', 'technical_only_unattributed', 'wrong_recipient_erased'])
/** Mottagande servrar stämplar varje leverans med en egen tid. Bara då visar lika bytes att det är samma leverans. */
const stamped = (rawEmail?: string | null) => /^Received:/im.test((rawEmail ?? '').split(/\r?\n\r?\n/, 1)[0])

/**
 * Samma mejl som har sparats flera gånger: brevlådan är läst igen, eller mejlet kom till två brevlådor.
 * Mejlet känns igen på Message-ID och innehåll. Är innehållet tömt (SV.11) jämförs dess hash. Saknas Message-ID krävs att varje byte är lika och att
 * mejlet har en mottagningsstämpel. Raden som bär originalet står först: den som redan är behandlad, annars den i
 * brevlådan som svaren sänds från, annars den som sparades först. Innehållet behandlas aldrig en gång till.
 */
async function copiesOfMail(id: string, environment: 'test' | 'production', checkTime?: () => void): Promise<string[]> {
  return (await readCopies(id, environment, checkTime)).map(copy => copy.id)
}

// Sidstorleken begränsar bara mängden data i ett anrop. Varje fråga sorterar på id som sista nyckel.
async function* pages<T>(size: number, read: (first: number, last: number) => PromiseLike<{ data: T[] | null; error: unknown }>, checkTime?: () => void) {
  for (let first = 0; ; first += size) {
    checkTime?.()
    const { data, error } = await read(first, first + size - 1)
    if (error) throw error
    if (!data) throw new Error('interchange_reception_unproven')
    checkTime?.()
    yield data
    if (data.length < size) return
  }
}

type Copy = { id: string; matchStatus: string | null; inSendingMailbox: boolean; originals: { id: string }[] }
async function readCopies(id: string, environment: 'test' | 'production', checkTime?: () => void): Promise<Copy[]> {
  const alone = [{ id, matchStatus: null, inSendingMailbox: false, originals: [] }]
  checkTime?.()
  const read = await receivedMail(environment, `${SAME_MAIL},raw_email`).eq('id', id).maybeSingle()
  if (read.error) throw read.error
  checkTime?.()
  const own = read.data as unknown as SameMail | null
  if (!own) return alone
  const byId = own.internet_message_id && own.raw_edifact_payload
  if (!byId && (own.internet_message_id || !own.raw_mailbox_bytes_sha256 || !stamped(own.raw_email))) return alone
  const hash = own.raw_edifact_payload && createHash('sha256').update(own.raw_edifact_payload, 'utf8').digest('hex')
  const copies: Pick<SameMail, 'id' | 'company_id' | 'ediel_mailboxes' | 'match_status'>[] = []
  const candidates = () => (byId
    ? receivedMail(environment, SAME_MAIL).eq('internet_message_id', own.internet_message_id!)
    : receivedMail(environment, SAME_MAIL).eq('raw_mailbox_bytes_sha256', own.raw_mailbox_bytes_sha256!))
    .order('created_at').order('imap_uid', { nullsFirst: true }).order('id')
  // Släpp de stora filerna efter varje sida. Samma Message-ID räcker inte utan samma innehåll.
  for await (const page of pages(10, (start, end) => candidates().range(start, end), checkTime)) {
    for (const row of page as unknown as SameMail[]) {
      const matches = byId
        ? row.internet_message_id === own.internet_message_id && (row.raw_edifact_payload === own.raw_edifact_payload
          || (row.match_status === 'wrong_recipient_erased' && (row.match_payload as { payloadSha256?: unknown } | null)?.payloadSha256 === hash))
        : !row.internet_message_id && row.raw_mailbox_bytes_sha256 === own.raw_mailbox_bytes_sha256
      if (matches) copies.push({ id: row.id, company_id: row.company_id, ediel_mailboxes: row.ediel_mailboxes, match_status: row.match_status })
    }
  }
  if (copies.length < 2 || !copies.some(row => row.id === id)) return alone
  // Ett original visar att mejlet är behandlat också när körningen avbröts innan mejlets utfall sparades.
  const companies = [...new Set(copies.flatMap(row => row.company_id ?? []))]
  const originals = new Map<string, { id: string }[]>()
  await mapWithConcurrency([unattributedDb(), ...companies.map(company => tenantDb(company))], 6, async scoped => {
    const db = scoped as unknown as Pick<typeof supabaseService, 'from'>
    // Även listan i frågans URL ska rymmas när många UID hör till samma mejl.
    for (let i = 0; i < copies.length; i += 100) {
      const ids = copies.slice(i, i + 100).map(row => row.id)
      for await (const page of pages(100, (start, end) => db.from('ediel_messages').select('id,inbound_email_message_id')
        .eq('direction', 'inbound').in('inbound_email_message_id', ids).order('id').range(start, end), checkTime)) {
        for (const row of page) {
          const key = row.inbound_email_message_id
          if (!key) continue
          if (!originals.has(key)) originals.set(key, [])
          originals.get(key)!.push({ id: row.id })
        }
      }
    }
  })
  const from = process.env.EDIEL_SMTP_FROM?.trim().toLowerCase()
  const rank = (copy: Copy) => copy.originals.length ? 2 : Number(TREATED.has(copy.matchStatus ?? ''))
  return copies.map(row => ({ id: row.id, matchStatus: row.match_status,
    inSendingMailbox: Boolean(from) && row.ediel_mailboxes?.email_address?.trim().toLowerCase() === from,
    originals: originals.get(row.id) ?? [] }))
    .sort((a, b) => rank(b) - rank(a) || Number(b.inSendingMailbox) - Number(a.inSendingMailbox))
}

/**
 * Raden som bär originalet när samma mejl är sparat flera gånger, annars null. Den har mejlets enda svar.
 * `answersFor` är sant när bara den här radens brevlåda kan sända svaret.
 * Om svarstiden är slut avbryter `checkTime` hela läsningen. Ett ofullständigt urval får aldrig avgöra vilket mejl som är originalet.
 */
export async function originalOfSameMail(id: string, environment: 'test' | 'production', checkTime?: () => void): Promise<(Copy & { answersFor: boolean }) | null> {
  const copies = await readCopies(id, environment, checkTime), [first] = copies
  if (first.id === id) return null
  return { ...first, answersFor: !first.inSendingMailbox && copies.some(copy => copy.id === id && copy.inSendingMailbox) }
}

// Bara detta avbrott får lämna kopian väntande utan att rapportera ett läsfel.
export const SAME_MAIL_DEADLINE = Symbol('same_mail_deadline')
export type SameMailScope = { mailboxId: string; companyId: string | null; environment: 'test' | 'production' }

/** Schemakörningen hämtar väntande svar i sin svarsbrevlåda. Vid en manuell omkörning prövas bara valda mejl. */
export async function listSameMail(ids: string[], scope?: SameMailScope) {
  const pending = (environment: SameMailScope['environment']) => receivedMail(environment, 'id,company_id,mailbox_id,updated_at,match_payload')
    .eq('processing_status', 'processed').eq('match_status', 'same_mail_again').eq('match_payload->>sameMailAnswerPending', 'true')
  const environments = scope ? [scope.environment] : ['test', 'production'] as const
  const read = await mapWithConcurrency(environments, 6, async environment => {
    let query = pending(environment)
    if (scope) {
      query = query.eq('mailbox_id', scope.mailboxId)
      query = scope.companyId ? query.eq('company_id', scope.companyId) : query.is('company_id', null)
      query = query.order('updated_at').order('id').limit(400)
    } else query = query.in('id', ids)
    const { data, error } = await query
    if (error) throw error
    return data.map(row => ({ ...row, environment }))
  })
  return read.flat()
}

const reusedReference = (): InboundServiceFinding[] => [Object.freeze({ defectId: 'A-UNB-DUBBLETT', code: 'interchange_reference_reused',
  message: 'UNB/0020 har redan tagits emot från samma avsändare i samma miljö.', syntaxErrorCode: '26' })]

/** Filerna kom samma sekund och det går inte att styrka vilken som var först. En person måste avgöra. */
export class InterchangeOrderUnprovenError extends Error {
  constructor(cause?: unknown) { super('interchange_reception_unproven', { cause }) }
}

type SavedFile = { id: string; raw_edifact_payload: string | null }
/**
 * Brevlådans tid har hela sekunder. Är alla filer från samma sekund lika byte för byte är de samma fil sänd flera
 * gånger, och den först sparade är originalet. Skiljer innehållet, eller går det inte att läsa, avgörs inget här.
 */
async function firstSavedAtSameInstant(read: (first: number, last: number) => PromiseLike<{ data: SavedFile[] | null; error: unknown }>,
  ownId: string, checkTime?: () => void): Promise<string> {
  let first: SavedFile | undefined, sawOwn = false
  for await (const page of pages(10, read, checkTime)) {
    for (const row of page) {
      first ??= row
      if (!row.raw_edifact_payload || row.raw_edifact_payload !== first.raw_edifact_payload) throw new InterchangeOrderUnprovenError()
      sawOwn ||= row.id === ownId
    }
  }
  if (!first || !sawOwn) throw new InterchangeOrderUnprovenError()
  return first.id
}

export async function findInterchangeReferenceReuse(input: {
  checkTime?: () => void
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
  const mail = <Columns extends 'id,received_at,received_at_source' | 'id,imap_uid,split_parent_id'>(columns: Columns) => {
    input.checkTime?.()
    return receivedMail(input.environment, columns)
  }
  const receipts = () => mail('id,received_at,received_at_source')
    .eq('sender_ediel_id', sender).eq('interchange_reference', reference)
  const { data: sample, error } = await receipts().limit(3)
  let data = sample, readAll = false
  // Samma mejl sparat flera gånger räknas som en fil.
  const ownRows = new Set([input.inboundEmailMessageId])
  const strict = input.requireSuccessfulRead || requireOwn
  if (error || !Array.isArray(data) || data.some(row => typeof row?.id !== 'string' || !row.id.trim())) {
    if (strict) throw new Error('interchange_reception_unproven')
    return []
  }
  if (data.some(row => row.id !== input.inboundEmailMessageId)) {
    // Samma mejl i två brevlådor är en överföring. Bara den först sparade raden prövas mot andra filer.
    const [first, ...others] = await copiesOfMail(input.inboundEmailMessageId, input.environment, input.checkTime)
    if (first !== input.inboundEmailMessageId) return reusedReference()
    if (others.length) {
      // Jämför övriga överföringar i mottagningsordning utan en obegränsad id-lista i frågans URL.
      const ignored = new Set(others)
      others.forEach(id => ownRows.add(id))
      data = []
      for await (const page of pages(100, (start, end) => receipts()
        .order('received_at', { nullsFirst: true }).order('id').range(start, end), input.checkTime)) {
        data.push(...page.filter(row => !ignored.has(row.id)))
      }
      readAll = true
    }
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
  if (readAll && data.length >= 3) {
    if (data.some(row => row.received_at_source !== 'imap_internal_date')) throw new Error('interchange_reception_unproven')
    candidates = data.slice(0, 2)
  } else if (data.length === 3) {
    // The sample may omit the first arrival or a receipt whose clock cannot
    // be compared. Check the complete scope before using a bounded pair.
    const uncertain = await receipts().or('received_at_source.is.null,received_at_source.neq.imap_internal_date').limit(1)
    if (uncertain.error || uncertain.data?.length !== 0) throw new Error('interchange_reception_unproven')
    const pair = await receipts().order('received_at', { ascending: true, nullsFirst: true }).limit(2)
    if (pair.error || pair.data?.length !== 2) throw new Error('interchange_reception_unproven')
    candidates = pair.data
  }
  let own = candidates.find(row => row.id === input.inboundEmailMessageId)
  if (!own && data.length >= 3) {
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
    if (a.id === b.id) throw new Error('interchange_reception_unproven')
    const first = t1 < t2 ? t1 : t2
    if (t1 !== t2 && (t1 < t2 ? a : b).id === own.id) return []
    if (at < first) throw new Error('interchange_reception_unproven')
    // Two earlier files at the same instant hide which of them was first, but not that this one is later than both.
    if (at === first) {
      const firstSaved = await firstSavedAtSameInstant((start, end) => receivedMail(input.environment, 'id,raw_edifact_payload')
        .eq('sender_ediel_id', sender).eq('interchange_reference', reference).eq('received_at', String(own.received_at))
        .order('created_at').order('id').range(start, end), own.id, input.checkTime)
        .catch((cause: unknown) => {
          if (cause === SAME_MAIL_DEADLINE || cause instanceof InterchangeOrderUnprovenError) throw cause
          throw new InterchangeOrderUnprovenError(cause)
        })
      if (ownRows.has(firstSaved)) return []
    }
  }
  return earlier ? reusedReference() : []
}
