import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import GridOwnerAgreementForm from '@/components/admin/agreements/GridOwnerAgreementForm'
import GridOwnerAgreementTable from '@/components/admin/agreements/GridOwnerAgreementTable'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import AgreementEvidenceTasks from '@/components/admin/agreements/AgreementEvidenceTasks'
import { getGridOwnerAgreementOverview, listAgreementsMissingEvidence } from '@/lib/routes/gridOwnerAgreements'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

type Option = { id: string; name: string | null }
type GridOwnerOption = Option & { ediel_id?: string | null; owner_code?: string | null }
type RouteOption = { id: string; route_name: string | null; route_scope: string | null; route_type: string | null; grid_owner_id: string | null }

const AGREEMENTS_PATH = '/admin/agreements/grid-owners'

function lookup<T extends { id: string }>(rows: T[], label: (row: T) => string | null | undefined) {
  return Object.fromEntries(rows.map((row) => [row.id, label(row) ?? row.id]))
}

function pageHref(page: number) {
  return page === 1 ? AGREEMENTS_PATH : `${AGREEMENTS_PATH}?page=${page}`
}

function readAgreementPage(rawPage: string | string[] | undefined) {
  const requested = typeof rawPage === 'string' && /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1
  return Number.isSafeInteger(requested) ? requested : 1
}

export default async function GridOwnerAgreementsPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[] }>
}) {
  const admin = await requirePlatformAdminAccess()
  const { page: requestedPage } = await searchParams

  const [companiesResult, gridOwnersResult, routesResult, agreementPage] = await Promise.all([
    supabaseService.from('companies').select('id,name').eq('status', 'active').eq('lifecycle_status', 'active').eq('is_active', true).is('archived_at', null).order('name'),
    supabaseService.from('grid_owners').select('id,name,ediel_id,owner_code').eq('is_active', true).order('name'),
    supabaseService.from('communication_routes').select('id,route_name,route_scope,route_type,grid_owner_id').order('updated_at', { ascending: false }).limit(250),
    getGridOwnerAgreementOverview(readAgreementPage(requestedPage)),
  ])

  if (companiesResult.error) throw companiesResult.error
  if (gridOwnersResult.error) throw gridOwnersResult.error
  if (routesResult.error) throw routesResult.error

  const missingEvidence = await listAgreementsMissingEvidence()
  const companies = (companiesResult.data ?? []) as Option[]
  const gridOwners = (gridOwnersResult.data ?? []) as GridOwnerOption[]
  const routes = (routesResult.data ?? []) as RouteOption[]

  const { agreements, totalCount, activeCount, blockedCount, atDate, page, lastPage } = agreementPage

  return (
    <div>
      <AdminHeader
        title="Nätägaravtal"
        subtitle="Platform-only yta för avtal, referenskrav, Application Reference och route-kopplingar som route engine använder innan Z13/Z18 skickas."
        userEmail={admin.email}
        workspaceMode="platform"
      />

      <main className="space-y-6 px-6 py-6 sm:px-8">
        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Avtal</p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">{totalCount}</p>
            <p className="mt-1 text-sm text-slate-700">Totalt registrerade nätägaravtal.</p>
          </div>
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Giltiga i dag</p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">{activeCount}</p>
            <p className="mt-1 text-sm text-slate-700">Aktiv status inom dagens giltighetsperiod.</p>
          </div>
          <div className="rounded-3xl border border-red-100 bg-white p-5 shadow-sm shadow-red-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-red-700">Blockerade</p>
            <p className="mt-2 text-3xl font-semibold text-slate-950">{blockedCount}</p>
            <p className="mt-1 text-sm text-slate-700">Ska inte användas för automatiska utskick.</p>
          </div>
        </section>

        <AgreementEvidenceTasks
          agreements={missingEvidence}
          companyById={lookup(companies, (row) => row.name)}
          gridOwnerById={lookup(gridOwners, (row) => row.name)}
        />

        <GridOwnerAgreementForm companies={companies} gridOwners={gridOwners} routes={routes} />
        {page > 1 && agreements.length === 0 ? (
          <p>Inga avtal på den här sidan.</p>
        ) : (
          <GridOwnerAgreementTable
            agreements={agreements}
            atDate={atDate}
            companyById={lookup(companies, (row) => row.name)}
            gridOwnerById={lookup(gridOwners, (row) => row.name)}
            routeById={lookup(routes, (row) => row.route_name)}
          />
        )}
        {lastPage > 1 && (
          <nav aria-label="Sidor med nätägaravtal" className="flex items-center justify-end gap-4 text-sm">
            {page > 1 && <Link className="font-semibold text-emerald-800 underline" href={pageHref(page - 1)}>Föregående</Link>}
            <span>Sida {page} av {lastPage}</span>
            {page < lastPage && <Link className="font-semibold text-emerald-800 underline" href={pageHref(page + 1)}>Nästa</Link>}
          </nav>
        )}
      </main>
    </div>
  )
}
