import 'server-only'
import { formatCustomerName } from '@/components/admin/CustomerName'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import type { MailRefusal } from '@/lib/email/providers/refusal'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

export const FIRST_MAIL_HOLD = 'first_mail_owner_consent_required'
/** Kontrollen före utskicket kunde inte slutföras. Har leverantören säkert inte fått mejlet kan ägaren släppa det. */
/** Leverantören sa nej. Mejlet är säkert inte skickat och kan skickas igen när felet är rättat. */
const REFUSED: Record<MailRefusal, string> = {
  mail_sender_not_approved: 'Mejlet kunde inte skickas: avsändaren är inte godkänd. Kontrollera bolagets avsändaradress innan du skickar det igen.',
  mail_provider_key_rejected: 'Mejlet kunde inte skickas: mejltjänsten svarade nej till plattformen. Kontakta support innan du skickar det igen.',
  mail_content_rejected: 'Mejlet kunde inte skickas: mejltjänsten godtog det inte. Kontrollera mottagarens adress och bilagorna innan du skickar det igen.',
}
const HELD = [FIRST_MAIL_HOLD, 'mail_delivery_unverified', ...Object.keys(REFUSED)]
export type FirstMailChannel = 'customer_email' | 'manual_email'
/** Hur det gick för ett godkänt mejl. `unclear` betyder att det kan ha skickats. */
export type FirstMailState = 'queued' | 'sent' | 'unclear' | 'stopped' | 'cancelled' | 'failed'
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null; status?: number }>
type Decision = { channel: FirstMailChannel; purpose: string; outboxId: string; actorUserId: string; approvedAt: string; acceptedAt: string | null; first: boolean; state: FirstMailState }
type Overview = { globallyFrozen?: boolean; ownerUserId: string | null; decisions: Decision[] }
type Row = Record<string, unknown> & { id: string }

export type FirstMailItem = {
  id: string; channel: FirstMailChannel; kind: string; recipientName: string; recipientAddress: string; sender: string; subject: string
  content: string; attachments: string[]; stoppedAt: string | null
  /** Finns bara när ägaren kan godkänna just det här mejlet nu. */
  approval: { binding: string; basis: string } | null
  /** Varför mejltjänsten sa nej förra gången. */
  refused?: string | null
  /** Varför mejlet inte kan godkännas. */
  obstacle: string | null
}
export type FirstMailDecision = { id: string; kind: string; actorName: string; approvedAt: string; state: FirstMailState }
export type FirstMailView = { globallyFrozen: boolean | null; ownerName: string | null; isOwner: boolean; waiting: number; items: FirstMailItem[]; decisions: FirstMailDecision[] }

const kinds: Record<string, string> = {
  'contract.signature_requested': 'Avtal att signera',
  'contract.confirmation_sent': 'Bekräftelse på kundens avtal',
  'contract.cooling_off_sent': 'Information om ångerrätt',
  facility_lookup: 'Fråga om anläggning', metering_point_lookup: 'Fråga om mätpunkt', facility_identifier_lookup: 'Fråga om anläggnings-id',
  grid_area_confirmation: 'Fråga om nätområde', metering_values_request: 'Begäran om mätvärden',
  switch_prerequisite_check: 'Kontroll inför leverantörsbyte', supplier_switch_manual: 'Anmälan om leverantörsbyte',
  grid_contract_information: 'Fråga om nätavtal', ai_list_request: 'Begäran om anläggningslista',
}
export const firstMailKind = (purpose: unknown, channel: FirstMailChannel) =>
  typeof purpose === 'string' && Object.hasOwn(kinds, purpose) ? kinds[purpose] : channel === 'manual_email' ? 'Mejl till nätägaren' : 'Mejl till kund'

/** Mejlets text utan länkar. Kundens signeringslänk är personlig och får inte kunna öppnas härifrån. */
export function mailPreview(html: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', ndash: '–', mdash: '–' }
  return html.replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr|table|section)\s*>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(#?\w+);/g, (whole, name: string) => entities[name] ?? whole)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi, '[personlig länk]')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function overview(companyId: string): Promise<Overview> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)('gridex_first_mail_overview_v1', { p_company: companyId })
  const value = data as Partial<Overview> | null
  if (error || !value || !Array.isArray(value.decisions) || (value.ownerUserId !== null && !isUuid(value.ownerUserId ?? ''))) throw new Error('first_mail_overview_unavailable')
  return value as Overview
}

async function names(companyId: string, userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)]
  if (!ids.length) return new Map()
  // Personer och nätägare hör inte till ett enskilt bolag. Bara id:n ur bolagets egna rader slås upp.
  const { data, error } = await tenantDb(companyId).unscoped().from('user_profiles').select('id,full_name,email').in('id', ids)
  if (error) throw error
  return new Map((data ?? []).map(row => [row.id, row.full_name?.trim() || row.email?.trim() || 'Namn saknas']))
}

async function heldRows(companyId: string, channel: FirstMailChannel) {
  const manual = channel === 'manual_email'
  const { data, error, count } = await tenantSelect(companyId, manual ? 'manual_email_outbox' : 'tenant_email_outbox', 'id,blocked_at', { count: 'exact' })
    .eq('status', 'blocked_tenant_state').in('blocked_reason', HELD).order('created_at', { ascending: true }).limit(20)
  if (error || typeof count !== 'number') throw error ?? new Error('first_mail_queue_unavailable')
  return { rows: (data ?? []) as unknown as Row[], count }
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

/** Vem mejlet gäller. Kundens skydd prövas innan något ur mejlet visas. */
async function recipient(companyId: string, userId: string, channel: FirstMailChannel, row: Row) {
  let customerId = text(row.customer_id), gridOwnerId = '', purpose: unknown = row.email_type
  if (channel === 'manual_email') {
    const request = await tenantSelect(companyId, 'grid_owner_information_requests', 'customer_id,grid_owner_id,request_type').eq('id', text(row.request_id)).maybeSingle()
    if (request.error) throw request.error
    const found = request.data as unknown as Record<string, unknown> | null
    customerId = text(found?.customer_id); gridOwnerId = text(found?.grid_owner_id); purpose = found?.request_type
  }
  if (!customerId) return { purpose, name: null, hidden: false }
  if (await protectedCustomerAccess({ companyId, actorUserId: userId, customerId, subject: 'document' }) === 'denied') return { purpose, name: null, hidden: true }
  if (channel === 'manual_email') {
    const owner = gridOwnerId ? await tenantDb(companyId).unscoped().from('grid_owners').select('name').eq('id', gridOwnerId).maybeSingle() : null
    if (owner?.error) throw owner.error
    return { purpose, name: owner?.data?.name ?? null, hidden: false }
  }
  const customer = await tenantSelect(companyId, 'customers', 'full_name,first_name,last_name,company_name,customer_number').eq('id', customerId).maybeSingle()
  if (customer.error) throw customer.error
  return { purpose, name: customer.data ? formatCustomerName(customer.data as unknown as Parameters<typeof formatCustomerName>[0]) : null, hidden: false }
}

async function sessionRpc(): Promise<Rpc> {
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  const session = await createSupabaseServerClient()
  return session.rpc.bind(session) as unknown as Rpc
}

/** Raden kan vara låst en kort stund av kön eller av ett annat klick. Då är inget beslutat, och frågan ställs igen. */
async function patient(call: () => ReturnType<Rpc>) {
  let answer = await call()
  for (let wait = 0; wait < 4 && answer.error?.code === '55P03'; wait += 1) {
    await new Promise(resolve => setTimeout(resolve, 250))
    answer = await call()
  }
  return answer
}

const OBSTACLES: Record<string, string> = {
  first_mail_delivery_unverified: 'Leveransen är oklar. Mejlet kan ha skickats. Fråga mottagaren om det har kommit fram, och kontakta support om det inte har det.',
  first_mail_recipient_changed: 'Mottagarens adress stämmer inte längre med den som är registrerad. Kontrollera adressen och skapa mejlet på nytt.',
}

async function item(companyId: string, userId: string, channel: FirstMailChannel, id: string, decisions: Decision[]): Promise<FirstMailItem | null> {
  // Granskningens kontrollsumma tas före texten. Ändras mejlet däremellan gäller inte ägarens ja.
  const session = await sessionRpc()
  const review = await patient(() => session('gridex_review_first_mail_v1', { p_company: companyId, p_channel: channel, p_id: id }))
  const answer = review.error ? null : review.data as { binding?: unknown; basis?: unknown } | null
  const read = await tenantSelect(companyId, channel === 'manual_email' ? 'manual_email_outbox' : 'tenant_email_outbox', '*')
    .eq('id', id).eq('status', 'blocked_tenant_state').in('blocked_reason', HELD).maybeSingle()
  if (read.error) throw read.error
  const row = read.data as unknown as Row | null
  if (!row) return null
  const who = await recipient(companyId, userId, channel, row)
  const base = { id, channel, kind: firstMailKind(who.purpose, channel), stoppedAt: text(row.blocked_at) || null }
  if (who.hidden) return { ...base, recipientName: 'Skyddade uppgifter', recipientAddress: '', sender: '', subject: '', content: '', attachments: [], approval: null,
    obstacle: 'Kunden hanteras av behörig handläggare.' }
  const current = decisions.find(d => d.first && d.channel === channel && d.purpose === who.purpose)
  const approval = isUuid(text(answer?.binding)) && /^[0-9a-f]{64}$/.test(text(answer?.basis)) ? { binding: text(answer?.binding), basis: text(answer?.basis) } : null
  // Ett godkänt mejl av samma slag som är på väg eller oklart får inte ersättas av misstag.
  const other = current && current.outboxId !== id ? current.state : null
  const obstacle = other === 'queued' ? 'Ett annat mejl av samma slag är redan godkänt och på väg. När det har skickats kan du godkänna det här.'
    : other === 'unclear' ? 'Leveransen av ett annat mejl av samma slag är oklar. Den måste redas ut först. Fråga mottagaren om mejlet har kommit fram.'
    : approval ? null
    : !who.name ? 'Mejlet saknar koppling till en mottagare. Kontrollera ärendet och skapa mejlet på nytt.'
    : OBSTACLES[review.error?.message ?? ''] ?? 'Mejlet behandlas just nu. Läs in sidan igen om en stund.'
  return { ...base, recipientName: who.name ?? 'Mottagare saknas', recipientAddress: text(row.to_email), sender: text(row.from_email), subject: text(row.subject),
    content: mailPreview(String(row.html_body ?? row.body_html ?? '') || text(row.text_body ?? row.body_text)),
    attachments: Array.isArray(row.attachments) ? row.attachments.flatMap(a => text((a as Row)?.filename) || []) : [],
    refused: approval && !obstacle ? REFUSED[text(row.blocked_reason) as MailRefusal] ?? null : null,
    approval: obstacle ? null : approval, obstacle }
}

/** Det som väntar på ägarens ja. Mejlens innehåll läses bara för bolagets utsedda ägare. */
export async function readFirstMailView(companyId: string, userId: string): Promise<FirstMailView> {
  if (!isUuid(companyId) || !isUuid(userId)) throw new Error('first_mail_company_required')
  const [state, customer, manual] = await Promise.all([overview(companyId), heldRows(companyId, 'customer_email'), heldRows(companyId, 'manual_email')])
  const known = await names(companyId, [...(state.ownerUserId ? [state.ownerUserId] : []), ...state.decisions.map(d => d.actorUserId)])
  const isOwner = state.ownerUserId === userId
  const items: FirstMailItem[] = []
  if (isOwner) for (const [channel, held] of [['customer_email', customer], ['manual_email', manual]] as const) {
    for (const row of held.rows) {
      const next = await item(companyId, userId, channel, row.id, state.decisions)
      if (next) items.push(next)
    }
  }
  return { globallyFrozen: typeof state.globallyFrozen === 'boolean' ? state.globallyFrozen : null,
    ownerName: state.ownerUserId ? known.get(state.ownerUserId) ?? 'Namn saknas' : null, isOwner, waiting: customer.count + manual.count, items,
    decisions: state.decisions.filter(d => d.first || d.state !== 'sent').map(d => ({ id: d.outboxId, kind: firstMailKind(d.purpose, d.channel), actorName: known.get(d.actorUserId) ?? 'Namn saknas', approvedAt: d.approvedAt, state: d.state })) }
}

/** Vem som kan godkänna, för den som väntar på mejlet. */
export async function firstMailApproverText(companyId: string): Promise<string> {
  const { ownerUserId } = await overview(companyId)
  if (!ownerUserId) return 'Bolaget har ingen utsedd ägare som kan godkänna. Kontakta support.'
  return `${(await names(companyId, [ownerUserId])).get(ownerUserId) ?? 'Bolagets utsedda ägare'} kan godkänna mejlet under Byten och flyttar.`
}

/** `saved`: svaret försvann eller någon hann före, men databasen har personens ja till just det här mejlet. */
export async function approveFirstMail(companyId: string, userId: string, channel: FirstMailChannel, id: string, binding: string, basis: string, confirmed: boolean): Promise<'queued' | 'held' | 'saved'> {
  if (!isUuid(companyId) || !isUuid(id) || !isUuid(binding) || !/^[0-9a-f]{64}$/.test(basis) || !['customer_email', 'manual_email'].includes(channel) || confirmed !== true)
    throw new Error('first_mail_confirmation_required')
  const session = await sessionRpc()
  let answer: Awaited<ReturnType<Rpc>> | null = null
  try {
    answer = await patient(() => session('gridex_approve_first_mail_v1', { p_company: companyId, p_channel: channel, p_id: id, p_binding: binding, p_basis: basis, p_confirm: confirmed }))
  } catch {
    // Beslutet kan vara sparat ändå. Läs om i stället för att gissa.
  }
  if (answer && !answer.error && (answer.data === 'queued' || answer.data === 'held')) return answer.data
  const { decisions } = await overview(companyId)
  if (decisions.some(d => d.channel === channel && d.outboxId === id && d.actorUserId === userId && d.state !== 'stopped')) return 'saved'
  throw new Error('first_mail_confirmation_unverified')
}

/** Startsidan behöver bara antalet stoppade mejl, aldrig mottagare eller innehåll. */
export async function ownerMailCount(companyId: string, userId: string) {
  if (!isUuid(companyId) || !isUuid(userId)) throw new Error('first_mail_company_required')
  const state = await overview(companyId)
  if (state.ownerUserId !== userId) return { assigned: false, waiting: null }
  const [customers, manual] = await Promise.all([heldRows(companyId, 'customer_email'), heldRows(companyId, 'manual_email')])
  return { assigned: true, waiting: customers.count + manual.count }
}
