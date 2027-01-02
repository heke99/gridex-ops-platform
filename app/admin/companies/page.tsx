import { adminProblem } from '@/lib/admin/adminProblem'
import { readTestCompanies } from '@/lib/tenant/edielPortalStatus'
import { randomUUID } from 'node:crypto'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import Link from 'next/link'
import CompanyCreateForm from './CompanyCreateForm'
import { redirect } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import {
  getCompanyStatusCopy,
  listCompanyGovernanceSummaries,
  type CompanyOperationalStatus,
} from '@/lib/tenant/governance'
import {
  canTransitionCompanyStatus,
  companyLifecycleEffectSummary,
} from '@/lib/tenant/lifecycle'
import {
  createCompanyAction,
  deleteTestCompanyAction,
  requestCompanyDeletionAction,
  setCompanyOperationalStatusAction,
} from './actions'

export const dynamic = 'force-dynamic'

const emptyCompanyActionState = { ok: false, message: '' }

type ActionSearchParams = Record<string, string | string[] | undefined>

function firstSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function buildCompaniesActionRedirect(result: { ok: boolean; message: string }) {
  const key = result.ok ? 'success' : 'error'
  const message = result.message || (result.ok ? 'Åtgärden sparades.' : 'Åtgärden kunde inte sparas.')
  return `/admin/companies?${key}=${encodeURIComponent(message)}`
}

function ActionBanner({ success, error }: { success?: string; error?: string }) {
  if (!success && !error) return null

  return (
    <div
      className={
        success
          ? 'rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900'
          : 'rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-900'
      }
    >
      {success ?? error}
    </div>
  )
}

async function createCompanyFormAction(formData: FormData) {
  'use server'
  const result = await createCompanyAction(emptyCompanyActionState, formData)
  if (!result.ok) return result
  redirect(buildCompaniesActionRedirect(result))
}

async function setCompanyStatusFormAction(formData: FormData) {
  'use server'
  const result = await setCompanyOperationalStatusAction(emptyCompanyActionState, formData)
  redirect(buildCompaniesActionRedirect(result))
}

async function requestCompanyDeletionFormAction(formData: FormData) {
  'use server'
  const result = await requestCompanyDeletionAction(emptyCompanyActionState, formData)
  redirect(buildCompaniesActionRedirect(result))
}

async function deleteTestCompanyFormAction(formData: FormData) {
  'use server'
  const result = await deleteTestCompanyAction(emptyCompanyActionState, formData)
  redirect(buildCompaniesActionRedirect(result))
}

function formatDate(value: string | null | undefined) {
  if (!value) return '–'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatSwedishTime(date)
}

function StatusBadge({ status }: { status: CompanyOperationalStatus }) {
  const copy = getCompanyStatusCopy(status)
  return <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${copy.tone}`}>{copy.label}</span>
}

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-3">
      <p className="truncate text-xs font-semibold text-slate-600">{label}</p>
      <p className="mt-1 truncate text-xl font-black text-slate-950">{value}</p>
    </div>
  )
}

function GovernanceActionForm({
  companyId,
  expectedVersion,
  currentStatus,
  status,
  label,
  reasonPlaceholder,
  danger = false,
}: {
  companyId: string
  expectedVersion?: number
  currentStatus: CompanyOperationalStatus
  status: CompanyOperationalStatus
  label: string
  reasonPlaceholder: string
  danger?: boolean
}) {
  if (currentStatus === status || !canTransitionCompanyStatus(currentStatus, status)) return null

  return (
    <form action={setCompanyStatusFormAction} className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="expected_version" value={expectedVersion ?? ''} />
      <input type="hidden" name="next_status" value={status} />
      <input aria-label={reasonPlaceholder}
        name="reason"
        required={status !== 'active'}
        placeholder={reasonPlaceholder}
        className="min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-emerald-700"
      />
      <button
        className={
          danger
            ? 'rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100'
            : 'rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100'
        }
      >
        {label}
      </button>
    </form>
  )
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams?: Promise<ActionSearchParams>
}) {
  const resolvedSearchParams = searchParams ? await searchParams : {}
  const actionSuccess = firstSearchValue(resolvedSearchParams.success)
  const actionError = firstSearchValue(resolvedSearchParams.error)

  const admin = await requirePlatformAdminAccess()
  const supabase = await createSupabaseServerClient()
  const [companies, { data: auth }, testCompanies] = await Promise.all([
    listCompanyGovernanceSummaries(),
    supabase.auth.getUser(),
    readTestCompanies(admin.userId).catch(() => null),
  ])
  const activeMarks = new Map((testCompanies?.marks ?? []).filter(mark => mark.exempt && !mark.removedAt).map(mark => [mark.companyId, mark.id]))

  const pausedCount = companies.filter((company) => company.status === 'paused').length
  const blockedCount = companies.filter((company) => !company.canHardDelete || company.missingEdielProfile || (company.blockedBillingUnderlays ?? 0) > 0).length
  const activeCount = companies.filter((company) => company.status === 'active' || company.status === 'onboarding').length

  return (
    <div className="min-h-screen">
      <AdminHeader workspaceMode="platform"
        title="Bolag på plattformen"
        subtitle="Endast för plattformsadministratörer. Bolagets status styr åtkomst, anslutningar, försäljning, automatiska jobb och utskick."
        userEmail={auth.user?.email ?? admin.email ?? null}
      />

      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <ActionBanner success={actionSuccess} error={actionError} />

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatBox label="Bolag" value={companies.length} />
          <StatBox label="Aktiva eller under uppstart" value={activeCount} />
          <StatBox label="Pausade" value={pausedCount} />
          <StatBox label="Blockerare" value={blockedCount} />
        </section>

        <section className="grid gap-6 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
              Endast plattformens administratörer får skapa bolag här. Som bolagsadministratör ändrar du ditt eget bolag under <strong>Bolagsinställningar</strong>.
            </div>

            <h2 className="mt-5 text-lg font-semibold text-slate-950">Skapa nytt elhandelsbolag</h2>
            <p className="mt-1 text-sm leading-6 text-slate-700">
              Välj nytt bolag eller en separat arbetsyta för ett befintligt bolag. En inbjudan skickas bara om du anger en administratörs e-postadress.
            </p>

            <CompanyCreateForm
              provisionKey={randomUUID()}
              createAction={createCompanyFormAction}
              owners={companies.flatMap(company =>
                company.status === 'active' && company.org_number && company.workspaceLegalCompanyId === null
                  ? [{ id: company.id, name: company.name, org: company.org_number }]
                  : [],
              )}
            />
          </div>

          <div className="min-w-0 space-y-4">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-semibold text-slate-950">Registrerade bolag</h2>
              <p className="mt-1 text-sm text-slate-700">Här visas bara de ändringar som är möjliga. Ett stängt bolag kan inte öppnas igen.</p>
            </div>

            {companies.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-sm text-slate-700">Inga bolag är skapade ännu.</div>
            ) : (
              <div className="grid min-w-0 gap-4 2xl:grid-cols-2">
                {companies.map((company) => {
                  const copy = getCompanyStatusCopy(company.status)
                  const hasOperationalBlockers = company.missingEdielProfile || (company.blockedBillingUnderlays ?? 0) > 0
                  const terminal = company.status === 'closed' || company.status === 'deleted_test_only'
                  const canRequestDeletion = canTransitionCompanyStatus(company.status, 'pending_deletion') && company.status !== 'pending_deletion'
                  const mark = activeMarks.get(company.id)
                  const canDeleteTestOnly = mark && company.lifecycle_state_version != null && company.canHardDelete && (
                    company.status === 'pending_deletion'
                    || canTransitionCompanyStatus(company.status, 'pending_deletion')
                  )

                  return (
                    <article key={company.id} className="min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="min-w-0 space-y-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <h3 className="min-w-0 max-w-full break-words text-lg font-semibold text-slate-950">{company.name}</h3>
                          <StatusBadge status={company.status} />
                          {hasOperationalBlockers ? (
                            <span className="inline-flex rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">Kräver kontroll</span>
                          ) : null}
                        </div>

                        <p className="break-words text-sm text-slate-700">
                          {company.workspaceLegalCompanyId && (
                            <Link className="font-semibold underline" href={`/admin/companies/${company.workspaceLegalCompanyId}`}>Arbetsyta · Visa huvudbolag</Link>
                          )}{company.workspaceLegalCompanyId && ' · '}
                          {company.org_number ?? 'Organisationsnummer saknas'} · {company.slug ?? 'Kortnamn saknas'} · Kundnummerprefix {company.customer_number_prefix ?? 'auto'}
                        </p>
                        <p className="break-all rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">ID: {company.id}</p>
                        <p className="text-sm leading-6 text-slate-700">{copy.description}</p>
                        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold leading-6 text-slate-700">
                          {companyLifecycleEffectSummary(company.status)}
                        </div>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        <StatBox label="Användare" value={company.activeUsers ?? 'Okänt'} />
                        <StatBox label="Kunder" value={company.customers ?? 'Okänt'} />
                        <StatBox label="Avtalsprodukter" value={company.contractOffers ?? 'Okänt'} />
                        <StatBox label="Publicerade" value={company.publishedContractOffers ?? 'Okänt'} />
                        <StatBox label="Kundavtal" value={company.customerContracts ?? 'Okänt'} />
                        <StatBox label="Ediel" value={company.edielMessages ?? 'Okänt'} />
                        <StatBox label="Mätvärden" value={company.meteringValues ?? 'Okänt'} />
                        <StatBox label="Exporter" value={company.partnerExports ?? 'Okänt'} />
                        <StatBox label="Senaste" value={formatDate(company.latestAuditAt ?? company.latestEdielAt)} />
                      </div>

                      {company.customers === null ? <p role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{adminProblem('GX-COMPANIES-01', 'Bolagets antal kunde inte läsas just nu. Ladda om sidan om en stund.')}</p> : null}

                      {company.status_reason ? (
                        <p className="mt-4 break-words rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                          Senaste anledning: {company.status_reason}
                        </p>
                      ) : null}

                      {hasOperationalBlockers || company.deleteBlockers.length > 0 ? (
                        <div className="mt-4 rounded-2xl border border-orange-200 bg-orange-50 p-4">
                          <h4 className="text-sm font-semibold text-orange-950">Blockerare</h4>
                          <ul className="mt-2 space-y-1 text-sm text-orange-800">
                            {company.missingEdielProfile ? <li>Saknar aktiv Ediel-aktörsprofil.</li> : null}
                            {(company.blockedBillingUnderlays ?? 0) > 0 ? <li>{company.blockedBillingUnderlays} faktureringsunderlag kräver kontroll.</li> : null}
                            {company.deleteBlockers.length > 0 ? <li>{company.deleteBlockers.map((blocker) => `${blocker.label}: ${blocker.count}`).join(' · ')}</li> : null}
                          </ul>
                        </div>
                      ) : null}

                      <div className="mt-5 flex flex-wrap gap-2">
                        <Link href={`/admin/companies/${company.id}`} className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                          Översikt & statistik
                        </Link>
                        <Link href={`/admin/contracts?company_id=${company.id}`} className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                          Avtalsprodukter
                        </Link>
                        <Link href={`/admin/companies/${company.id}/users`} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                          Användare
                        </Link>
                        <Link href="/admin/platform/ediel/routes" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                          Meddelandevägar
                        </Link>
                        <Link href="/admin/audit" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                          Ändringshistorik
                        </Link>
                      </div>

                      <details className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                        <summary className="cursor-pointer text-sm font-semibold text-slate-900">Ändra bolagets status</summary>
                        {terminal ? (
                          <p className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold text-slate-700">
                            Bolaget är stängt och kan inte ändras.
                          </p>
                        ) : (
                          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            <GovernanceActionForm companyId={company.id} expectedVersion={company.lifecycle_state_version} currentStatus={company.status} status="paused" label="Pausa tillfälligt" reasonPlaceholder="Anledning till paus" />
                            <GovernanceActionForm companyId={company.id} expectedVersion={company.lifecycle_state_version} currentStatus={company.status} status="active" label="Återaktivera" reasonPlaceholder="Anledning, valfritt" />
                            <GovernanceActionForm companyId={company.id} expectedVersion={company.lifecycle_state_version} currentStatus={company.status} status="suspended" label="Stäng av" reasonPlaceholder="Anledning till avstängning" danger />
                            <GovernanceActionForm companyId={company.id} expectedVersion={company.lifecycle_state_version} currentStatus={company.status} status="closed" label="Stäng permanent" reasonPlaceholder="Obligatorisk stängningsorsak" danger />
                            <GovernanceActionForm companyId={company.id} expectedVersion={company.lifecycle_state_version} currentStatus={company.status} status="archived" label="Arkivera" reasonPlaceholder="Anledning till arkivering" />
                            {canRequestDeletion ? (
                              <form action={requestCompanyDeletionFormAction} className="grid gap-2 rounded-2xl border border-orange-200 bg-orange-50 p-3">
                                <input type="hidden" name="company_id" value={company.id} />
                                <input aria-label="Anledning" name="reason" required placeholder="Anledning" className="min-w-0 rounded-xl border border-orange-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-orange-500" />
                                <button className="rounded-xl border border-orange-200 bg-white px-3 py-2 text-xs font-semibold text-orange-800 hover:bg-orange-100">Begär radering</button>
                              </form>
                            ) : null}
                            {canDeleteTestOnly ? (
                              <form action={deleteTestCompanyFormAction} className="grid gap-2 rounded-2xl border border-red-200 bg-red-50 p-3">
                                <input type="hidden" name="company_id" value={company.id} />
                                <input type="hidden" name="test_mark" value={mark} />
                                <input type="hidden" name="expected_version" value={company.lifecycle_state_version} />
                                <input aria-label="Varför ska testbolaget stängas?" name="reason" required placeholder="Varför ska testbolaget stängas?" className="min-w-0 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-red-500" />
                                <button className="rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100">Stäng felregistrerat testbolag</button>
                              </form>
                            ) : company.deleteBlockers.length > 0 ? (
                              <div className="rounded-2xl border border-slate-200 bg-white p-3 text-xs font-semibold leading-5 text-slate-700">
                                Bolaget har historik och kan inte stängas som en felregistrering.
                              </div>
                            ) : null}
                          </div>
                        )}
                      </details>
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
