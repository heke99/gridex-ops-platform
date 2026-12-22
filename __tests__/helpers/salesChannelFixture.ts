import type { SalesChannelRegistration } from '@/lib/customer-contracts/salesChannel'

/** What an uploaded agreement carries into the import. */
export const UPLOADED_SALE: SalesChannelRegistration = {
  sales_channel: 'company_premises', call_at: null, offer_sent_at: null, offer_sent_method: null, invalidity_notice_confirmed: false,
  information_form: null, withdrawal_information_confirmed: false, customer_signed_on: '2026-12-18', customer_signed_at: null,
}

/** Signing page and staff tests about something else: a link without a registered sales channel. */
export const salesChannelStoreMock = () => ({
  loadSigningSalesChannel: async () => ({ status: 'none' as const }),
  acknowledgeSigningSalesChannel: async () => ({ ok: true as const }),
  registerSalesChannelFromForm: async () => ({ sales_channel: 'company_premises', customer_kind: 'consumer', call_at: null }),
  readUploadedAgreementSalesChannel: async () => UPLOADED_SALE,
  loadSigningLinkSalesChannel: async () => ({ sales_channel: 'company_premises', customer_kind: 'consumer', call_at: null }),
  loadContractSalesChannels: async () => new Map(),
  contractsMissingSalesChannel: async () => [],
  salesChannelCustomerKind: () => 'consumer',
  salesChannelFormProblem: async () => null,
  facilityIdKnownOrPoaCovers: async () => true,
  readSalesChannelCustomerKind: async () => 'consumer',
})
