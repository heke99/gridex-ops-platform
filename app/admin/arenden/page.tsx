import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import CaseItems, { CaseListNotice } from '@/components/admin/cases/CaseItems'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { readCaseOverview, readableCaseSources } from '@/lib/cases/caseOverview'
import { caseAddressHref, readCaseAddress, type CaseQuery } from '@/lib/cases/caseFilter'
import { CASE_TABS, CASE_TYPES } from '@/lib/cases/caseTypes'
import { readResult } from '@/lib/read-models/readResult'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { listPlatformCompanies } from '@/lib/tenant/scope'

export const dynamic = 'force-dynamic'
const PATH = '/admin/arenden'

const WORK_VIEWS = [
  { href: '/admin/work-queue', label: 'Arbetskö' },
  { href: '/admin/customer-cases', label: 'Supportärenden' },
  { href: '/admin/customer-info-requests', label: 'Uppgiftsbegäran' },
  { href: '/admin/facility-requests', label: 'Anläggningsuppgifter' },
]
const field = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900'
const button = 'inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50'

export default async function CasesPage({ searchParams }: { searchParams?: Promise<CaseQuery> } = {}) {
  const context = await requireAdminPageKeyAccess('cases.overview')
  const tenant = await resolveAdminTenantReadScope(context)
  const { isPlatformAdmin } = tenant
  const address = readCaseAddress((await searchParams) ?? {})
  // Bolaget i adressen gäller bara superadmin. Bolagets personal läser alltid sitt eget bolag.
  if (!isPlatformAdmin) address.companyId = null
  const { companyId: chosenCompany, customerId, page, ...filter } = address
  const [result, companies] = await Promise.all([
    readResult(() => readCaseOverview({
      scope: { companyId: isPlatformAdmin ? chosenCompany : tenant.companyId, customerId, actorUserId: context.userId, isPlatformAdmin, permissions: context.permissions },
      filter, page,
    }), { definitionVersion: 'case_overview_v1', errorCode: 'CASE_OVERVIEW_UNAVAILABLE' }),
    isPlatformAdmin ? listPlatformCompanies() : [],
  ])
  const list = result.kind === 'unavailable' ? null : result.data
  const link = { permissions: context.permissions, isPlatformAdmin }
  const showRefusals = readableCaseSources(link).includes('automatiskt_nej')
  const views = [...WORK_VIEWS.filter(view => canOpenAdminHref(link, view.href)), ...(isPlatformAdmin ? [{ href: '/admin/platform/work-queue', label: 'Att göra per bolag' }] : [])]
  const filtered = Boolean(filter.type || filter.search || filter.gridOwnerId || filter.from || filter.to || address.companyId || customerId)

  return (
    <div className="space-y-6">
      <AdminHeader title="Ärenden" subtitle="Allt som pågår för kunderna och det som är löst." workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'} />
      <div className="space-y-6 px-6 pb-10 sm:px-8">
        <nav aria-label="Flikar för ärenden" className="flex flex-wrap gap-2">
          {CASE_TABS.map(tab => (
            <Link key={tab.id} href={caseAddressHref(PATH, address, { tab: tab.id, type: filter.type === 'automatiskt_nej' && tab.id !== 'arkiv' ? null : filter.type })} aria-current={tab.id === filter.tab ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold ${tab.id === filter.tab ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}>
              {tab.label}{list && list.counts[tab.id] !== null ? ` (${list.counts[tab.id]})` : ''}
            </Link>
          ))}
          {showRefusals ? <Link className={button} href={caseAddressHref(PATH, address, { tab: 'arkiv', type: 'automatiskt_nej' })}>Automatiska nej</Link> : null}
        </nav>

        <form method="get" action={PATH} aria-label="Filtrera ärenden" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4">
          {filter.tab !== 'atgard' ? <input type="hidden" name="flik" value={filter.tab} /> : null}
          {customerId ? (
            <p className="text-sm text-slate-800 sm:col-span-2 lg:col-span-4">
              <input type="hidden" name="kund" value={customerId} />
              Visar bara {list?.items[0]?.customerName ?? 'en vald kund'}. <Link href={caseAddressHref(PATH, address, { customerId: null })} className="font-semibold text-emerald-800 underline">Visa alla kunder</Link>
            </p>
          ) : null}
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
              {filter.gridOwnerId && !list?.gridOwners.some(owner => owner.id === filter.gridOwnerId) ? <option value={filter.gridOwnerId}>Vald nätägare</option> : null}
              {list?.gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
            </select>
          </label>
          {isPlatformAdmin ? (
            <label className="text-sm font-medium text-slate-800">Bolag
              <select name="bolag" defaultValue={address.companyId ?? ''} className={field}>
                <option value="">Alla bolag</option>
                {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
            </label>
          ) : null}
          <label className="text-sm font-medium text-slate-800">{filter.tab === 'arkiv' ? 'Löst från' : 'Ändrad från'}
            <input type="date" name="fran" defaultValue={filter.from ?? ''} className={field} />
          </label>
          <label className="text-sm font-medium text-slate-800">{filter.tab === 'arkiv' ? 'Löst till' : 'Ändrad till'}
            <input type="date" name="till" defaultValue={filter.to ?? ''} className={field} />
          </label>
          <div className="flex items-end gap-2">
            <button type="submit" className="inline-flex min-h-11 items-center rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800">Filtrera</button>
            {filtered ? <Link href={caseAddressHref(PATH, readCaseAddress({ flik: filter.tab }))} className={button}>Rensa</Link> : null}
          </div>
        </form>

        {list ? (
          <>
            <CaseListNotice missing={list.missing} />
            <CaseItems items={list.items} showCustomer showCompany={isPlatformAdmin} empty={filtered ? 'Inga ärenden passar filtret.' : 'Inga ärenden här.'} />
            {list.pages > 1 ? (
              <nav aria-label="Sidor" className="flex items-center gap-3 text-sm text-slate-700">
                {list.page > 1 ? <Link href={caseAddressHref(PATH, address, { page: list.page - 1 })} className={button}>Föregående</Link> : null}
                <span>Sida {list.page} av {list.pages}</span>
                {list.page < list.pages ? <Link href={caseAddressHref(PATH, address, { page: list.page + 1 })} className={button}>Nästa</Link> : null}
              </nav>
            ) : null}
          </>
        ) : <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">Ärendena kunde inte läsas. Ladda om sidan om en stund.</p>}

        <p className="text-sm text-slate-600">
          Visas inte här: automatiska steg som gått bra, ärenden för borttagna kunder{isPlatformAdmin ? ' och utskick som väntar på att skickas' : ', utskick som väntar på att skickas och inkommande meddelanden som Gridex granskar'}.
        </p>
        {views.length > 0 ? (
          <nav aria-label="Fler arbetsvyer" className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-medium text-slate-700">Fler arbetsvyer:</span>
            {views.map(view => <Link key={view.href} href={view.href} className="font-semibold text-emerald-800 underline-offset-2 hover:underline">{view.label}</Link>)}
          </nav>
        ) : null}
      </div>
    </div>
  )
}
