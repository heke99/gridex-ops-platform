import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getVerifiedAuthUser } from '@/lib/auth/currentUser'
import { logoutAction } from '@/lib/auth/logoutAction'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'Ingen behörighet' }

// H30/B10: the one place a refused staff page sends a signed-in user. It lives outside
// /admin on purpose: the admin layout runs the staff guard, and an identity that may not
// use the staff UI at all (a technical integration account) would be sent here in a loop.
// It reads nothing but the signed-in user and shows no tenant data.
export default async function NoAccessPage() {
  const user = await getVerifiedAuthUser()
  if (!user) redirect('/login')

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-16 text-slate-900">
      <section className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 shadow-sm" aria-labelledby="no-access-title">
        <h1 id="no-access-title" className="text-2xl font-semibold">Du har inte behörighet till sidan</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Din roll ger inte tillgång till den sida du försökte öppna. Behöver du den i ditt arbete, be bolagets ansvarige
          att ge dig en roll som har den.
        </p>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Konton för tekniska kopplingar används bara via kopplingen och kan inte logga in i personalens arbetsyta.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/admin" className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">
            Till översikten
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
