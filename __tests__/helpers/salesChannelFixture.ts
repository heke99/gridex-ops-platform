/** Signing page and staff tests about something else: a link without a registered sales channel. */
export const salesChannelStoreMock = () => ({
  loadSigningSalesChannel: async () => ({ status: 'none' as const }),
  acknowledgeSigningSalesChannel: async () => ({ ok: true as const }),
  registerSalesChannelFromForm: async () => ({ sales_channel: 'company_premises', customer_kind: 'consumer', call_at: null }),
  loadSigningLinkSalesChannel: async () => ({ sales_channel: 'company_premises', customer_kind: 'consumer', call_at: null }),
  loadContractSalesChannels: async () => new Map(),
  contractsMissingSalesChannel: async () => [],
  salesChannelCustomerKind: () => 'consumer',
  salesChannelFormProblem: async () => null,
  facilityIdKnownOrPoaCovers: async () => true,
  readSalesChannelCustomerKind: async () => 'consumer',
})
