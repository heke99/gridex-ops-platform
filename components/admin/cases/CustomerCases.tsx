import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import Link from 'next/link'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import CaseFilterFields, { field } from './CaseFilterFields'
import { readCaseAddress, type CaseQuery } from '@/lib/cases/caseFilter'
import { isCaseTab, type CaseTab } from '@/lib/cases/caseTypes'
import { readCaseOverview, readExtraCases, readableCaseSources } from '@/lib/cases/caseOverview'
import { readResult } from '@/lib/read-models/readResult'
import CaseItems, { CaseListNotice } from './CaseItems'

const PER_TAB = 20
const SECTIONS: Array<{ tab: CaseTab; title: string }> = [
  { tab: 'atgard', title: 'Behöver åtgärd' }, { tab: 'pagar', title: 'Pågår' }, { tab: 'vantar', title: 'Väntar på svar' }, { tab: 'arkiv', title: 'Lösta' },
]

/** Kundens ärenden på kundkortet: samma lista som sidan Ärenden, bara den här kunden. Kortet har redan prövat rätten till kunden. */
export default async function CustomerCases({ companyId, customerId, actorUserId, isPlatformAdmin, permissions, query = {} }: {
  companyId: string; customerId: string; actorUserId: string; isPlatformAdmin: boolean; permissions: string[]; query?: CaseQuery
}) {
  if (!isPlatformAdmin && !hasPermissionRequirement(permissions, getAdminPageRequirement('cases.overview'))) {
    return <p className="text-sm text-slate-700">Du har inte behörighet att se kundens ärenden.</p>
  }
  const scope = { companyId, customerId, actorUserId, isPlatformAdmin, permissions }
  // Bara urvalet får komma från formuläret. Bolag och kund bestäms av kundkortet.
  const filter = readCaseAddress(query)
  const selected = isCaseTab(query.flik) || filter.type === 'automatiskt_nej' ? filter.tab : null
  const sections = SECTIONS.filter(section => !selected || section.tab === selected)
  const result = await readResult(async () => {
    const extra = await readExtraCases(scope)
    return mapWithConcurrency(sections, 1, ({ tab }) => readCaseOverview({
      scope, extra, page: 1, ownCount: true, perPage: PER_TAB, filter: { ...filter, tab },
    }))
  }, { definitionVersion: 'case_overview_v1', errorCode: 'CUSTOMER_CASES_UNAVAILABLE' })
  if (result.kind === 'unavailable') return <p role="alert" className="text-sm text-red-800">Ärendena kunde inte läsas. Ladda om sidan om en stund.</p>
  const gridOwners = new Map(result.data.flatMap(list => list.gridOwners.map(owner => [owner.id, owner] as const)))
  const path = `/admin/customers/${customerId}`
  const all = (tab: CaseTab) => {
    const params = new URLSearchParams({ flik: tab, kund: customerId, ...(isPlatformAdmin ? { bolag: companyId } : {}) })
    if (filter.type) params.set('typ', filter.type)
    if (filter.search) params.set('sok', filter.search)
    if (filter.gridOwnerId) params.set('natagare', filter.gridOwnerId)
    if (filter.from) params.set('fran', filter.from)
    if (filter.to) params.set('till', filter.to)
    return `/admin/arenden?${params}`
  }
  return (
    <div className="space-y-6">
      <form method="get" action={path} aria-label="Filtrera kundens ärenden" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <input type="hidden" name="tab" value="cases" />
        {['matsida', 'matmanad', 'matpunkt', 'matslag'].map(name => {
          const value = query[name]
          return typeof value === 'string' && value ? <input key={name} type="hidden" name={name} value={value.slice(0, 40)} /> : null
        })}
        <label className="text-sm font-medium text-slate-800">Läge
          <select name="flik" defaultValue={selected ?? ''} className={field}>
            <option value="">Alla lägen</option>
            {SECTIONS.map(({ tab, title }) => <option key={tab} value={tab}>{title}</option>)}
          </select>
        </label>
        <CaseFilterFields filter={filter} gridOwners={[...gridOwners.values()]} allTabs={!selected}
          showRefusals={readableCaseSources(scope).includes('automatiskt_nej')} />
        <div className="flex items-center gap-4">
          <button type="submit" className="rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white">Filtrera</button>
          <Link href={`${path}?tab=cases`} className="text-sm font-semibold text-emerald-800 underline">Rensa</Link>
        </div>
      </form>
      <CaseListNotice missing={result.data.flatMap(list => list.missing)} />
      {sections.map(({ tab, title }, index) => {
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
