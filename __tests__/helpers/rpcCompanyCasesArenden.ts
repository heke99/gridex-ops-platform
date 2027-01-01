// Bolagsprovet av sidan Ärendens läsfunktion (__tests__/r4456-rpc-company-isolation.test.ts).
// Kopplas in i CASES i rpcCompanyCases.ts: ...ARENDEN_CASES
export const ARENDEN_CASES = {
  gridex_case_overview_v1: {
    args: () => ({
      p_sources: ['customer_operation_tasks', 'customer_info_requests', 'grid_owner_data_requests', 'grid_owner_information_requests', 'supplier_switch_requests',
        'customer_cases', 'ediel_inbound_cases', 'customer_operation_events', 'customer_operation_jobs', 'outbound_requests'],
      p_filter: { tab: 'atgard' }, p_extra: [], p_limit: 50, p_offset: 0,
    }),
  },
  gridex_customer_metering_days_v1: { args: () => ({}) },
}
