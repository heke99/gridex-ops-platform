import 'server-only'
import { readByIds } from '@/lib/db/completeRead'
import { listMeteringCases, type SharedCase } from '@/lib/metering/mailRequest/cases'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'
import type { CaseActor, CaseTab } from './caseTypes'

const PAGE = 500
const TABS: Record<SharedCase['status'], { tab: CaseTab; who: CaseActor; step: string }> = {
  'pågår': { tab: 'pagar', who: 'Systemet', step: 'Systemet går vidare av sig självt.' },
  'behöver åtgärd': { tab: 'atgard', who: 'Handläggare', step: 'Öppna ärendet och ta ställning till nästa steg.' },
  'väntar på svar': { tab: 'vantar', who: 'Nätägaren', step: 'Nätägaren ska svara.' },
  'löst': { tab: 'arkiv', who: 'Ingen', step: 'Inget mer att göra.' },
}
type Links = { id: string; data_request_id: string | null; information_request_id: string | null; resolved_by: string | null }

/** Begäran av mätvärden som följs via mejl. Ärendet ersätter raderna för begäran och mejlet, så att samma sak visas en gång. */
export async function meteringMailCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  const cases: SharedCase[] = []
  for (;;) {
    const page = await listMeteringCases({ companyId: scope.companyId }, { antal: PAGE, hoppaOver: cases.length, ...(scope.customerId ? { kundId: scope.customerId } : {}) })
    cases.push(...page)
    if (page.length < PAGE) break
  }
  const unique = [...new Map(cases.map(row => [row.id, row])).values()]
  const byCompany = Map.groupBy(unique, row => row.bolag.id)
  const read = await mapWithConcurrency([...byCompany], 4, ([companyId, own]) => readByIds<Links>(own.map(row => row.id), (ids, from, to) =>
    tenantSelect(companyId, 'metering_request_cases', 'id,data_request_id,information_request_id,resolved_by').in('id', ids).order('id').range(from, to)))
  const links = new Map(read.flat().map(row => [row.id, row]))
  return unique.map(row => {
    const next = TABS[row.status], link = links.get(row.id)
    return {
      id: row.id, type: 'matvarden', companyId: row.bolag.id, customerId: row.kund.id, gridOwnerId: row.natagare?.id ?? null, gridOwnerName: row.natagare?.namn ?? null,
      title: row.typText, tab: next.tab, status: row.steg, step: (next.tab === 'arkiv' ? null : row.atgard) ?? next.step, who: next.who, priority: next.tab === 'atgard' ? 'high' : 'normal',
      reason: row.orsak, createdAt: row.skapad, updatedAt: row.senastAndrad, resolvedAt: row.lostTid, resolvedBy: link?.resolved_by ?? null, href: row.lank,
      replaces: [
        ...(link?.data_request_id ? [`grid_owner_data_requests:${link.data_request_id}`] : []),
        ...(link?.information_request_id ? [`grid_owner_information_requests:${link.information_request_id}`] : []),
      ],
    }
  })
}
