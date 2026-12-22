import type { AgreementPoaField } from '@/lib/customer-contracts/agreementPowerOfAttorneyForm'
import type { PoaValidityField } from '@/lib/customers/poaValidity'
import type { SalesChannelField } from '@/lib/customer-contracts/salesChannel'

export type IntakeField =
  | SalesChannelField
  | AgreementPoaField
  | PoaValidityField
  | 'customerType'
  | 'intakeFlowType'
  | 'firstName'
  | 'lastName'
  | 'companyName'
  | 'contactTitle'
  | 'email'
  | 'phone'
  | 'personalNumber'
  | 'orgNumber'
  | 'apartmentNumber'
  | 'siteName'
  | 'facilityId'
  | 'meterPointId'
  | 'siteType'
  | 'gridOwnerId'
  | 'newGridOwnerName'
  | 'newGridOwnerOrgNumber'
  | 'newGridOwnerEdielId'
  | 'newGridOwnerEmail'
  | 'newGridOwnerPhone'
  | 'priceAreaCode'
  | 'moveInDate'
  | 'annualConsumptionKwh'
  | 'currentSupplierId'
  | 'currentSupplierName'
  | 'currentSupplierOrgNumber'
  | 'currentSupplierUnknown'
  | 'newCurrentSupplierName'
  | 'newCurrentSupplierOrgNumber'
  | 'newCurrentSupplierEdielId'
  | 'newCurrentSupplierSwitchingEmail'
  | 'newCurrentSupplierContractEmail'
  | 'newCurrentSupplierCustomerServiceEmail'
  | 'newCurrentSupplierPhone'
  | 'street'
  | 'postalCode'
  | 'city'
  | 'careOf'
  | 'country'
  | 'movedFromStreet'
  | 'movedFromPostalCode'
  | 'movedFromCity'
  | 'movedFromSupplierName'
  | 'contractOfferId'
  | 'contractStartDate'
  | 'contractStatus'
  | 'contractSigningMethod'
  | 'contractSignedDate'
  | 'signedAgreementFile'
  | 'dynamicPriceConsent'
  | 'overrideReason'
  | 'contractTypeOverride'
  | 'fixedPriceOrePerKwh'
  | 'spotMarkupOrePerKwh'
  | 'variableFeeOrePerKwh'
  | 'monthlyFeeSek'
  | 'invoiceFeeSek'
  | 'startFeeSek'
  | 'adminFeeSek'
  | 'breakFeeSek'
  | 'greenFeeMode'
  | 'greenFeeValue'
  | 'bindingMonths'
  | 'noticeMonths'
  | 'gridAreaCode'
  | 'authorizationValidFrom'
  | 'authorizationValidTo'
  | 'expectedStartDate'
  | 'confirmedStartDate'
  | 'actualStartDate'
  | 'startDateSource'
  | 'optionalFeeLines'
  | 'signedPowerOfAttorneyCoverage'
  | 'signedPowerOfAttorneySignerName'
  | 'signedPowerOfAttorneySignedDate'
  | 'consolidatedInvoice'
  | 'invoiceDeliveryMethod'
  | 'billingLevel'
  | 'billingAddressSameAsSite'
  | 'billingCountry'
  | 'billingCity'
  | 'billingPostalCode'
  | 'billingStreet'
  | 'invoiceReference'
  | 'invoiceEmail'
  | 'invoiceRecipient'
  | 'duplicateOverrideReason'
  | 'existingCustomerId'
  | 'duplicateResolution'
  | 'postCreateAction'
  | 'postCreateRequestTarget'

export type IntakeFieldErrors = Partial<Record<IntakeField, string>>

export type IntakeFormValues = Partial<Record<IntakeField, string>>

export type IntakeActionState = {
  status: 'idle' | 'success' | 'error' | 'committed_review'
  message: string | null
  /** Heading of the error box: the kind of problem (see intakeErrorText.ts). */
  errorTitle?: string | null
  fieldErrors: IntakeFieldErrors
  values: IntakeFormValues
  createdCustomerId: string | null
  createdContractId?: string | null
  /** Outcome of the automatic signing-link send after a successful create. */
  signingLinkStatus?: 'sent' | 'queued' | 'needs_review' | 'skipped' | 'failed' | null
  signingLinkMessage?: string | null
  /** The supplier switch right after registration: what happens next or what stops it. */
  nextStepStatus?: 'ready' | 'waiting' | 'action_needed' | null
  nextStepMessages?: string[]
  signingLinkSkipReason?: 'not_pending' | 'no_email' | 'active_request_exists' | 'not_permitted' | 'contract_not_found' | null
  /** Staff choice for the created contract: send link, uploaded signed PDF or draft. */
  createdContractSigningMethod?: 'send_for_signing' | 'uploaded_signed' | 'draft' | null
  /** The fullmakt in an uploaded agreement: what was registered, and what staff must do before the switch can start. */
  agreementPoaMessage?: string | null
  agreementPoaProblem?: string | null
  correlationId?: string | null
  createdSiteId?: string | null
  createdMeteringPointId?: string | null
  createdGridOwnerId?: string | null
  createdPowerOfAttorneyId?: string | null
  createdCurrentSupplierName?: string | null
  postCreateAction?: 'open_customer' | 'request_data' | 'create_new'
  postCreateRequestTarget?: 'grid_owner' | 'current_supplier' | 'both'
  duplicateWarnings?: string[]
  duplicateReviewRequired?: boolean
}

export const initialIntakeActionState: IntakeActionState = {
  status: 'idle',
  message: null,
  fieldErrors: {},
  values: { country: 'SE', postCreateAction: 'open_customer', postCreateRequestTarget: 'both' },
  createdCustomerId: null,
  createdSiteId: null,
  createdMeteringPointId: null,
  createdGridOwnerId: null,
  createdPowerOfAttorneyId: null,
  createdCurrentSupplierName: null,
  postCreateAction: 'open_customer',
  postCreateRequestTarget: 'both',
  duplicateWarnings: [],
  duplicateReviewRequired: false,
}
export type CustomerImportPreviewRowStatus =
  | 'ready_to_create'
  | 'requires_review'
  | 'duplicate_warning'
  | 'missing_fields'
  | 'created'
  | 'rejected'
  | 'failed'

export type CustomerImportPreviewRow = {
  rowNumber: number
  label: string
  uniqueKey: string
  status: CustomerImportPreviewRowStatus
  confidence: number
  warnings: string[]
  missingFields: string[]
  uncertainFields: string[]
  duplicateWarnings: string[]
  payload: Record<string, string>
}

export type CustomerImportActionState = {
  status: 'idle' | 'success' | 'error'
  message: string | null
  totalRows: number
  createdRows: number
  failedRows: number
  reviewRows: number
  warnings: string[]
  rows: CustomerImportPreviewRow[]
}

export const initialCustomerImportActionState: CustomerImportActionState = {
  status: 'idle',
  message: null,
  totalRows: 0,
  createdRows: 0,
  failedRows: 0,
  reviewRows: 0,
  warnings: [],
  rows: [],
}
