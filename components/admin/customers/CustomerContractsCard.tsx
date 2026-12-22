import CustomerContractsCardBase from './contracts/CustomerContractsCard'
import SignedAgreementUploadPanel from './contracts/SignedAgreementUploadPanel'

// Plan §11 (phase 1): the contracts tab also lets staff who may register
// customer contracts (CUSTOMER_CONTRACT_REGISTRATION_REQUIREMENT) register an already signed PDF for an existing unsigned contract. The panel
// is composed here so the contract card itself stays unchanged.
export default function CustomerContractsCard({ canRegister = false, ...props }: Parameters<typeof CustomerContractsCardBase>[0] & { canRegister?: boolean }) {
  return (
    <>
      <CustomerContractsCardBase {...props} />
      {canRegister && props.companyId ? (
        <SignedAgreementUploadPanel customerId={props.customerId} companyId={props.companyId} />
      ) : null}
    </>
  )
}
