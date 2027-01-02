import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { quotePostgrestValue, UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'
const ARCHIVE_PATH = '/admin/platform/customers/archived'
const PAGE_SIZE = 100

type ArchivedCustomerRow = {
  id: string
  company_id: string | null
  customer_number: string | null
  full_name: string | null
  company_name: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  status: string | null
  archived_at: string | null
  archived_by: string | null
  archive_reason: string | null
  source: string | null
  created_at: string | null
  updated_at: string | null
}

type CompanyRow = {
  id: string
  name: string | null
}

type ArchiveBoundary = Pick<ArchivedCustomerRow, 'id' | 'archived_at'>
type ArchiveDirection = 'after' | 'before'

const CURSOR_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/

function parseArchiveBoundary(value: string | string[] | undefined): ArchiveBoundary | null {
  if (typeof value !== 'string' || value.length > 80) return null
  const [timestamp, id, extra] = value.split('|')
  if (extra !== undefined || !id || !UUID_PATTERN.test(id)) return null
  if (timestamp === 'null') return { id: id.toLowerCase(), archived_at: null }

  const datePart = CURSOR_TIMESTAMP.exec(timestamp)?.[1]
  if (!datePart || datePart.startsWith('0000')) return null
  const date = new Date(`${datePart}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== datePart) return null
  return { id: id.toLowerCase(), archived_at: timestamp }
}

function archiveHref(direction: ArchiveDirection, row: ArchiveBoundary): string {
  const params = new URLSearchParams({ [direction]: `${row.archived_at ?? 'null'}|${row.id}` })
  return `${ARCHIVE_PATH}?${params}`
}

function archiveRowsQuery() {
  return supabaseService.from('customers')
    .select('id,company_id,customer_number,full_name,company_name,first_name,last_name,email,status,archived_at,archived_by,archive_reason,source,created_at,updated_at')
    .eq('status', 'archived')
}

function archiveCursorQuery(direction: ArchiveDirection, boundary: ArchiveBoundary) {
  const query = archiveRowsQuery()
  if (boundary.archived_at === null) {
    return direction === 'after'
      ? query.is('archived_at', null).lt('id', boundary.id)
      : query.or(`archived_at.not.is.null,and(archived_at.is.null,id.gt.${boundary.id})`)
  }

  const operator = direction === 'after' ? 'lt' : 'gt'
  const timestamp = quotePostgrestValue(boundary.archived_at)
  const includeUndated = direction === 'after' ? ',archived_at.is.null' : ''
  return query.or(`archived_at.${operator}.${timestamp},and(archived_at.eq.${timestamp},id.${operator}.${boundary.id})${includeUndated}`)
}

function displayName(row: ArchivedCustomerRow): string {
  const contactName = [row.first_name, row.last_name].filter(Boolean).join(' ').trim()
  return row.full_name ?? row.company_name ?? (contactName || 'Namnlös kund')
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatSwedishTime(date, { dateStyle: 'medium', timeStyle: 'short' })
}

export default async function PlatformArchivedCustomersPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string | string[]; after?: string | string[]; before?: string | string[] }>
}) {
  const admin = await requirePlatformAdminAccess()
  const params = await searchParams
  const direction = params?.before !== undefined ? 'before' : 'after'
  const boundary = params?.before !== undefined && params.after !== undefined
    ? null
    : parseArchiveBoundary(params?.[direction])
  const rawPage = params?.page
  const requestedPage = typeof rawPage === 'string' && /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1
  const { count, error: countError } = await supabaseService
    .from('customers')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'archived')
  if (countError) throw countError
  if (count === null || !Number.isSafeInteger(count) || count < 0) {
    throw new Error(adminProblem('GX-PLATFORM-CUSTOMERS-ARCHIVED-01', 'Antalet arkiverade kunder kunde inte läsas.'))
  }
  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE))
  const page = Number.isSafeInteger(requestedPage) ? Math.min(requestedPage, pageCount) : 1
  const first = boundary ? 0 : (page - 1) * PAGE_SIZE
  const ascending = boundary !== null && direction === 'before'
  const query = boundary ? archiveCursorQuery(direction, boundary) : archiveRowsQuery()
  let rows: ArchivedCustomerRow[] = []
  let hasPrevious = false
  let hasNext = false
  if (count > 0) {
    const { data, error } = await query
      .order('archived_at', { ascending, nullsFirst: ascending })
      .order('id', { ascending })
      .range(first, first + PAGE_SIZE)
    if (error) throw error
    const pageRows = (data ?? []) as ArchivedCustomerRow[]
    const hasMore = pageRows.length > PAGE_SIZE
    rows = pageRows.slice(0, PAGE_SIZE)
    if (ascending) rows.reverse()

    if (rows.length > 0) {
      hasPrevious = ascending ? hasMore : page > 1
      hasNext = !ascending && hasMore
      if (boundary) {
        const { data: oppositeRows, error: oppositeError } = await (ascending
          ? archiveCursorQuery('after', rows[rows.length - 1])
          : archiveCursorQuery('before', rows[0])
        ).limit(1)
        if (oppositeError) throw oppositeError
        if (ascending) hasNext = Boolean(oppositeRows?.length)
        else hasPrevious = Boolean(oppositeRows?.length)
      }
    }
  }

  const companyIds = [...new Set(rows.map((row) => row.company_id).filter((value): value is string => Boolean(value)))]
  let companyMap = new Map<string, string>()

  if (companyIds.length > 0) {
    const { data: companyRows, error: companiesError } = await supabaseService
      .from('companies')
      .select('id,name')
      .in('id', companyIds)

    if (companiesError) throw companiesError
    companyMap = new Map(((companyRows ?? []) as CompanyRow[]).map((company) => [company.id, company.name ?? company.id]))
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Arkiverade kunder"
        subtitle="Här finns arkiverade kunder från alla bolag. Varje bolag ser bara sina egna kunder i kundregistret."
        userEmail={admin.email}
        workspaceMode="platform"
      />

      <main className="space-y-6 p-4 sm:p-6 xl:p-8">
        <section className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.22em] text-slate-500">Platform only</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950">Alla arkiverade kunder</h1>
              <p className="mt-3 max-w-4xl text-sm font-semibold leading-6 text-slate-700">
                När en kund arkiveras finns historiken kvar. Kunden visas inte längre bland bolagets aktiva kunder. Bara plattformsadministratörer har tillgång till den här sidan.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/admin/customers?status=archived" className="rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-black text-slate-800 hover:bg-slate-50">
                Öppna kundfilter
              </Link>
              <Link href="/admin/platform/data-cleanup" className="rounded-2xl bg-slate-900 px-4 py-2.5 text-sm font-black text-white hover:bg-slate-800">
                Datahantering
              </Link>
            </div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-sm font-bold text-slate-600">Arkiverade kunder totalt</div>
            <div className="mt-2 text-3xl font-black text-slate-950">{count}</div>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-sm font-bold text-slate-600">Bolag på sidan</div>
            <div className="mt-2 text-3xl font-black text-slate-950">{companyIds.length}</div>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-sm font-bold text-slate-600">Senast arkiverad på sidan</div>
            <div className="mt-2 text-lg font-black text-slate-950">{formatDate(rows[0]?.archived_at ?? null)}</div>
          </div>
        </section>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-black text-slate-950">Arkivposter</h2>
            <p className="mt-1 text-sm font-semibold text-slate-600">Här visas bolaget, orsaken till arkiveringen och en länk till det arkiverade kundkortet.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
                <tr>
                  <th className="px-6 py-4">Kund</th>
                  <th className="px-6 py-4">Bolag</th>
                  <th className="px-6 py-4">Arkiverad</th>
                  <th className="px-6 py-4">Arkiverad av</th>
                  <th className="px-6 py-4">Orsak</th>
                  <th className="px-6 py-4">Source</th>
                  <th className="px-6 py-4">Uppdaterad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="px-6 py-4">
                      <Link href={`/admin/customers/${row.id}`} className="font-black text-emerald-800 hover:underline">
                        {displayName(row)}
                      </Link>
                      <div className="mt-1 text-xs font-semibold text-slate-500">{row.customer_number ?? 'Saknar kundnummer'} · {row.email ?? 'Saknar e-post'}</div>
                    </td>
                    <td className="px-6 py-4 font-semibold text-slate-700">{row.company_id ? companyMap.get(row.company_id) ?? row.company_id : 'Bolag saknas'}</td>
                    <td className="px-6 py-4 text-slate-700">{formatDate(row.archived_at)}</td>
                    <td className="px-6 py-4 text-xs font-semibold text-slate-500">{row.archived_by ?? '—'}</td>
                    <td className="px-6 py-4 text-slate-700">{row.archive_reason ?? '—'}</td>
                    <td className="px-6 py-4 text-slate-700">{row.source ?? '—'}</td>
                    <td className="px-6 py-4 text-slate-700">{formatDate(row.updated_at)}</td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-600">
                      {count === 0 ? 'Inga arkiverade kunder hittades.' : 'Inga arkivposter på den här sidan.'}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {hasPrevious || hasNext || (!boundary && pageCount > 1) || (boundary && count > 0 && rows.length === 0) ? (
            <nav aria-label="Sidor med arkiverade kunder" className="flex flex-wrap items-center gap-4 border-t border-slate-200 px-6 py-4 text-sm">
              {hasPrevious ? <Link href={archiveHref('before', rows[0])} className="font-semibold underline">Föregående sida</Link> : null}
              {!boundary && pageCount > 1 ? <span className="text-slate-600">Sida {page} av {pageCount}</span> : null}
              {hasNext ? <Link href={archiveHref('after', rows[rows.length - 1])} className="font-semibold underline">Nästa sida</Link> : null}
              {boundary && rows.length === 0 ? <Link href={ARCHIVE_PATH} className="font-semibold underline">Början av arkivet</Link> : null}
            </nav>
          ) : null}
        </section>
      </main>
    </div>
  )
}
