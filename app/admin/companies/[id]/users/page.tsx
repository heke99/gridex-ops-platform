import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { companyActionAdvice } from '@/lib/admin/operatorReadAdvice'
import Link from 'next/link'
import { randomUUID } from 'node:crypto'
import { redirect } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import ExternalStaffEnrollmentForm from '@/components/admin/companies/ExternalStaffEnrollmentForm'
import { externalStaffEnrollmentAdmin } from '@/lib/auth/externalStaffEnrollmentAdmin'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  getCompanyById,
  getCompanyStatusCopy,
  listCompanyUsersForGovernance,
  normalizeCompanyStatus,
  type CompanyOperationalStatus,
} from '@/lib/tenant/governance'
import {
  inviteCompanyUserAction,
  removeUserFromCompanyAction,
  setCompanyUserRoleAction,
  reactivateCompanyUserAction,
} from '../../actions'
import { formatStatusLabel } from '@/lib/ui/format'

export const dynamic = 'force-dynamic'

const emptyActionState = { ok: false, message: '' }

type ActionSearchParams = Record<string, string | string[] | undefined>

function firstSearchValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function buildCompanyUsersActionRedirect(companyId: string, result: { ok: boolean; message: string }) {
  const key = result.ok ? 'success' : 'error'
  const message = result.message || (result.ok ? 'Åtgärden sparades.' : 'Åtgärden misslyckades.')
  return `/admin/companies/${companyId}/users?${key}=${encodeURIComponent(message)}`
}

async function inviteCompanyUserFormAction(formData: FormData) {
  'use server'
  const companyId = String(formData.get('company_id') ?? '')
  const result = await inviteCompanyUserAction(emptyActionState, formData)
  redirect(buildCompanyUsersActionRedirect(companyId, result))
}

async function removeUserFromCompanyFormAction(formData: FormData) {
  'use server'
  const companyId = String(formData.get('company_id') ?? '')
  const result = await removeUserFromCompanyAction(emptyActionState, formData)
  redirect(buildCompanyUsersActionRedirect(companyId, result))
}

async function setCompanyUserRoleFormAction(formData: FormData) {
  'use server'
  const companyId = String(formData.get('company_id') ?? '')
  const result = await setCompanyUserRoleAction(emptyActionState, formData)
  redirect(buildCompanyUsersActionRedirect(companyId, result))
}

async function reactivateCompanyUserFormAction(formData: FormData) {
  'use server'
  const companyId = String(formData.get('company_id') ?? '')
  const result = await reactivateCompanyUserAction(emptyActionState, formData)
  redirect(buildCompanyUsersActionRedirect(companyId, result))
}

function ActionBanner({ success, error }: { success?: string; error?: string }) {
  if (!success && !error) return null

  const isSuccess = Boolean(success)
  return (
    <div
      className={
        isSuccess
          ? 'rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800'
          : 'rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800'
      }
    >
      {success ?? companyActionAdvice(error)}
    </div>
  )
}

function formatDate(value: string | null | undefined) {
  if (!value) return '–'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatSwedishTime(date)
}

function membershipStatusTone(status: string) {
  if (status === 'active') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (status === 'disabled' || status === 'locked_security') return 'border-red-200 bg-red-50 text-red-800'
  if (status === 'removed_from_company' || status === 'removed') return 'border-slate-200 bg-slate-50 text-slate-700'
  if (status === 'invited' || status === 'pending') return 'border-sky-200 bg-sky-50 text-sky-800'
  return 'border-amber-200 bg-amber-50 text-amber-800'
}


function authStatusCopy(status: 'auth_ok' | 'missing_auth_user' | 'auth_lookup_failed') {
  if (status === 'auth_ok') return { label: 'Konto verifierat', tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' }
  if (status === 'missing_auth_user') return { label: 'Inloggningskonto saknas', tone: 'border-red-200 bg-red-50 text-red-800' }
  return { label: 'Kontot kunde inte verifieras', tone: 'border-amber-200 bg-amber-50 text-amber-800' }
}

function StatusBadge({ status }: { status: CompanyOperationalStatus }) {
  const copy = getCompanyStatusCopy(status)
  return <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${copy.tone}`}>{copy.label}</span>
}

async function getInvitationAvailability(companyId: string) {
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase
      .from('companies')
      .select('id,status,is_active')
      .eq('id', companyId)
      .retry(false)
      .maybeSingle()

    if (error || data?.id !== companyId || typeof data.status !== 'string' || typeof data.is_active !== 'boolean') {
      return 'unknown'
    }

    return data.is_active && (data.status === 'active' || data.status === 'onboarding') ? 'available' : 'blocked'
  } catch {
    return 'unknown'
  }
}

export default async function CompanyUsersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<ActionSearchParams>
}) {
  const admin = await requirePlatformAdminAccess()
  const { id } = await params
  const resolvedSearchParams = searchParams ? await searchParams : {}
  const actionSuccess = firstSearchValue(resolvedSearchParams.success)
  const actionError = firstSearchValue(resolvedSearchParams.error)
  const company = await getCompanyById(id)

  if (!company) {
    return (
      <div className="space-y-5 p-6">
        <Link href="/admin/companies" className="text-sm font-semibold text-emerald-800 hover:text-emerald-900">
          Tillbaka till bolag
        </Link>
        <div className="rounded-3xl border border-red-200 bg-red-50 p-6 text-red-800">Bolaget hittades inte.</div>
      </div>
    )
  }

  const invitationAvailabilityPromise = getInvitationAvailability(company.id)

  // A failed connection read is not a verified empty list (OPS-1711-80).
  const externalStaffClientsResult = await externalStaffEnrollmentAdmin.listClients(company.id)
    .then((clients) => ({ clients, failed: false }))
    .catch(() => ({ clients: [], failed: true }))
  const usersResult = await listCompanyUsersForGovernance(company.id)
    .then((rows) => ({ rows, error: null as string | null }))
    .catch(() => ({
      rows: [],
      error: 'Läs in sidan på nytt. Kontrollera din behörighet om listan fortfarande saknas.',
    }))
  const users = usersResult.rows
  const usersLoadError = usersResult.error
  // Counts are unknown, not zero, when the member list could not be read (OPS-1711-80).
  const countOrUnknown = (count: number) => (usersLoadError ? 'Okänt' : String(count))
  const activeUsers = countOrUnknown(users.filter((user) => user.status === 'active').length)
  const disabledUsers = countOrUnknown(users.filter((user) => user.status !== 'active').length)
  const missingAuthUsers = countOrUnknown(users.filter((user) => user.authStatus === 'missing_auth_user').length)
  const reloadHref = `/admin/companies/${company.id}/users`
  const invitationAvailability = await invitationAvailabilityPromise

  return (
    <div className="min-h-screen">
      <AdminHeader
        title={`Användare · ${company.name}`}
        subtitle="Hantera bolagets användare utan att radera historik. Borttagning från bolag är en avkoppling, inte en hård delete."
        userEmail={admin.email}
      />

      <div className="space-y-5 p-6">
        <ActionBanner success={actionSuccess} error={actionError} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/admin/companies" className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Tillbaka till bolag
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={normalizeCompanyStatus(company.status)} />
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
              {company.org_number ?? 'Orgnummer saknas'}
            </span>
          </div>
        </div>

        <section className="grid gap-4 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-medium text-slate-700">Aktiva användare</p>
            <p className="mt-1 text-2xl font-semibold text-slate-950">{activeUsers}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-medium text-slate-700">Inaktiva/avkopplade</p>
            <p className="mt-1 text-2xl font-semibold text-slate-950">{disabledUsers}</p>
          </div>
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
            <p className="text-sm font-medium text-red-700">Saknar inloggningskonto</p>
            <p className="mt-1 text-2xl font-semibold text-red-950">{missingAuthUsers}</p>
            <p className="mt-1 text-xs leading-5 text-red-800">Dessa kan inte logga in förrän ett inloggningskonto finns.</p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
            <p className="text-sm font-medium text-amber-700">Historik bevaras</p>
            <p className="mt-2 text-sm leading-6 text-amber-800">
              Kunder, avtal, mätvärden och ändringshistorik finns kvar när du inaktiverar en användare.
            </p>
          </div>
        </section>


        {usersLoadError ? (
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            <p className="font-semibold">{adminProblem('GX-COMPANIES-RECORD-USERS-01', 'Användarlistan kunde inte läsas från databasen.')}</p>
            <p className="mt-1">Du kan fortfarande kontrollera bolaget. Be en administratör kontrollera användarnas roller och kopplingar till bolaget.</p>
            <p className="mt-2 font-mono text-xs">{usersLoadError}</p>
            <Link href={reloadHref} className="mt-2 inline-block font-semibold underline">Läs in igen</Link>
          </div>
        ) : null}

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Personalportal · första administratören</h2>
          <p className="mt-1 text-sm text-slate-700">Bjud in bolagets första administratör till deras egen personalportal och inloggning. Därefter hanterar bolaget sin personal via personalportalen.</p>
          {externalStaffClientsResult.failed ? (
            <div role="alert" className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>{adminProblem('GX-COMPANIES-RECORD-USERS-02', 'Personalportalens anslutningar kunde inte läsas just nu. Det betyder inte att bolaget saknar anslutning; registrera ingen ny anslutning innan listan har lästs.')}</p>
              <Link href={reloadHref} className="mt-2 inline-block font-semibold underline">Läs in igen</Link>
            </div>
          ) : (
            <ExternalStaffEnrollmentForm companyId={company.id} clients={externalStaffClientsResult.clients} idempotencyKey={randomUUID()} />
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Bjud in användare till bolaget</h2>
          {invitationAvailability === 'available' ? (
            <>
              <p className="mt-1 text-sm text-slate-700">Inbjudan skickas med bolagets varumärke, avsändare och supportuppgifter när e-postmiljön är konfigurerad.</p>
              <form action={inviteCompanyUserFormAction} className="mt-4 grid gap-3 lg:grid-cols-[1fr_1fr_180px_180px_140px]">
                <input type="hidden" name="company_id" value={company.id} />
                <input name="email" aria-label="E-post för inbjudan" type="email" required placeholder="namn@bolag.se" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                <input name="full_name" aria-label="Namn för inbjudan" placeholder="Namn" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm" />
                <select name="membership_role" aria-label="Bolagsroll för inbjudan" defaultValue="admin" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm">
                  <option value="owner">Ägare</option>
                  <option value="admin">Administratör</option>
                  <option value="operations">Drift</option>
                  <option value="support">Kundnära drift</option>
                  <option value="viewer">Läsroll</option>
                </select>
                <select name="role_key" aria-label="Systemroll för inbjudan" defaultValue="company_admin" className="rounded-2xl border border-slate-300 px-4 py-3 text-sm">
                  <option value="company_admin">Bolagsansvarig</option>
                  <option value="operations_manager">Driftchef</option>
                  <option value="operations_agent">Handläggare drift</option>
                  <option value="customer_service_agent">Kundtjänst</option>
                  <option value="finance_readonly">Ekonomi (läsa)</option>
                  <option value="executive_readonly">Ledning (läsa)</option>
                </select>
                <button className="rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
                  Lägg till
                </button>
              </form>
            </>
          ) : invitationAvailability === 'blocked' ? (
            <p className="mt-2 text-sm text-slate-700">
              Nya inbjudningar är blockerade medan bolaget inte är i drift.
            </p>
          ) : (
            <div className="mt-2 text-sm text-amber-900">
              <p>Bolagets status för inbjudningar kunde inte kontrolleras.</p>
              <Link href={reloadHref} className="mt-2 inline-block font-semibold underline">Läs in igen</Link>
            </div>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-semibold text-slate-950">Bolagets användare</h2>
            <p className="mt-1 text-sm text-slate-700">
              {usersLoadError ? 'Antalet kopplingar är okänt eftersom listan inte kunde läsas.' : `${users.length} kopplingar till detta bolag.`}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr className="border-b border-slate-200">
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Användare</th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Bolagsroll</th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Status</th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Inloggning</th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Senast</th>
                  <th className="px-6 py-4 text-left font-semibold text-slate-700">Åtgärder</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.membershipId} className="border-b border-slate-100 align-top">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-950">{user.fullName ?? user.email ?? 'Användare'}</p>
                      <p className="mt-0.5 text-xs text-slate-700">{user.email ?? user.invitedEmail ?? 'E-post saknas'}</p>
                      <details className="mt-1 text-[11px] text-slate-500">
                        <summary className="cursor-pointer select-none font-medium text-slate-500 hover:text-slate-700">Tekniska ID</summary>
                        <p className="mt-1 break-all">Konto-id: {user.userId}</p>
                        <p className="break-all">Koppling-ID: {user.membershipId}</p>
                      </details>
                    </td>
                    <td className="px-5 py-3 text-slate-700">{({ owner: 'Ägare', admin: 'Administratör', operations: 'Drift', support: 'Kundnära drift', viewer: 'Läsroll' } as Record<string, string>)[user.membershipRole] ?? 'Kontrollera rollen'}</td>
                    <td className="px-5 py-3">
                      <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${membershipStatusTone(user.status)}`}>
                        {formatStatusLabel(user.status)}
                      </span>
                      {user.userStatus && user.userStatus !== 'active' ? (
                        <p className="mt-1 text-xs text-red-700">Kontostatus: {user.userStatus === 'removed_from_company' ? 'Borttagen från bolaget' : user.userStatus === 'disabled' ? 'Avstängd' : 'Behöver granskas'}</p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3">
                      {(() => {
                        const auth = authStatusCopy(user.authStatus)
                        return <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${auth.tone}`}>{auth.label}</span>
                      })()}
                      {user.authStatus !== 'auth_ok' ? (
                        <p className="mt-1 max-w-[190px] text-xs leading-5 text-red-700">Kontrollera inloggningskontot innan du ändrar åtkomsten.</p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-xs leading-5 text-slate-700">
                      <p>Inbjuden: {formatDate(user.invitedAt)}</p>
                      <p>Accepterad: {formatDate(user.acceptedAt)}</p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="min-w-[420px] space-y-2">
                        <form action={setCompanyUserRoleFormAction} className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-2">
                          <input type="hidden" name="company_id" value={company.id} />
                          <input type="hidden" name="user_id" value={user.userId} />
                          <select name="membership_role" aria-label={`Bolagsroll för ${user.email || user.invitedEmail || user.fullName || user.userId}`} defaultValue={user.membershipRole} className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs">
                            <option value="owner">Ägare</option>
                            <option value="admin">Administratör</option>
                            <option value="operations">Drift</option>
                            <option value="support">Kundnära drift</option>
                            <option value="viewer">Läsroll</option>
                          </select>
                          <select name="role_key" aria-label={`Systemroll för ${user.email || user.invitedEmail || user.fullName || user.userId}`} defaultValue={user.roleKey ?? 'company_admin'} className="min-w-[150px] rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs">
                            <option value="company_admin">Bolagsansvarig</option>
                            <option value="operations_manager">Driftchef</option>
                            <option value="operations_agent">Handläggare drift</option>
                            <option value="customer_service_agent">Kundtjänst</option>
                            <option value="finance_readonly">Ekonomi (läsa)</option>
                            <option value="executive_readonly">Ledning (läsa)</option>
                          </select>
                          <button className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800">
                            Spara
                          </button>
                        </form>

                        {user.status === 'disabled' && user.membershipRole !== 'owner' ? (
                          <form action={reactivateCompanyUserFormAction}>
                            <input type="hidden" name="company_id" value={company.id} />
                            <input type="hidden" name="user_id" value={user.userId} />
                            <button className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">Återaktivera personal</button>
                          </form>
                        ) : null}
                        <details className="rounded-2xl border border-red-100 bg-red-50/60 p-2 text-xs">
                          <summary className="cursor-pointer select-none font-semibold text-red-800">Stäng av personal</summary>
                          <form action={removeUserFromCompanyFormAction} className="mt-2 flex flex-wrap items-center gap-2">
                            <input type="hidden" name="company_id" value={company.id} />
                            <input type="hidden" name="user_id" value={user.userId} />
                            <input aria-label="Anledning" name="reason" required placeholder="Anledning" className="min-w-[190px] rounded-xl border border-red-200 bg-white px-3 py-2 text-xs" />
                            <button className="rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100">
                              Bekräfta
                            </button>
                          </form>
                        </details>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}
