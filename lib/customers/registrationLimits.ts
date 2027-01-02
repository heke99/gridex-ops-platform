import type { CreateCustomerGraphParams } from '@/app/admin/customers/actions.part-1'

type Limited = Pick<CreateCustomerGraphParams, 'contractOfferId' | 'contractTypeOverride' | 'overrideReason' | 'mixedIntervalResolution'
  | 'fixedPriceOrePerKwh' | 'spotMarkupOrePerKwh' | 'variableFeeOrePerKwh' | 'monthlyFeeSek' | 'invoiceFeeSek' | 'startFeeSek' | 'adminFeeSek'
  | 'breakFeeSek' | 'greenFeeMode' | 'greenFeeValue' | 'bindingMonths' | 'noticeMonths' | 'optionalFeeLines' | 'duplicateResolution'
  | 'contractSigningMethod' | 'signedAgreementFile'>

export const PRICE_LIST_ONLY = 'Du kan registrera kunden med ett avtal från prislistan. Eget pris eller egna villkor behöver läggas in av bolagets ägare eller en bolagsansvarig.'

/**
 * Den som bara har rätten att registrera nya kunder väljer avtal från prislistan utan avvikelser.
 * Formuläret visar inte fälten. Här stoppas de även när de skickas ändå.
 */
export function registrationLimitErrors(params: Limited): Record<string, string> {
  const errors: Record<string, string> = {}
  const terms = [params.contractTypeOverride, params.overrideReason, params.mixedIntervalResolution, params.fixedPriceOrePerKwh, params.spotMarkupOrePerKwh,
    params.variableFeeOrePerKwh, params.monthlyFeeSek, params.invoiceFeeSek, params.startFeeSek, params.adminFeeSek, params.breakFeeSek,
    params.greenFeeMode, params.greenFeeValue, params.bindingMonths, params.noticeMonths]
  if (terms.some(value => value !== null && value !== undefined && value !== '') || params.optionalFeeLines?.length) errors.contractOfferId = PRICE_LIST_ONLY
  if (params.duplicateResolution === 'update_existing') errors.duplicateResolution = 'Du kan registrera nya kunder men inte ändra en befintlig kund. Välj ett annat alternativ.'
  if (params.contractSigningMethod === 'uploaded_signed' || params.signedAgreementFile) errors.contractSigningMethod = 'Ett redan undertecknat avtal behöver läggas in av bolagets ägare eller en bolagsansvarig.'
  return errors
}
