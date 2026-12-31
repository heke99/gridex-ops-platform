import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { spanText, type Span } from './mailText'
import { meteringMailRpc, meteringMailSendingEnabled, type CaseRow, type CaseStatus, type CaseStep, type ProposalRecord } from './store'

/** Gemensam form för ärenden. Samlingssidan Ärenden, kundkortet och historiken läser samma sak. */
export type SharedCase = {
  id: string
  typ: 'matvarden'
  typText: string
  kund: { id: string; namn: string }
  bolag: { id: string; namn: string }
  natagare: { id: string; namn: string } | null
  status: 'pågår' | 'behöver åtgärd' | 'väntar på svar' | 'löst'
  steg: string
  orsak: string | null
  atgard: string | null
  skapad: string
  senastAndrad: string
  lostTid: string | null
  lank: string
}

export const STATUS_TEXT: Record<CaseStatus, SharedCase['status']> = { pagar: 'pågår', behover_atgard: 'behöver åtgärd', vantar_pa_svar: 'väntar på svar', lost: 'löst' }
export const STEPS: ReadonlyArray<readonly [CaseStep, string]> = [['begart', 'Begärt'], ['nekat', 'Nekat'], ['mejlat', 'Mejlat'], ['svar', 'Svar'], ['granska', 'Granska värden'], ['klart', 'Klart']]
const stepText = (step: CaseStep) => STEPS.find(([key]) => key === step)?.[1] ?? 'Begärt'

export type CaseFilter = { kundId?: string; status?: SharedCase['status']; arkiv?: boolean; antal?: number; hoppaOver?: number }
const missingTable = (error: { code?: string } | null) => ['42P01', 'PGRST205', 'PGRST202'].includes(error?.code ?? '')
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

async function namesOf(table: string, columns: string, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const found = new Map<string, Record<string, unknown>>()
  for (let from = 0; from < ids.length; from += 100) {
    const { data, error } = await supabaseService.from(table as never).select(columns).in('id' as never, ids.slice(from, from + 100) as never)
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) found.set(String(row.id), row)
  }
  return found
}

async function share(rows: CaseRow[]): Promise<SharedCase[]> {
  if (!rows.length) return []
  const unique = (values: Array<string | null>) => [...new Set(values.filter((value): value is string => Boolean(value)))]
  const companyIds = unique(rows.map(row => row.company_id))
  const [customers, sites, companies, owners, ...hidden] = await Promise.all([
    namesOf('customers', 'id,company_id,first_name,last_name,full_name,company_name', unique(rows.map(row => row.customer_id))),
    namesOf('customer_sites', 'id,company_id,protected_identity', unique(rows.map(row => row.customer_site_id))),
    namesOf('companies', 'id,name', companyIds),
    namesOf('grid_owners', 'id,name', unique(rows.map(row => row.grid_owner_id))),
    ...companyIds.map(id => protectedCustomerIds(id)),
  ])
  const shielded = new Set(hidden.flatMap(set => [...set]))
  return rows.map(row => {
    const customer = customers.get(row.customer_id)
    const secret = shielded.has(row.customer_id) || sites.get(row.customer_site_id ?? '')?.protected_identity === true
    const name = customer?.company_id === row.company_id
      ? text(customer.company_name) ?? text(customer.full_name) ?? [text(customer.first_name), text(customer.last_name)].filter(Boolean).join(' ') : ''
    return {
      id: row.id, typ: 'matvarden', typText: 'Begäran av mätvärden', kund: { id: row.customer_id, namn: secret ? 'Skyddad kund' : name || 'Namn saknas' },
      bolag: { id: row.company_id, namn: text(companies.get(row.company_id)?.name) ?? 'Namn saknas' },
      natagare: row.grid_owner_id ? { id: row.grid_owner_id, namn: text(owners.get(row.grid_owner_id)?.name) ?? 'Namn saknas' } : null,
      status: STATUS_TEXT[row.status], steg: stepText(row.step), orsak: row.reason_text, atgard: row.action_text,
      skapad: row.created_at, senastAndrad: row.updated_at, lostTid: row.resolved_at, lank: `/admin/customers/${row.customer_id}?tab=billing-metering#arende-${row.id}`,
    }
  })
}

/**
 * Ärenden om mätvärden i gemensam form, senast ändrade först. companyId null betyder alla bolag och får bara
 * användas efter att anroparen har prövat att personen är superadmin. arkiv: true ger lösta, false ger öppna.
 */
export async function listMeteringCases(scope: { companyId: string | null }, filter: CaseFilter = {}): Promise<SharedCase[]> {
  const from = Math.max(0, filter.hoppaOver ?? 0), size = Math.min(Math.max(filter.antal ?? 100, 1), 500)
  let query = scope.companyId ? tenantSelect(scope.companyId, 'metering_request_cases', '*') : supabaseService.from('metering_request_cases' as never).select('*') as unknown as ReturnType<typeof tenantSelect>
  if (filter.kundId) query = query.eq('customer_id', filter.kundId)
  const status = (Object.keys(STATUS_TEXT) as CaseStatus[]).find(key => STATUS_TEXT[key] === filter.status)
  if (status) query = query.eq('status', status)
  if (filter.arkiv === true) query = query.eq('status', 'lost')
  if (filter.arkiv === false) query = query.neq('status', 'lost')
  const { data, error } = await query.order('updated_at', { ascending: false }).order('id', { ascending: true }).range(from, from + size - 1)
  if (missingTable(error)) return []
  if (error) throw error
  return share((data ?? []) as unknown as CaseRow[])
}

export type CaseView = SharedCase & {
  stegNyckel: CaseStep; atgardKod: string | null; anlaggning: string | null; period: string; begaranId: string; mejlArendeId: string | null; losning: string | null; kanMejla: boolean
  svar: Array<{ id: string; tid: string; text: string }>
  historik: Array<{ id: string; steg: string; text: string; tid: string }>
  forslag: Array<{ id: string; fil: string; status: ProposalRecord['status']; hash: string; antal: number; summaKwh: number; anmarkningar: ProposalRecord['issues']; rader: Array<{ period: string; kwh: string }>; beslut: string | null }>
}
export type CustomerMetering = {
  available: boolean; sendingEnabled: boolean; cases: CaseView[]
  values: Array<{ meteringPointId: string; month: string; source: 'mejl' | 'ediel' | 'annan'; count: number; kwh: string; from: string; to: string }>
  differences: Array<{ period: string; mejlKwh: number; edielKwh: number }>
}

/** Allt om kundens mätvärden på ett ställe: kedjan, förslagen, värdena per månad med källa och skillnader. */
export async function readCustomerMetering(input: { companyId: string; customerId: string }): Promise<CustomerMetering> {
  const found = await tenantSelect(input.companyId, 'metering_request_cases', '*').eq('customer_id', input.customerId).order('updated_at', { ascending: false }).limit(50)
  if (missingTable(found.error)) return { available: false, sendingEnabled: false, cases: [], values: [], differences: [] }
  if (found.error) throw found.error
  const rows = (found.data ?? []) as unknown as CaseRow[]
  const ids = rows.map(row => row.id), points = [...new Set(rows.map(row => row.metering_point_id))]
  const none = Promise.resolve({ data: [], error: null })
  const replyIds = rows.map(row => row.information_request_id).filter((id): id is string => Boolean(id))
  const [shared, events, proposals, facilities, differences, values, sendingEnabled, replies] = await Promise.all([
    share(rows),
    ids.length ? tenantSelect(input.companyId, 'metering_request_case_events', 'id,case_id,step,message,occurred_at').in('case_id', ids).order('occurred_at', { ascending: true }).limit(500) : none,
    ids.length ? tenantSelect(input.companyId, 'metering_mail_proposals', '*').in('case_id', ids).order('created_at', { ascending: false }).limit(50) : none,
    points.length ? tenantSelect(input.companyId, 'metering_points', 'id,metering_point_id').in('id', points) : none,
    points.length ? tenantSelect(input.companyId, 'metering_mail_value_differences', 'period_start,period_end,mail_kwh,ediel_kwh').in('metering_point_id', points).order('period_start', { ascending: false }).limit(100) : none,
    meteringMailRpc<CustomerMetering['values']>('gridex_metering_mail_value_sources_v1', { p_company_id: input.companyId, p_customer_id: input.customerId }),
    meteringMailSendingEnabled(input.companyId),
    replyIds.length ? tenantSelect(input.companyId, 'manual_inbound_messages', 'id,request_id,received_at,body_text').in('request_id', replyIds).order('received_at', { ascending: false }).limit(30) : none,
  ])
  for (const result of [events, proposals, facilities, differences, replies]) if (result.error) throw result.error
  const facility = new Map(((facilities.data ?? []) as unknown as Array<{ id: string; metering_point_id: string | null }>).map(row => [row.id, row.metering_point_id]))
  const list = <T>(data: unknown) => (data ?? []) as T[]
  return {
    available: true, sendingEnabled, values,
    differences: list<{ period_start: string; period_end: string; mail_kwh: number; ediel_kwh: number }>(differences.data).map(row => ({ period: spanText([row.period_start, row.period_end]), mejlKwh: Number(row.mail_kwh), edielKwh: Number(row.ediel_kwh) })),
    cases: rows.map((row, index) => ({
      ...shared[index], stegNyckel: row.step, atgardKod: row.action_code, anlaggning: facility.get(row.metering_point_id) ?? null, period: spanText([row.period_start, row.period_end] as Span), begaranId: row.data_request_id,
      mejlArendeId: row.information_request_id, losning: row.resolution_note,
      kanMejla: row.status !== 'lost' && (!row.mail_requested_at && row.decision !== 'mejla' || row.action_code === 'leveransfel' || row.action_code === 'oppnat_igen'),
      svar: list<{ id: string; request_id: string; received_at: string; body_text: string | null }>(replies.data).filter(reply => reply.request_id === row.information_request_id).map(reply => ({ id: reply.id, tid: reply.received_at, text: (reply.body_text ?? '').trim().slice(0, 2000) })),
      historik: list<{ id: string; case_id: string; step: CaseStep; message: string; occurred_at: string }>(events.data).filter(event => event.case_id === row.id).map(event => ({ id: event.id, steg: stepText(event.step), text: event.message, tid: event.occurred_at })),
      forslag: list<ProposalRecord>(proposals.data).filter(item => item.case_id === row.id).map(item => ({ id: item.id, fil: item.file_name ?? 'bilaga', status: item.status, hash: item.rows_hash, antal: item.value_rows.length,
        summaKwh: Math.round(item.value_rows.reduce((sum, value) => sum + Number(value.kwh), 0) * 1000) / 1000, anmarkningar: item.issues,
        rader: item.value_rows.slice(0, 48).map(value => ({ period: spanText([value.start, value.end]), kwh: value.kwh })), beslut: item.decision_note })),
    })),
  }
}
