import { listCustomerContractsByCustomerId } from '@/lib/customer-contracts/db'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import { todayInStockholm } from '@/lib/customer-contracts/signingMethod'
import { contractQuarterHourPriceConsentRequirement } from '@/lib/customer-legal/dynamicPriceConsent'
import UploadSignedAgreementForm, { type UnsignedContractOption } from './UploadSignedAgreementForm'

// Plan §11 (phase 1): the customer card's place to register an already signed
// PDF for an existing unsigned contract (typically a manually registered
// customer who signed on paper). Only the customer's own contracts in the
// customer's company are listed; the action checks everything again.

const UPLOADABLE_STATUSES = new Set<string>(['draft', 'pending_signature', 'signature_failed'])

const STATUS_LABELS: Record<string, string> = {
  draft: 'Utkast',
  pending_signature: 'Väntar på signering',
  signature_failed: 'Signeringen misslyckades',
}

export function unsignedContractsForUpload(
  contracts: readonly CustomerContractRow[],
  scope: { companyId: string; customerId: string },
): CustomerContractRow[] {
  return contracts.filter((contract) =>
    contract.company_id === scope.companyId
    && contract.customer_id === scope.customerId
    && !contract.signed_at
    && UPLOADABLE_STATUSES.has(String(contract.status)))
}

function contractLabel(contract: CustomerContractRow): string {
  const created = contract.created_at
    ? new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeZone: 'Europe/Stockholm' }).format(new Date(contract.created_at))
    : null
  return [contract.contract_name || 'Elavtal', STATUS_LABELS[String(contract.status)] ?? String(contract.status), created ? `skapat ${created}` : null]
    .filter(Boolean)
    .join(' · ')
}

async function consentRequired(companyId: string, contract: CustomerContractRow): Promise<boolean> {
  try {
    return (await contractQuarterHourPriceConsentRequirement(companyId, contract)).required
  } catch {
    // Display only: when the rule cannot be read the box is shown; the server
    // decides whether the confirmation is needed.
    return true
  }
}

export default async function SignedAgreementUploadPanel({
  customerId,
  companyId,
}: {
  customerId: string
  companyId: string
}) {
  const unsigned = unsignedContractsForUpload(
    await listCustomerContractsByCustomerId(customerId, { companyId }),
    { companyId, customerId },
  )
  const options: UnsignedContractOption[] = await Promise.all(
    unsigned.map(async (contract) => ({
      id: contract.id,
      label: contractLabel(contract),
      consentRequired: await consentRequired(companyId, contract),
    })),
  )

  return (
    <section aria-labelledby="signed-agreement-upload-heading" className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 px-6 py-5">
        <h2 id="signed-agreement-upload-heading" className="text-lg font-semibold text-slate-900">
          Registrera signerat avtal
        </h2>
        <p className="mt-1 text-sm text-slate-700">
          Har kunden redan signerat ett befintligt avtal, till exempel på papper? Ladda upp den signerade PDF-filen här. Avtalet blir då signerat och nästa steg, som leverantörsbytet, kan fortsätta.
        </p>
      </div>
      <div className="px-6 py-5">
        <UploadSignedAgreementForm customerId={customerId} contracts={options} today={todayInStockholm()} />
      </div>
    </section>
  )
}
