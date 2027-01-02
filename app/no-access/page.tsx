import { accountGuidance } from '@/lib/admin/accessRefusal'
import Link from 'next/link'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getVerifiedAuthUser } from '@/lib/auth/currentUser'
import { logoutAction } from '@/lib/auth/logoutAction'
import { ADMIN_SELECTED_COMPANY_COOKIE } from '@/lib/admin/navigationPreferences'
import { listOperationalCompaniesForUser } from '@/lib/tenant/scope'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'Ingen behörighet' }

/** The company switch the admin sidebar uses; the route re-checks the membership itself. */
function companySwitchHref(companyId: string): string {
  const params = new URLSearchParams({ mode: 'company_view', company_id: companyId, next: '/admin' })
  return `/admin/navigation-mode?${params.toString()}`
}

// H30/B10: the one place a refused staff page sends a signed-in user. It lives outside
// /admin on purpose: the admin layout runs the staff guard, and an identity that may not
// use the staff UI at all (a technical integration account) would be sent here in a loop.
// It reads only the signed-in user and that user's own memberships, and shows no tenant data.
// A user with several companies gets the company switch here, because a refused page never
// renders the sidebar that normally holds it.
export default async function NoAccessPage({ searchParams }: {
  searchParams?: Promise<{ konto?: string | string[] }>
} = {}) {
  const user = await getVerifiedAuthUser()
  if (!user) redirect('/login')

  const account = (await searchParams)?.konto
  const platformOnly = account === 'plattform' || account === 'superadmin'
  const memberships = platformOnly ? [] : await listOperationalCompaniesForUser(user.id).catch(() => [])
  // Only used to mark which of the user's own companies is selected now; never trusted for access.
  const selectedCompanyId = (await cookies()).get(ADMIN_SELECTED_COMPANY_COOKIE)?.value?.trim() || null

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-16 text-slate-900">
      <section className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 shadow-sm" aria-labelledby="no-access-title">
        <h1 id="no-access-title" className="text-2xl font-semibold">
          {platformOnly ? 'Sidan kräver ett plattformskonto' : 'Du har inte behörighet till sidan'}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          {accountGuidance(account)}
        </p>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          {platformOnly
            ? 'Ett bolagsbyte ger inte åtkomst. Logga ut och logga in med rätt konto eller gå tillbaka till översikten.'
            : 'Konton för tekniska kopplingar används bara via kopplingen och kan inte logga in i personalens arbetsyta.'}
        </p>
        {memberships.length > 1 ? (
          <nav className="mt-6" aria-labelledby="no-access-switch">
            <h2 id="no-access-switch" className="text-sm font-semibold text-slate-900">Arbeta i ett annat bolag</h2>
            <ul className="mt-2 space-y-2">
              {memberships.map((membership) => (
                <li key={membership.companyId}>
                  <a
                    href={companySwitchHref(membership.companyId)}
                    aria-current={membership.companyId === selectedCompanyId ? 'true' : undefined}
                    className="text-sm font-semibold text-emerald-700 underline"
                  >
                    {membership.companyName}
                  </a>
                  {membership.companyId === selectedCompanyId ? <span className="ml-2 text-xs text-slate-500">(valt nu)</span> : null}
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={account === 'personal' ? '/portal' : '/admin'} className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">
            {account === 'personal' ? 'Mina sidor' : 'Till översikten'}
          </Link>
          <form action={logoutAction}>
            <button type="submit" className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">
              Logga ut
            </button>
          </form>
        </div>
      </section>
    </main>
  )
}
