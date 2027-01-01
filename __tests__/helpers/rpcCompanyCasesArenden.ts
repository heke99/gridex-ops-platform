// Bolagsprovet av sidan Ärendens läsfunktion (__tests__/r4456-rpc-company-isolation.test.ts).
// Kopplas in i CASES i rpcCompanyCases.ts: ...ARENDEN_CASES
export const ARENDEN_CASES = {
  // Id avser den publicerade registerfilen, som är gemensam för alla bolag.
  ediel_grid_owner_send_approve_v1: { args: () => ({ p_plan_id: '8f3b6a52-0d5e-4c1f-9b57-2a6f0c9d1e44' }) },
  gridex_case_overview_v1: {
    args: () => ({
      p_sources: ['customer_operation_tasks', 'customer_info_requests', 'grid_owner_data_requests', 'grid_owner_information_requests', 'supplier_switch_requests',
        'customer_cases', 'ediel_inbound_cases', 'customer_operation_events', 'customer_operation_jobs', 'outbound_requests'],
      p_filter: { tab: 'atgard' }, p_extra: [], p_limit: 50, p_offset: 0,
    }),
  },
  gridex_customer_metering_days_v1: { args: () => ({}) },
}
