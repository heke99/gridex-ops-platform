// NY.48, NY.49, SV.08. Endast ett styrkt hinder för det egna objektet får ge 42/260.
import type { EdielMessageRow } from '@/lib/ediel/types'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { prodatFieldDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import { supplyReceptionPeriod, swedishDay } from './supplyReception'

type Lookup = (name: string, args: Record<string, string>) => PromiseLike<{
  data: { companyId: string, environment: string, gridArea: string, day: string, decision: string } | null
  error: unknown
}>

export async function receivedAreaIssues(message: EdielMessageRow): Promise<EdielRulebookIssue[]> {
  const { company_id: companyId, environment, raw_payload: raw } = message
  if (!companyId || !raw || message.direction !== 'inbound' || message.message_family !== 'PRODAT'
    || message.message_code !== 'Z04' || !['test','production'].includes(environment)) return []
  const { segments, una } = tokenizeEdifact(raw)
  if (segments.filter(t => t.tag === 'UNH').length !== 1) return []
  const header = segments.slice(0, segments.findIndex(t => t.tag === 'LIN'))
  const party = (role: string) => {
    const matches = header.filter(t => t.tag === 'NAD' && segmentComposite(t, 1, una)[0] === role)
    return matches.length === 1 ? segmentComposite(matches[0], 2, una)[0] : null
  }
  const date = (scope: typeof segments, qualifier: string) => {
    const matches = scope.filter(t => t.tag === 'DTM').map(t => segmentComposite(t, 1, una)).filter(c => c[0] === qualifier)
    return matches.length === 1 && matches[0][2] === '203' ? swedishDay(matches[0][1]) : null
  }
  const supplier = party('DO'), network = party('FR'), documentDay = date(header, '137')
  if (!supplier || !network || !documentDay) return []
  const issues: EdielRulebookIssue[] = []
  const results = new Map<string, boolean>()
  for (const group of prodatRegisterGroups(segments, una, 'Z04').groups) {
    if (!group.validRegisterChain || group.registerPosition !== 1 || group.messageIndex !== 0) continue
    const reasons = prodatCharacteristicValues('223', group.segments, una)
    if (reasons.length !== 1 || reasons[0] !== 'Z26') continue
    const start = date(group.segments, '92')
    if (!start || supplyReceptionPeriod('A', documentDay, start) !== 'last_resort') continue
    const refs = group.segments.filter(t => t.tag === 'RFF').map(t => segmentComposite(t, 1, una)).filter(c => c[0] === 'Z05')
    const area = refs.length === 1 ? refs[0][1] : null
    if (!area || !/^[0-9A-ZÅÄÖ]{3}$/.test(area)) continue
    // NY.52. Fält 210 väljer regelutgåva, fält 205 avgör vem som hade rollen.
    const day = documentDay
    const key = area
    if (!results.has(key)) {
      const { supabaseService } = await import('@/lib/supabase/service')
      const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Lookup
      const { data, error } = await rpc('gridex_last_resort_lookup_v1', {
        p_company_id: companyId, p_environment: environment, p_grid_area: area, p_day: day,
        p_dso_ediel_id: network, p_supplier_ediel_id: supplier,
      })
      // Okänt underlag lämnas till den befintliga bevakningen för mottaget meddelande.
      results.set(key, !error && data?.companyId === companyId && data.environment === environment
        && data.gridArea === area && data.day === day && ['other', 'never'].includes(data.decision))
    }
    if (results.get(key)) issues.push({
      code: 'INCORRECT_GRID_AREA_ID', severity: 'error', blocking: true, fieldPath: 'RFF+Z05',
      title: 'Fel leverantör för nätområdet', description: 'Bolaget kan inte vara sistahandsleverantör för det angivna området.',
      prodatDiagnostic: prodatFieldDiagnostic('260', 'invalid', { code: 'Z04', rawSegments: segments.map(t => t.raw), una },
        group.segments.map(t => t.raw), 'NY.48', group.lineIndex, 'object'),
    })
  }
  return issues
}
