import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { readActivityMetrics } from './activityMetrics'
import { activityPeriods } from './activityPeriod'
import { resolveActivityScope, type ActivityMode } from './activityScope'
import { tenantSelect as selectEdielActivity } from '@/lib/supabase/tenantQuery'

export const edielAverageWeights: Record<string, string> = {
  'Svarstid till godkänd kvittens (min)': 'Tidsatta godkända kvittenser',
  'Handläggning till validering (min)': 'Tidsatta valideringar',
}

function edielActivityType(family: unknown, code: unknown) {
  const name =
    typeof family === 'string' && /^(PRODAT|UTILTS|CONTRL|APERAK|UTILTS_ERR|NBS_XML|AI_LIST)$/.test(family)
      ? family
      : 'övrigt'
  return typeof code === 'string' && /^[ZSE][0-9]{2}[A-Z]{0,2}$/.test(code) ? name + ' ' + code : name
}

export async function readEdielMetrics(
  companyId: string,
  period: { from: string; to: string; start: string; end: string },
): Promise<Record<string, number | null>> {
  const counts: Record<string, number> = {
    'Ediel skickade': 0,
    'Ediel mottagna': 0,
    'Godkända utskick': 0,
    'Avvisade utskick': 0,
    'Inväntar kvittens': 0,
    'Tidsatta godkända kvittenser': 0,
    'Tidsatta valideringar': 0,
  }
  let response = 0,
    handling = 0
  for (const direction of ['outbound', 'inbound']) {
    const sent = direction === 'outbound'
    const at = sent ? 'message_sent_at' : 'message_received_at'
    let cursor = ''
    for (;;) {
      let q = selectEdielActivity(
        companyId,
        'ediel_messages',
        'id,company_id,resolved_company_id,message_family,message_code,status,message_sent_at,message_received_at,validated_at,acknowledged_at,requires_contrl,requires_aperak,contrl_status,aperak_status,utilts_err_status',
      )
        .eq('environment', 'production')
        .eq('test_flag', 0)
        .eq('direction', direction)
        .gte(at, period.start)
        .lt(at, period.end)
        .order('id', { ascending: true })
      if (cursor) q = q.gt('id', cursor)
      const { data, error } = await q.limit(1000)
      if (error || !Array.isArray(data)) throw new Error('Ediel-statistik saknas.')
      if (!data.length) break
      for (const row of data as unknown as Record<string, unknown>[]) {
        if (
          typeof row.id !== 'string' ||
          row.id <= cursor ||
          row.company_id !== companyId ||
          (row.resolved_company_id != null && row.resolved_company_id !== companyId)
        )
          throw new Error('Ogiltigt Ediel-underlag.')
        cursor = row.id
        const key = (sent ? 'Skickade ' : 'Mottagna ') + edielActivityType(row.message_family, row.message_code)
        counts[key] = (counts[key] ?? 0) + 1
        counts[sent ? 'Ediel skickade' : 'Ediel mottagna']++
        const end = sent ? row.acknowledged_at : row.validated_at
        const elapsed = typeof end === 'string' ? Date.parse(end) - Date.parse(String(row[at])) : NaN
        if (!sent) {
          if (elapsed >= 0) {
            handling += elapsed
            counts['Tidsatta valideringar']++
          }
          continue
        }
        // Only a whole-message outcome counts. A transport failure is not a negative acknowledgement.
        if (
          row.status === 'failed' &&
          [row.contrl_status, row.aperak_status, row.utilts_err_status].some((status) => status === 'failed' || status === 'rejected')
        ) {
          counts['Avvisade utskick']++
        } else if (row.status === 'acknowledged') {
          counts['Godkända utskick']++
          if (elapsed >= 0) {
            response += elapsed
            counts['Tidsatta godkända kvittenser']++
          }
        } else if (
          row.status !== 'failed' &&
          row.status !== 'cancelled' &&
          ((row.requires_contrl && (row.contrl_status ?? 'pending') === 'pending') ||
            (row.requires_aperak && (row.aperak_status ?? 'pending') === 'pending') ||
            row.utilts_err_status === 'pending')
        )
          counts['Inväntar kvittens']++
      }
    }
  }
  const average = (ms: number, n: number) => (n ? ms / (60_000 * n) : null)
  return {
    ...counts,
    'Svarstid till godkänd kvittens (min)': average(response, counts['Tidsatta godkända kvittenser']),
    'Handläggning till validering (min)': average(handling, counts['Tidsatta valideringar']),
  }
}

type Values = Record<string, number | null>
export const mandates = {
  signed: 'Signerade fullmakter',
  sent: 'Fullmakter med status skickad nu',
  active: 'Fullmakter med status aktiv nu',
  revoked: 'Återkallade fullmakter',
  expired: 'Fullmakter med status utgången nu',
  created: 'Skapade fullmakter',
}

export function filterMandates(values: Values, option: string) {
  if (!Object.hasOwn(mandates, option)) throw new RangeError('Ogiltigt fullmaktsval')
  const chosen = mandates[option as keyof typeof mandates]
  return Object.fromEntries(Object.entries(values).filter(([key]) => !/fullmakter/i.test(key) || key === chosen))
}

export function aggregateActivity(rows: Values[]): Values {
  const keys = new Set(rows.flatMap((row) => Object.keys(row)))
  const total: Values = {}
  for (const key of keys) {
    const weight = edielAverageWeights[key]
    if (weight) {
      const n = rows.reduce((sum, row) => sum + (row[weight] ?? 0), 0)
      total[key] = n ? rows.reduce((sum, row) => sum + (row[key] ?? 0) * (row[weight] ?? 0), 0) / n : null
    } else {
      total[key] = rows.some((row) => row[key] === null)
        ? null
        : rows.reduce((sum, row) => sum + (row[key] ?? 0), 0)
    }
  }
  const opening = total['Aktiva kunder vid periodstart']
  if (keys.has('Kundbortfall (%)'))
    total['Kundbortfall (%)'] = opening && total.Avslut != null ? (100 * total.Avslut) / opening : null
  return total
}

export type ActivityLine = { company: string; key: string; current: number | null; previous: number | null }
function compare(company: string, a: Values, b: Values): ActivityLine[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => ({
    company,
    key,
    current: a[key] === undefined ? 0 : a[key],
    previous: key.endsWith(' nu') ? null : b[key] === undefined ? 0 : b[key],
  }))
}

export async function activityReport(mode: ActivityMode, params: URLSearchParams) {
  const scope = await resolveActivityScope(mode, params)
  const periods = activityPeriods(params)
  const mandate = params.get('mandate') ?? 'signed'
  if (params.getAll('mandate').length > 1 || !Object.hasOwn(mandates, mandate))
    throw new RangeError('Ogiltigt fullmaktsval')
  async function load(id: string, period: typeof periods.current) {
    const [activity, messages] = await Promise.all([readActivityMetrics(id, period), readEdielMetrics(id, period)])
    return filterMandates({ ...activity, ...messages }, mandate)
  }
  const rows = await mapWithConcurrency(scope.companies, 2, async ({ id, name }) => ({
    name,
    current: await load(id, periods.current),
    previous: await load(id, periods.previous),
  }))
  // Recheck the authorized set after paginated reads, including any membership changes.
  const verified = await resolveActivityScope(mode, params)
  if (JSON.stringify(verified) !== JSON.stringify(scope)) throw new Error('Bolagsurvalet har ändrats')
  const lines =
    rows.length > 1
      ? compare(
          'Samtliga valda bolag',
          aggregateActivity(rows.map((r) => r.current)),
          aggregateActivity(rows.map((r) => r.previous)),
        )
      : []
  for (const row of rows) lines.push(...compare(row.name, row.current, row.previous))
  return { ...scope, ...periods, lines, mandate }
}
