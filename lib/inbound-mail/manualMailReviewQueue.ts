import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/supabase/database.types'

// Review queries need two generated tables, one view and the caller's RLS
// client. Comparing the complete generated RPC schema at every page boundary
// needlessly expands unrelated function types during the production build.
type ReviewDatabase = {
  public: {
    Tables: Pick<Database['public']['Tables'], 'companies' | 'customers'>
    Views: Pick<Database['public']['Views'], 'gridex_manual_mail_review_v1'>
    Functions: Record<never, never>
  }
}
type ReviewDb = Pick<SupabaseClient<ReviewDatabase>, 'from'>

type Params = Record<string, string | string[] | undefined>
export type ManualMailReviewFilters = { tenant?: string; customer?: string; from?: string; to?: string; page: number }
export const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined
const columns = 'id,company_id,customer_id,request_id,customer_site_id,resolution_status,processing_state,from_email,to_email,subject,received_at,extracted_payload'
export type ManualMailReviewRow = { id: string } & Pick<ReviewDatabase['public']['Views']['gridex_manual_mail_review_v1']['Row'], 'company_id' | 'customer_id' | 'request_id' | 'customer_site_id' | 'resolution_status' | 'processing_state' | 'from_email' | 'to_email' | 'subject' | 'received_at' | 'extracted_payload'>

export function normalizeManualMailReviewFilters(params: Params): ManualMailReviewFilters {
  const result: ManualMailReviewFilters = { page: 1 }
  for (const key of ['tenant', 'customer'] as const) {
    if (Array.isArray(params[key])) throw new Error('Ange ett sökvärde per fält.')
    const value = text(params[key])
    if (value && (value.length > 120 || /[\u0000-\u001f\u007f]/.test(value))) throw new Error('Ange ett giltigt tenantnamn, kundnamn eller kundnummer.')
    if (value) result[key] = value
  }
  for (const key of ['from', 'to'] as const) {
    const value = text(params[key])
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error('Ange ett giltigt datum.')
    if (value) result[key] = value
  }
  if (result.from && result.to && result.from > result.to) throw new Error('Fråndatum måste ligga före tilldatum.')
  const page = text(params.page)
  if (page && (!/^\d+$/.test(page) || Number(page) < 1 || Number(page) > 1000000)) throw new Error('Ogiltig sida.')
  if (page) result.page = Number(page)
  return result
}

// All filters use the same Swedish calendar day shown in the interface.
function stockholmMidnight(day: string, nextDay = false): string {
  const timestamp = Date.parse(`${day}T00:00:00Z`) + (nextDay ? 86400000 : 0)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }).format(new Date(timestamp)))
  return new Date(timestamp - hour * 3600000).toISOString()
}
export function formatManualMailTime(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return '—'
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

export function manualMailReviewReasons(row: { resolution_status?: string | null; processing_state?: string | null; extracted_payload?: unknown }): string[] {
  const payload = object(row.extracted_payload), automation = object(payload.manual_automation), multi = object(automation.multi_site)
  const reasons: string[] = []
  if (row.resolution_status !== 'matched') reasons.push(row.resolution_status === 'ambiguous' ? 'Kund eller tenant är tvetydig' : 'Kund eller tenant saknar säker matchning')
  if (Number.isInteger(multi.reviewCount) && Number(multi.reviewCount) > 0) reasons.push(`${multi.reviewCount} anläggningar behöver granskas`)
  if (object(automation.continuation).status === 'failed') reasons.push('Fortsatt handläggning kunde inte slutföras')
  if (object(automation.continuation).reviewRequired === true) reasons.push('Fortsatt handläggning kräver manuell granskning')
  const applications = [object(automation.application), ...Object.values(object(automation.site_applications)).map(member => object(object(member).application))]
  if (applications.some(application => application.applied === true && application.complete === false
    && application.responseStatus === 'termination_fee')) reasons.push('Brytavgift behöver granskas')
  if (object(automation.documentReading).status === 'failed') reasons.push('Bilagan kunde inte läsas säkert')
  if (object(payload.ai_read_only).status === 'failed') reasons.push('AI-läsningen kunde inte slutföras')
  if (!reasons.length) reasons.push('Uppgifter eller fortsatt handläggning behöver granskas')
  return reasons
}

/** Caller must pass the authenticated, platform-admin server client. No service-role bypass. */
export async function getManualMailReviewQueue(db: ReviewDb, params: Params, now = new Date()) {
  const filters = normalizeManualMailReviewFilters(params)
  const stale = new Date(now.getTime() - 15 * 60000).toISOString()
  let query = db.from('gridex_manual_mail_review_v1').select(columns, { count: 'exact' }).or([
    'resolution_status.in.(unmatched,ambiguous)',
    'processing_state.in.(needs_review,failed,error,extraction_failed,ai_failed)',
    'extracted_payload->manual_automation->>state.in.(needs_review,failed)',
    'extracted_payload->manual_automation->multi_site->>reviewCount.gt.0',
    'extracted_payload->manual_automation->continuation->>status.eq.failed',
    'extracted_payload->manual_automation->continuation->>reviewRequired.eq.true',
    'gridex_manual_mail_has_pending_partial_v1.eq.true',
    'extracted_payload->manual_automation->documentReading->>status.eq.failed',
    'extracted_payload->ai_read_only->>status.eq.failed',
    `and(extracted_payload->ai_read_only->>status.eq.processing,extracted_payload->ai_read_only->>started_at.lt.${stale})`,
    'and(extracted_payload->ai_read_only->>status.eq.processing,extracted_payload->ai_read_only->>started_at.is.null)',
    `and(extracted_payload->manual_automation->documentReading->>status.eq.processing,extracted_payload->manual_automation->documentReading->>started_at.lt.${stale})`,
    'and(extracted_payload->manual_automation->documentReading->>status.eq.processing,extracted_payload->manual_automation->documentReading->>started_at.is.null)',
    `and(processing_state.in.(received,normalized,matched,processing,ai_processing,document_processing),received_at.lt.${stale})`,
  ].join(','))
  const pattern = (value: string) => `%${value.replace(/[\\%_]/g, character => `\\${character}`)}%`
  let companyIds: string[] | undefined
  let customerIds: string[] | undefined
  if (filters.tenant) {
    if (uuid.test(filters.tenant)) query = query.eq('company_id', filters.tenant)
    else {
      const { data, error } = await db.from('companies').select('id').ilike('name', pattern(filters.tenant)).limit(51)
      if (error) throw new Error('Tenantnamnet kunde inte sökas.')
      if ((data?.length ?? 0) > 50) throw new Error('Flera tenants matchar. Ange ett mer precist namn.')
      companyIds = (data ?? []).map(row => row.id)
      if (companyIds.length) query = query.in('company_id', companyIds)
    }
  }
  if (filters.customer) {
    if (uuid.test(filters.customer)) query = query.eq('customer_id', filters.customer)
    else if (companyIds?.length !== 0) {
      const quoted = JSON.stringify(pattern(filters.customer))
      let lookup = db.from('customers').select('id').or(['full_name','company_name','customer_number'].map(field => `${field}.ilike.${quoted}`).join(',')).limit(51)
      if (companyIds) lookup = lookup.in('company_id', companyIds)
      else if (filters.tenant && uuid.test(filters.tenant)) lookup = lookup.eq('company_id', filters.tenant)
      const { data, error } = await lookup
      if (error) throw new Error('Kunden kunde inte sökas.')
      if ((data?.length ?? 0) > 50) throw new Error('Flera kunder matchar. Ange tenant eller ett mer precist kundnamn eller kundnummer.')
      customerIds = (data ?? []).map(row => row.id)
      if (customerIds.length) query = query.in('customer_id', customerIds)
    }
  }
  if (companyIds?.length === 0 || customerIds?.length === 0) return { rows: [] as ManualMailReviewRow[], filters, page: filters.page, total: 0, hasMore: false }
  if (filters.from) query = query.gte('received_at', stockholmMidnight(filters.from))
  if (filters.to) query = query.lt('received_at', stockholmMidnight(filters.to, true))
  const offset = (filters.page - 1) * 25
  const { data, error, count } = await query.order('received_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 24)
  if (error) throw new Error('Granskningskön kunde inte hämtas.')
  // A nullable view id cannot be used to construct the review link.
  const rows = (data ?? []).map((row): ManualMailReviewRow => {
    if (!row.id) throw new Error('Mejlet kunde inte verifieras.')
    return { ...row, id: row.id }
  })
  return { rows, filters, page: filters.page, total: count ?? 0, hasMore: offset + 25 < (count ?? 0) }
}

type ReadMail = Database['public']['Functions']['gridex_read_manual_mail_v1']
// SQL accepts explicit NULL for platform scope and for the whole letter.
// The generated RPC signature omits parameter nullability.
type ReadLetterArgs = Omit<ReadMail['Args'], 'p_company_id' | 'p_part'> & {
  p_company_id: ReadMail['Args']['p_company_id'] | null
  p_part: null
}
type DetailClient = {
  rpc(name: 'gridex_read_manual_mail_v1', args: ReadLetterArgs): PromiseLike<{ data: ReadMail['Returns'] | null; error: unknown }>
}

function mailField(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== 'string') throw new Error('Mejlet kunde inte verifieras.')
  return value
}

/** No service client or direct-table fallback. The database checks the session and records each opening. */
export async function getManualMailReviewDetail(db: DetailClient, id: string, companyId: string | null = null) {
  if (!uuid.test(id) || (companyId !== null && !uuid.test(companyId))) return null
  const { data, error } = await db.rpc('gridex_read_manual_mail_v1', {
    p_message_id: id, p_company_id: companyId, p_part: null,
  })
  if (error) throw new Error('Mejlet kunde inte hämtas.')
  if (data === null) return null
  if (typeof data !== 'object' || Array.isArray(data) || data.id !== id.toLowerCase()
    || (data.company_id !== null && typeof data.company_id !== 'string')
    || (companyId !== null && data.company_id !== companyId.toLowerCase())) throw new Error('Mejlet kunde inte verifieras.')
  const { attachments, correlation_evidence, extracted_payload } = data
  const attachmentDescriptors = (Array.isArray(attachments) ? attachments : []).map(value => {
    const a = object(value)
    return { mimePart: typeof a.mimePart === 'number' ? a.mimePart : null, filename: text(a.filename) ?? 'Bilaga', contentType: text(a.contentType) ?? 'application/octet-stream', sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : null, sha256: text(a.sha256) ?? null, capturedIssue: text(a.capturedIssue) ?? null, downloadable: a.downloadable === true && typeof a.mimePart === 'number' }
  })
  return {
    id: data.id, company_id: data.company_id, customer_id: mailField(data.customer_id),
    request_id: mailField(data.request_id), customer_site_id: mailField(data.customer_site_id),
    resolution_status: mailField(data.resolution_status), processing_state: mailField(data.processing_state),
    from_email: mailField(data.from_email), to_email: mailField(data.to_email), subject: mailField(data.subject),
    received_at: mailField(data.received_at), body_text: mailField(data.body_text),
    normalized_text: mailField(data.normalized_text), attachmentDescriptors,
    correlation_evidence: companyId === null ? correlation_evidence ?? {} : {},
    extracted_payload: companyId === null ? extracted_payload ?? {} : {},
  }
}


/** Display names come only from the already assigned canonical foreign keys. */
export async function getManualMailReviewNames(db: ReviewDb, rows: Array<{ company_id: string | null; customer_id: string | null }>) {
  const companyIds = [...new Set(rows.flatMap(row => row.company_id ? [row.company_id] : []))]
  const customerIds = [...new Set(rows.flatMap(row => row.customer_id ? [row.customer_id] : []))]
  const [companies, customers] = await Promise.all([
    companyIds.length ? db.from('companies').select('id,name,legal_name').in('id', companyIds) : Promise.resolve({ data: [], error: null }),
    customerIds.length ? db.from('customers').select('id,company_id,full_name,company_name,customer_number').in('id', customerIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (companies.error || customers.error) throw new Error('Tenant- och kundnamn kunde inte hämtas.')
  const companyNames = new Map((companies.data ?? []).map(row => [row.id, row.legal_name || row.name || row.id]))
  const customerNames = new Map((customers.data ?? []).filter(customer => rows.some(row => row.customer_id === customer.id && row.company_id === customer.company_id))
    .map(row => [row.id, [row.company_name || row.full_name, row.customer_number].filter(Boolean).join(' · ') || row.id]))
  return { companies: companyNames, customers: customerNames }
}
