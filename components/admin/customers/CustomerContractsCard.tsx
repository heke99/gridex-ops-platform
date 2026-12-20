import CustomerContractsCardBase from './contracts/CustomerContractsCard'
import SignedAgreementUploadPanel from './contracts/SignedAgreementUploadPanel'

// Plan §11 (phase 1): the contracts tab also lets staff with contracts.write
// register an already signed PDF for an existing unsigned contract. The panel
// is composed here so the contract card itself stays unchanged.
export default function CustomerContractsCard(props: Parameters<typeof CustomerContractsCardBase>[0]) {
  return (
    <>
      <CustomerContractsCardBase {...props} />
      {props.canEdit && props.companyId ? (
        <SignedAgreementUploadPanel customerId={props.customerId} companyId={props.companyId} />
      ) : null}
    </>
  )
}
