import Link from 'next/link'
import PoaSigningLinkPanel from '@/components/admin/customers/PoaSigningLinkPanel'
import { requireAdminPageAccess } from '@/lib/admin/guards'

export const dynamic = 'force-dynamic'

/** Separate fullmakt signing link for a customer (owner decisions D4, D7).
 * The customer layout guard and the panel's own permission check apply. */
export default async function CustomerPoaSigningLinkPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPageAccess({ allOf: ['poa.write', 'customers.read'] })
  const { id } = await params
  return (
    <main className="mx-auto max-w-5xl p-6">
      <Link href={`/admin/customers/${id}?tab=legal-readiness`} className="text-sm font-semibold text-emerald-800 hover:underline">
        ← Tillbaka till kundkortet
      </Link>
      <PoaSigningLinkPanel customerId={id} />
    </main>
  )
}
