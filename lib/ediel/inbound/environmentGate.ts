// Miljöspärr för inkommande Ediel (steg 8, del 1).
//
// Ett inkommande original vars rad har miljön 'test' får bara lagras och
// kvitteras. Det ger inga affärseffekter: inga skrivningar i metering_values,
// supplier_switch_requests, customers, customer_supply_periods, customer_sites,
// metering_points, outbound_requests, grid_owner_data_requests,
// billing_underlays eller motsvarande tabeller.
//
// Grinden fattas en gång i den inkommande processorn (S1) och sparas på det
// lagrade originalet (validation_report.inboundEnvironmentGate). Den kan bara
// ta bort effekter, aldrig ge dem: S2 läser markeringen och kvitterar enbart.
// En okänd miljö behandlas som test (stängt läge).

export const INBOUND_ENVIRONMENT_GATE_KEY = 'inboundEnvironmentGate' as const
export const TEST_ENVIRONMENT_STORE_AND_ACKNOWLEDGE_ONLY = 'test_environment_store_and_acknowledge_only' as const
export const TEST_ENVIRONMENT_MATCH_STATUS = 'test_environment_stored' as const

export type InboundEnvironmentGate = Readonly<{
  businessEffects: 'suppressed'
  reason: typeof TEST_ENVIRONMENT_STORE_AND_ACKNOWLEDGE_ONLY
  environment: 'test' | 'unknown'
}>

export type InboundEnvironmentGateOptions = {
  /**
   * Programmatic opt-in for the native proof harness that drives the full
   * business chain with test-environment fixtures. No route, cron or admin
   * action passes it; the deployed default is always the closed gate.
   */
  allowTestEnvironmentBusinessEffects?: boolean
}

/** The single decision: null means business effects are permitted. */
export function decideInboundEnvironmentGate(
  environment: string | null | undefined,
  options: InboundEnvironmentGateOptions = {},
): InboundEnvironmentGate | null {
  if (environment === 'production') return null
  if (environment === 'test' && options.allowTestEnvironmentBusinessEffects === true) return null
  return Object.freeze({
    businessEffects: 'suppressed',
    reason: TEST_ENVIRONMENT_STORE_AND_ACKNOWLEDGE_ONLY,
    environment: environment === 'test' ? 'test' : 'unknown',
  })
}

/** Test markings of the rows a Test Center import would write business rows for. */
export type TestMarkedScope = Readonly<{
  /** companies.operating_environment */
  companyOperatingEnvironment: string | null | undefined
  customerIsTestData: boolean | null | undefined
  /** customer_sites.is_test_data of the message's facility, when one is linked. */
  siteIsTestData?: boolean | null
  /** metering_points.is_test_data of the message's metering point, when one is linked. */
  meteringPointIsTestData?: boolean | null
}>

/**
 * The environment gate for a direct S2 call (Test Center import). The stored
 * S1 gate suppresses business effects for every test original; a direct call
 * may pass it only when the company and every linked customer, facility and
 * metering point is marked as test. Anything unknown keeps the gate closed.
 */
export function decideTestMarkedBusinessEffects(
  message: { environment?: string | null },
  scope: TestMarkedScope,
): InboundEnvironmentGate | null {
  const markedTest = message.environment === 'test'
    && scope.companyOperatingEnvironment === 'test'
    && scope.customerIsTestData === true
    && scope.siteIsTestData !== false
    && scope.meteringPointIsTestData !== false
  return markedTest ? null : decideInboundEnvironmentGate(message.environment)
}

/** Stored marker for the original's validation report. */
export function inboundEnvironmentGateReport(gate: InboundEnvironmentGate | null | undefined): Record<string, unknown> {
  return gate ? { [INBOUND_ENVIRONMENT_GATE_KEY]: { ...gate } } : {}
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/**
 * True when a stored original carries the S1 gate. Fail-closed: any marker
 * with businessEffects 'suppressed' suppresses; nothing here can grant effects.
 */
export function inboundBusinessEffectsSuppressed(
  message: { validation_report?: unknown; parsed_payload?: unknown } | null | undefined,
): boolean {
  return [message?.validation_report, message?.parsed_payload].some((carrier) =>
    objectValue(objectValue(carrier)?.[INBOUND_ENVIRONMENT_GATE_KEY])?.businessEffects === 'suppressed')
}
