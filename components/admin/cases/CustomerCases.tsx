import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import Link from 'next/link'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { readCaseOverview, readExtraCases } from '@/lib/cases/caseOverview'
import type { CaseTab } from '@/lib/cases/caseTypes'
import { readResult } from '@/lib/read-models/readResult'
import CaseItems, { CaseListNotice } from './CaseItems'

const PER_TAB = 20
const SECTIONS: Array<{ tab: CaseTab; title: string }> = [
  { tab: 'atgard', title: 'Behöver åtgärd' }, { tab: 'pagar', title: 'Pågår' }, { tab: 'vantar', title: 'Väntar på svar' }, { tab: 'arkiv', title: 'Lösta' },
]

/** Kundens ärenden på kundkortet: samma lista som sidan Ärenden, bara den här kunden. Kortet har redan prövat rätten till kunden. */
export default async function CustomerCases({ companyId, customerId, actorUserId, isPlatformAdmin, permissions }: {
  companyId: string; customerId: string; actorUserId: string; isPlatformAdmin: boolean; permissions: string[]
}) {
  if (!isPlatformAdmin && !hasPermissionRequirement(permissions, getAdminPageRequirement('cases.overview'))) {
    return <p className="text-sm text-slate-700">Du har inte behörighet att se kundens ärenden.</p>
  }
  const scope = { companyId, customerId, actorUserId, isPlatformAdmin, permissions }
  const result = await readResult(async () => {
    const extra = await readExtraCases(scope)
    return mapWithConcurrency(SECTIONS, 1, ({ tab }) => readCaseOverview({
    scope, extra, page: 1, ownCount: true, perPage: PER_TAB, filter: { tab, type: null, search: '', gridOwnerId: null, from: null, to: null },
    }))
  }, { definitionVersion: 'case_overview_v1', errorCode: 'CUSTOMER_CASES_UNAVAILABLE' })
  if (result.kind === 'unavailable') return <p role="alert" className="text-sm text-red-800">Ärendena kunde inte läsas. Ladda om sidan om en stund.</p>
  const all = (tab: CaseTab) => {
    const params = new URLSearchParams({ flik: tab, kund: customerId, ...(isPlatformAdmin ? { bolag: companyId } : {}) })
    return `/admin/arenden?${params}`
  }
  return (
    <div className="space-y-6">
      <CaseListNotice missing={result.data.flatMap(list => list.missing)} />
      {SECTIONS.map(({ tab, title }, index) => {
        const { items, counts } = result.data[index]
        return (
          <section key={tab} aria-label={title} className="space-y-3">
            <h3 className="text-base font-semibold text-slate-950">{title} ({counts[tab] ?? 'antal saknas'})</h3>
            <CaseItems items={items} showCustomer={false} showCompany={false} empty={tab === 'arkiv' ? 'Inga lösta ärenden.' : 'Inga ärenden här.'} />
            {(counts[tab] ?? 0) > items.length ? <Link href={all(tab)} className="text-sm font-semibold text-emerald-800 underline">Visa alla {counts[tab]} i Ärenden</Link> : null}
          </section>
        )
      })}
    </div>
  )
}
