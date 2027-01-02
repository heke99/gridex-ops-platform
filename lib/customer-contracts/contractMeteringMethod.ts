import { normalizeMeteringResolution } from '@/lib/metering/meteringResolution'

/** Fält 217 i anmälan: avtal om kvartsmätning (Z04), eller att nätägaren avgör (Z03). Timmätning har ingen egen kod där. */
export type ContractMeteringMethod = { code: 'Z03' | 'Z04'; label: string; text: string }

const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
const perInterval = (unit: string): ContractMeteringMethod => ({ code: 'Z04', label: 'Kvartsmätning',
  text: `Ditt elpris räknas per ${unit}. Därför gäller kvartsmätning för avtalet.` })
const gridOwner: ContractMeteringMethod = { code: 'Z03', label: 'Nätägaren avgör',
  text: 'Ditt elpris kräver inte att elen mäts per kvart. Därför avgör nätägaren hur elen mäts.' }

/**
 * Mätmetoden som följer av avtalets låsta pris. Null när avtalet inte avgör den. Då måste kunden själv svara.
 * Värdet blir bevis först när kunden har sett det och signerat. Det får aldrig användas för att fylla i ett redan signerat avtal.
 */
export function contractMeteringMethod(contractType: string | null | undefined, pricingSnapshot: unknown): ContractMeteringMethod | null {
  const snapshot = record(pricingSnapshot), nested = [snapshot, record(snapshot.pricing), record(snapshot.pricing_snapshot)]
  if (nested.some(part => part.energy_direction === 'production')) return null
  const intervals = new Set(nested.map(part => String(part.interval_resolution ?? '').trim().toLowerCase()).filter(Boolean))
  const type = String(contractType ?? '').trim().toLowerCase()
  const byType = ({ variable_quarterly: 'quarter_hour', variable_hourly: 'hour', variable_monthly: 'month', fixed: 'fixed' } as Record<string, string>)[type]
  if (intervals.size > 1) return null
  const [saved] = intervals
  const resolution = saved === undefined ? byType : saved === 'fixed' ? 'fixed' : normalizeMeteringResolution(saved)
  // Säger avtalstypen och priset olika saker avgör avtalet inte frågan.
  if (!resolution || (byType && byType !== resolution)) return null
  if (resolution === 'quarter_hour') return perInterval('kvart')
  if (resolution === 'hour') return perInterval('timme')
  return resolution === 'month' || resolution === 'fixed' ? gridOwner : null
}

/** Mätmetoden som kunden godkände, läst ur signaturens bevis. Aldrig ur priset, så ett avtal utan svar förblir utan. */
export function acceptedMeteringMethodLabel(signatureSnapshot: unknown): string | null {
  const signed = record(signatureSnapshot)
  // Webbens signatur har kundens svar direkt. Databasen lägger till samma svar i switch_basis.
  const code = record(signed.switch_basis).requestedMethod ?? signed.requested_metering_method
  return code === 'Z04' ? 'Kvartsmätning' : code === 'Z03' ? 'Nätägaren avgör' : null
}

/** Det som får sparas vid signeringen. Ett svar som inte är det kunden såg i avtalet sparas inte, utan kontrolleras av personalen. */
export function signedMeteringMethod(receipt: { contract_type: string | null; pricing_snapshot: unknown }, submitted: 'Z03' | 'Z04' | null | undefined) {
  const decided = contractMeteringMethod(receipt.contract_type, receipt.pricing_snapshot)
  return decided && submitted !== decided.code ? null : submitted ?? null
}
