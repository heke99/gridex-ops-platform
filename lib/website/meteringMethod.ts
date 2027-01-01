import { contractMeteringMethod, type ContractMeteringMethod } from '@/lib/customer-contracts/contractMeteringMethod'

type LockedPrice = { contract_type: string | null, pricing_snapshot?: unknown, energy_direction: string }
type Presentation = { metering_method: ContractMeteringMethod, metering_method_options?: never }
  | { metering_method_options: ContractMeteringMethod[], metering_method?: never }

const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

export function websiteMeteringOffer(offer: LockedPrice): Presentation | null {
  const snapshot = record(offer.pricing_snapshot)
  if (offer.energy_direction !== 'consumption' || [snapshot, record(snapshot.pricing), record(snapshot.pricing_snapshot)]
    .some(part => part.energy_direction === 'production' || record(part.production).enabled === true)) return null
  const method = contractMeteringMethod(offer.contract_type, snapshot)
  if (method) return { metering_method: method }
  return { metering_method_options: [
    { code: 'Z03', label: 'Nätägaren avgör', text: 'Jag låter nätägaren avgöra hur elen mäts.' },
    { code: 'Z04', label: 'Kvartsmätning', text: 'Jag väljer att min el mäts varje kvart.' },
  ] }
}

// Match against the same published offer used for the signature. Never infer consent from the tariff.
export function websiteMeteringEvidence(offer: LockedPrice, payload: unknown) {
  const input = record(payload)
  if (input.requested_metering_method !== 'Z03' && input.requested_metering_method !== 'Z04') return null
  const display = websiteMeteringOffer(offer)
  const method = display?.metering_method ?? display?.metering_method_options?.find(m => m.code === input.requested_metering_method)
  if (!method || method.code !== input.requested_metering_method || method.text !== input.metering_method_text) return null
  return { requested_metering_method: method.code, metering_method_text: method.text }
}
