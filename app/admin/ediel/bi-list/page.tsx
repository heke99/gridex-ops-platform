import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import BiForm from './BiForm'

export const dynamic = 'force-dynamic'

export default async function BiPage() {
  const allOf = ['communication.read', 'customers.read']
  const context = await requireAdminPageAccess({ allOf })
  return <section className="mx-auto max-w-5xl space-y-5 p-6 text-slate-900">
    <Link className="underline" href="/admin/ediel/ai-list">Till AI- och BI-listor</Link>
    <h1 className="text-2xl font-semibold">Nätområde per dag för BI-listor</h1>
    {!context.companyId || !allOf.every(p => context.permissions.includes(p))
      ? <p>Välj ett bolag där du får läsa kommunikation och kunder.</p>
      : <BiForm key={context.companyId} company={context.companyId} today={currentStockholmCalendarDate()} />}
  </section>
}
