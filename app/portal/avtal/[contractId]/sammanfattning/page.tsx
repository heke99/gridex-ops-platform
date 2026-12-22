import Link from 'next/link'
import { AgreementSummarySection } from '@/components/customer-contracts/AgreementSummaryView'
import { loadAgreementSummary, type LoadedAgreementSummary } from '@/lib/customer-contracts/agreementSummaryData'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { isUuid } from '@/lib/validation/uuid'

// Ellagen 9 kap. 18 § andra stycket, EIFS 2024:2 3 kap. 8 §: the same summary as before signing,
// for the signed-in customer's own contract during the whole contract and after it.

export const dynamic = 'force-dynamic'

export default async function PortalAgreementSummaryPage({ params }: { params: Promise<{ contractId: string }> }) {
  const { contractId } = await params
  const context = await getCustomerPortalContext()
  let loaded: LoadedAgreementSummary | null | 'failed' = null
  try {
    if (context.companyId && isUuid(contractId)) {
      loaded = await loadAgreementSummary({ companyId: context.companyId, contractId, customerIds: context.customerIds })
    }
  } catch {
    loaded = 'failed'
  }
  const found = loaded !== null && loaded !== 'failed' ? loaded : null
  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">
          {found?.contractName ?? 'Ditt avtal'}
        </h1>
        {found?.contractNumber ? <p className="mt-3 text-sm text-slate-600">Avtalsnummer: {found.contractNumber}</p> : null}
        <Link href="/portal/avtal" className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4">Tillbaka till mina avtal</Link>
      </section>
      {found ? <AgreementSummarySection summary={found.summary} /> : (
        <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          {loaded === 'failed'
            ? 'Sammanfattningen kunde inte hämtas just nu. Ladda om sidan eller kontakta kundtjänst.'
            : 'Avtalet finns inte bland dina avtal. Gå tillbaka och välj ett avtal i listan.'}
        </p>
      )}
    </div>
  )
}
