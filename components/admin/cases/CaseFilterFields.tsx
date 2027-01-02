import { CASE_TYPES, type CaseFilter, type CaseList } from '@/lib/cases/caseTypes'

export const field = 'case-filter-field mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900'

export default function CaseFilterFields({ filter, gridOwners, showRefusals, allTabs }: {
  filter: CaseFilter; gridOwners: CaseList['gridOwners']; showRefusals: boolean; allTabs?: boolean
}) {
  return (
    <>
      <label className="text-sm font-medium text-slate-800">Typ
        <select name="typ" defaultValue={filter.type ?? ''} className={field}>
          <option value="">Alla typer</option>
          {CASE_TYPES.filter(type => showRefusals || type.id !== 'automatiskt_nej').map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-800">Kund eller ärende
        <input type="search" name="sok" defaultValue={filter.search} placeholder="Namn, kundnummer eller anläggnings-id" className={field} />
      </label>
      <label className="text-sm font-medium text-slate-800">Nätägare
        <select name="natagare" defaultValue={filter.gridOwnerId ?? ''} className={field}>
          <option value="">Alla nätägare</option>
          {filter.gridOwnerId && !gridOwners.some(owner => owner.id === filter.gridOwnerId) ? <option value={filter.gridOwnerId}>Vald nätägare</option> : null}
          {gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-800">{allTabs ? 'Ändrad eller löst från' : filter.tab === 'arkiv' ? 'Löst från' : 'Ändrad från'}
        <input type="date" name="fran" defaultValue={filter.from ?? ''} className={field} />
      </label>
      <label className="text-sm font-medium text-slate-800">{allTabs ? 'Ändrad eller löst till' : filter.tab === 'arkiv' ? 'Löst till' : 'Ändrad till'}
        <input type="date" name="till" defaultValue={filter.to ?? ''} className={field} />
      </label>
    </>
  )
}
