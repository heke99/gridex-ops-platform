import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { operatorLabel } from '@/components/admin/ediel/OperatorFeedback'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { getTenantLiveAccessForAdmin } from '@/lib/tenant/liveAccess'
import { listBusinessAckStatusForSources } from '@/lib/ediel/db'
import { businessAckStatusPresentation } from '@/lib/ediel/inbound/businessAckReadModel'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { EdielMessageRow } from '@/lib/ediel/types'
import {
 deleteAllEdielMessagesAction,
 pollMailboxAction,
 processEdielOperationalMessageAction,
 sendEdielMessageAction,
} from '@/app/admin/ediel/actions'

export const dynamic = 'force-dynamic'

type SearchParams = Record<string, string | string[] | undefined>
type MessageFilters = { family?: string; direction?: 'inbound' | 'outbound'; status?: string }
type MessageCursor = { createdAt: string; id: string }

const messageListPath = '/admin/ediel/messages'
// Första sidan behöver två statusanrop. Vid bläddring läser vi fortfarande upp till hundra.
const firstPageSize = 25
const followingPageSize = 100

type RowWithAcks = {
 message: EdielMessageRow
 ackMessages: EdielMessageRow[]
 heldOriginalIds: string[]
 statusUnavailable: boolean
 displayStatus: string
}

function firstParam(value: string | string[] | undefined): string | null {
 if (Array.isArray(value)) return value[0] ?? null
 return value ?? null
}

function asObject(value: unknown): Record<string, unknown> {
 return value && typeof value === 'object' && !Array.isArray(value)
 ? (value as Record<string, unknown>)
 : {}
}

function asString(value: unknown): string | null {
 return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function formatDate(value: string | null | undefined): string {
 if (!value) return '—'
 const date = new Date(value)
 if (Number.isNaN(date.getTime())) return value
 return formatSwedishTime(date)
}

function statusTone(status: string | null | undefined): string {
 if (!status) return 'border-slate-200 bg-slate-50 text-slate-700'
 if (['sent', 'acknowledged', 'validated', 'received'].includes(status)) {
 return 'border-emerald-200 bg-emerald-50 text-emerald-700'
 }
 if (['draft', 'queued', 'prepared', 'parsed', 'awaiting_contrl', 'awaiting_aperak'].includes(status)) {
 return 'border-amber-200 bg-amber-50 text-amber-700'
 }
 if (['failed', 'cancelled'].includes(status)) {
 return 'border-red-200 bg-red-50 text-red-700'
 }
 return 'border-slate-200 bg-slate-50 text-slate-700'
}

function Pill({ text, translate = false }: { text: string | null | undefined; translate?: boolean }) {
 const label = text && text.length > 0 ? text : '—'
 return (
 <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${statusTone(label)}`}>
 {translate ? operatorLabel(label) : label}
 </span>
 )
}

function messageVersion(message: EdielMessageRow): string {
 if (message.message_version) return message.message_version
 const parsed = asObject(message.parsed_payload)
 const runtime = asObject(parsed.utiltsRuntimeFacts)
 return (
 asString(runtime.messageVersion) ??
 asString(asObject(parsed.normalizedMeteringPayload).messageVersion) ??
 'utan version'
 )
}

function transactionReference(message: EdielMessageRow): string {
 if (message.transaction_reference) return message.transaction_reference
 const parsed = asObject(message.parsed_payload)
 const runtime = asObject(parsed.utiltsRuntimeFacts)
 return (
 asString(runtime.transactionReference) ??
 asString(runtime.transactionId) ??
 asString(asObject(parsed.normalizedMeteringPayload).transactionReference) ??
 '—'
 )
}

function interchangeReference(message: EdielMessageRow): string {
 if (message.interchange_reference) return message.interchange_reference
 const parsed = asObject(message.parsed_payload)
 const runtime = asObject(parsed.utiltsRuntimeFacts)
 return (
 asString(runtime.interchangeReference) ??
 asString(asObject(parsed.normalizedMeteringPayload).interchangeReference) ??
 '—'
 )
}

function canSend(message: EdielMessageRow): boolean {
 return message.direction === 'outbound' && ['draft', 'queued', 'prepared'].includes(String(message.status))
}

function hasAckFamily(acks: EdielMessageRow[], family: string): boolean {
 return acks.some((ack) => ack.message_family === family)
}

function isUtiltsErrAck(ack: EdielMessageRow): boolean {
 return (
 String(ack.message_family) === 'UTILTS_ERR' ||
 (String(ack.message_family) === 'UTILTS' && String(ack.message_code).toUpperCase() === 'ERR')
 )
}

function readCursor({ before, beforeId }: SearchParams): MessageCursor | null {
 if (typeof before !== 'string' || typeof beforeId !== 'string') return null
 if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(beforeId)) return null
 const timestamp = /^((?!0000)\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/.exec(before)
 if (!timestamp) return null
 const date = new Date(timestamp[1])
 if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== timestamp[1]) return null
 // Preserve the stored timestamp precision for the tie-break comparison.
 return { createdAt: before, id: beforeId }
}

function messageListHref(filters: MessageFilters, cursor?: MessageCursor) {
 const params = new URLSearchParams()
 for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
 if (cursor) {
  params.set('before', cursor.createdAt)
  params.set('beforeId', cursor.id)
 }
 return params.size ? `${messageListPath}?${params}` : messageListPath
}

// 25.31: listan läser bara det den visar. Hela raden innehåller filens råtext och alla mätvärden, för upp till hundra meddelanden åt gången.
const messageListColumns = 'id,company_id,direction,status,message_family,message_code,message_version,application_reference,external_reference,transaction_reference,interchange_reference,created_at'
const factKeys = ['messageVersion', 'transactionReference', 'transactionId', 'interchangeReference'] as const
const factColumns = ['id',
 ...factKeys.map((key) => `runtime_${key.toLowerCase()}:parsed_payload->utiltsRuntimeFacts->>${key}`),
 ...factKeys.map((key) => `metering_${key.toLowerCase()}:parsed_payload->normalizedMeteringPayload->>${key}`),
].join(',')

/** Äldre meddelanden saknar version eller referens i egna kolumner. Bara för dem läses uppgiften ur det tolkade innehållet. */
async function withParsedReferences(companyId: string | null, messages: EdielMessageRow[]): Promise<EdielMessageRow[]> {
 const ids = messages.filter((message) => !message.message_version || !message.transaction_reference || !message.interchange_reference).map((message) => message.id)
 if (ids.length === 0) return messages
 const query = companyId ? tenantSelect(companyId, 'ediel_messages', factColumns) : supabaseService.from('ediel_messages').select(factColumns)
 const { data, error } = await query.in('id', ids)
 if (error) throw error
 const facts = new Map(((data ?? []) as unknown as Record<string, unknown>[]).map((row) => [row.id, row]))
 return messages.map((message) => {
  const row = facts.get(message.id)
  if (!row) return message
  const read = (prefix: string) => Object.fromEntries(factKeys.map((key) => [key, row[`${prefix}_${key.toLowerCase()}`]]))
  return { ...message, parsed_payload: { utiltsRuntimeFacts: read('runtime'), normalizedMeteringPayload: read('metering') } }
 })
}

async function readMessagePage(companyId: string | null, { family, direction, status }: MessageFilters, cursor: MessageCursor | null) {
 const pageSize = cursor ? followingPageSize : firstPageSize
 let query = supabaseService.from('ediel_messages').select(messageListColumns)
 if (companyId) query = query.eq('company_id', companyId)
 if (direction) query = query.eq('direction', direction)
 if (status) query = query.eq('status', status)
 if (family === 'UTILTS_ERR') {
  query = query.or('message_family.eq.UTILTS_ERR,and(message_family.eq.UTILTS,message_code.ilike.ERR)')
 } else if (family) {
  query = query.eq('message_family', family)
 } else {
  // Keep linked ACKs on their source card and retain standalone ACKs and linked business messages.
  query = query.or(
   'related_message_id.is.null,' +
   'and(message_family.not.in.(CONTRL,APERAK,UTILTS_ERR),' +
   'or(message_family.neq.UTILTS,message_code.is.null,message_code.not.ilike.ERR))',
  )
 }
 if (cursor) {
  query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`)
 }
 const { data, error } = await query.order('created_at', { ascending: false })
  .order('id', { ascending: false }).limit(pageSize + 1)
 if (error) throw error
 const rows = (data ?? []) as unknown as EdielMessageRow[]
 const topLevelMessages = await withParsedReferences(companyId, rows.slice(0, pageSize))
 return { topLevelMessages, lastMessage: rows.length > pageSize ? topLevelMessages.at(-1) : undefined }
}

export default async function AdminEdielMessagesPage({
 searchParams,
}: {
 searchParams?: Promise<SearchParams>
}) {
 const context = await requirePlatformAdminAccess()
 const isPlatformAdmin = isPlatformAdminContext(context)
 const companyScope = await getOperationalCompanyScope(context.userId)
 const liveAccess = await getTenantLiveAccessForAdmin(context)

 if (!isPlatformAdmin && !liveAccess.canUseLiveEdiel) {
 return (
 <div className="min-h-screen bg-slate-50">
 <AdminHeader
 title="Ediel-meddelanden"
 subtitle="Live-meddelanden visas när superadmin har aktiverat bolaget för produktion."
 userEmail={context.email}
 workspaceName={companyScope.companyName}
 workspaceMode="tenant"
 />
 <main className="p-8">
 <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
 <h1 className="text-xl font-bold text-slate-950">Live Ediel är inte aktiverat.</h1>
 <p className="mt-2 text-sm font-semibold leading-6">{liveAccess.message}</p>
<Link href="/admin" className="mt-5 inline-flex rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800">Öppna översikt</Link>
 </section>
 </main>
 </div>
 )
 }

 const companyId = companyScope.companyId
 const resolvedSearchParams = searchParams ? await searchParams : {}
 const family = firstParam(resolvedSearchParams.family) ?? undefined
 const directionParam = firstParam(resolvedSearchParams.direction)
 const direction = directionParam === 'inbound' || directionParam === 'outbound' ? directionParam : undefined
 const status = firstParam(resolvedSearchParams.status) ?? undefined
 const filters: MessageFilters = { family, direction, status }
 const cursor = readCursor(resolvedSearchParams)

 const { topLevelMessages, lastMessage } = await readMessagePage(companyId, filters, cursor)
 const ackMessagesBySource = await listBusinessAckStatusForSources({
 actorUserId: context.userId,
 sourceMessageIds: topLevelMessages
 .map((message) => message.id),
 companyId,
 })

 const rows: RowWithAcks[] = topLevelMessages.map((message) => ({
 message,
 ackMessages: message.direction === 'inbound' ? ackMessagesBySource.get(message.id)?.messages ?? [] : [],
 heldOriginalIds: ackMessagesBySource.get(message.id)?.heldOriginalIds ?? [],
 statusUnavailable: Boolean(ackMessagesBySource.get(message.id) && 'holdReason' in ackMessagesBySource.get(message.id)!),
 displayStatus: message.status === 'acknowledged'
 ? businessAckStatusPresentation(ackMessagesBySource.get(message.id) ?? { messages: [], heldOriginalIds: [], holdReason: 'unavailable' }).state
 : message.status,
 }))

 return (
 <div className="min-h-screen bg-slate-50">
 <AdminHeader
 title="Ediel-meddelanden"
 subtitle="Följ inkommande och utgående meddelanden och deras kvittenser."
 userEmail={context.email}
 workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
 workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
 />

 <main className="space-y-6 p-8">
 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <h1 className="text-xl font-semibold text-slate-900">Meddelandevy</h1>
 <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-700">
 Hämta mejl och öppna det inkommande PRODAT- eller UTILTS-meddelandet. Kontrollera befintliga svar innan du skapar ett nytt.
 </p>
 </div>

 <div className="flex flex-wrap gap-2">
 <form action={pollMailboxAction}>
 <button
 type="submit"
 className="rounded-2xl bg-white border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50"
 >
 Hämta mejl via IMAP
 </button>
 </form>
 </div>
 </div>

 <div className="mt-5 flex flex-wrap gap-2 text-sm">
 <Link href="/admin/ediel/messages" className="rounded-full border border-slate-200 px-3 py-1 text-slate-700 hover:bg-slate-50">Alla</Link>
 <Link href="/admin/ediel/messages?family=PRODAT&direction=inbound" className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-700">Inkommande avtalsärenden</Link>
 <Link href="/admin/ediel/messages?family=UTILTS&direction=inbound" className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-700">Inkommande mätvärden</Link>
 <Link href="/admin/ediel/messages?direction=outbound&status=draft" className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-700">Utgående utkast</Link>
 <Link href="/admin/ediel/messages?status=failed" className="rounded-full border border-red-200 bg-red-50 px-3 py-1 text-red-700">Misslyckade</Link>
 <Link href="/admin/ediel/messages?family=CONTRL" className="rounded-full border border-slate-200 px-3 py-1 text-slate-700 hover:bg-slate-50">Mottagningskvitto</Link>
 <Link href="/admin/ediel/messages?family=APERAK" className="rounded-full border border-slate-200 px-3 py-1 text-slate-700 hover:bg-slate-50">Svar på meddelandet</Link>
 <Link href="/admin/ediel/messages?family=UTILTS_ERR" className="rounded-full border border-slate-200 px-3 py-1 text-slate-700 hover:bg-slate-50">Felbesked för mätvärden</Link>
 </div>
 </section>


 {isPlatformAdmin && companyId ? (
 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-950">Testmeddelanden för valt bolag</h2>
 <p className="mt-2 text-sm text-slate-700">Förhandsgranskningen registrerar antalet testmeddelanden i granskningsloggen. Alla meddelanden och kvittenser sparas.</p>
 <form action={deleteAllEdielMessagesAction} className="mt-4 flex flex-wrap items-center gap-3">
 <input type="hidden" name="cleanupScope" value="test_only" />
 <input type="hidden" name="dryRun" value="on" />
 <button type="submit" className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800">
 Registrera antal testmeddelanden
 </button>
 <Link href="/admin/ediel/message-content-retention" className="text-sm font-semibold underline">Gallring av meddelandeinnehåll</Link>
 </form>
 </section>
 ) : null}

 <section className="space-y-3">
 {rows.length === 0 ? (
 <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
 Inga Ediel-meddelanden hittades för filtret.
 </div>
 ) : (
 rows.map(({ message, ackMessages, heldOriginalIds, statusUnavailable, displayStatus }) => {
 const isInboundUtilts = message.direction === 'inbound' && message.message_family === 'UTILTS'
 const hasContrl = hasAckFamily(ackMessages, 'CONTRL')
 const hasAperak = hasAckFamily(ackMessages, 'APERAK')
 const hasUtiltsErr = ackMessages.some(isUtiltsErrAck)
 const hasTgtResponse = hasContrl || hasAperak || hasUtiltsErr

 return (
 <article key={message.id} className="rounded-3xl border border-slate-200 bg-white p-5">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div className="min-w-0 flex-1">
 <div className="text-xs text-slate-700">{formatDate(message.created_at)}</div>
 <div className="mt-2 flex flex-wrap items-center gap-2">
 <span className="text-lg font-semibold text-slate-900">
 {edielMessageTypeLabel(message.message_family, message.message_code)}
 </span>
 <Pill text={messageVersion(message)} />
 <Pill text={message.application_reference} />
 <Pill translate text={message.direction} />
 <Pill translate text={displayStatus} />
 </div>

 {isInboundUtilts ? (
 <div className="mt-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
 Inkommande mätvärden: {statusUnavailable || heldOriginalIds.length > 0 ? 'Kvittensstatus hålls för granskning.' : hasTgtResponse ? 'Svar finns redan. Skicka befintlig CONTRL/APERAK/UTILTS_ERR nedan.' : 'Öppna meddelandet eller välj Skapa svar.'}
 </div>
 ) : null}

 <div className="mt-3 grid gap-2 text-sm text-slate-700 md:grid-cols-3">
 <div>Extern referens: <span className="break-all font-medium text-slate-800">{message.external_reference ?? '—'}</span></div>
 <div>Transaktion: <span className="break-all font-medium text-slate-800">{transactionReference(message)}</span></div>
 <div>Överföring: <span className="break-all font-medium text-slate-800">{interchangeReference(message)}</span></div>
 </div>

 {statusUnavailable ? <p className="mt-3 text-sm text-amber-800">Kvittensstatus behöver granskas. Kontrollera valt bolag och din läsbehörighet.</p> : heldOriginalIds.length > 0 ? <p className="mt-3 text-sm text-amber-800">{heldOriginalIds.length} kvittensoriginal saknar kvalificerat källstöd. Affärsstatus hålls för granskning.</p> : null}
 {ackMessages.length > 0 ? (
 <div className="mt-4 flex flex-wrap gap-3">
 {ackMessages.map((ack) => (
 <div key={ack.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
 <div className="flex flex-wrap gap-2">
 <Pill text={edielMessageTypeLabel(ack.message_family, ack.message_code)} />
 <Pill translate text={ack.status} />
 </div>
 <div className="mt-2 flex flex-wrap gap-2">
 <Link href={`/admin/ediel/messages/${ack.id}`} className="text-xs font-semibold text-slate-700 underline-offset-2 hover:underline">
 Öppna
 </Link>
 {canSend(ack) ? (
 <form action={sendEdielMessageAction}>
 <input type="hidden" name="edielMessageId" value={ack.id} />
 <button type="submit" className="text-xs font-semibold text-emerald-700 hover:underline">
 Skicka
 </button>
 </form>
 ) : null}
 </div>
 </div>
 ))}
 </div>
 ) : (
 <div className="mt-3 text-sm text-slate-700">Inga relaterade svar ännu.</div>
 )}
 </div>

 <div className="flex flex-wrap gap-2">
 <Link href={`/admin/ediel/messages/${message.id}`} className="rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
 Öppna
 </Link>

 {isInboundUtilts && !hasTgtResponse ? (
 <form action={processEdielOperationalMessageAction}>
 <input type="hidden" name="edielMessageId" value={message.id} />
 <button type="submit" className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
 Skapa svar
 </button>
 </form>
 ) : null}

 {canSend(message) ? (
 <form action={sendEdielMessageAction}>
 <input type="hidden" name="edielMessageId" value={message.id} />
 <button type="submit" className="rounded-2xl bg-white border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">
 Skicka
 </button>
 </form>
 ) : null}


 </div>
 </div>
 </article>
 )
 })
 )}
 </section>
 {cursor || lastMessage ? (
 <nav aria-label="Meddelandesidor" className="flex gap-4 text-sm text-slate-700">
 {cursor ? <Link href={messageListHref(filters)} prefetch={false} className="underline">Första sidan</Link> : null}
 {lastMessage ? <Link href={messageListHref(filters, { createdAt: lastMessage.created_at, id: lastMessage.id })} prefetch={false} className="underline">Nästa sida</Link> : null}
 </nav>
 ) : null}
 </main>
 </div>
 )
}
