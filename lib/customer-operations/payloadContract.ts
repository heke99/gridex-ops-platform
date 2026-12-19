import { normalizeUuidOrNull } from '@/lib/validation/uuid'

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * The contract a job or enqueue payload is for (contract_id, or
 * customer_contract_id). Two different values, or a value that is not a UUID,
 * give no contract: the facility gate and the intake then decide without one,
 * as before, and a site with two contracts stops for review.
 */
export function payloadContractId(payload: unknown): string | null {
  const values = new Set<string>()
  for (const key of ['contract_id', 'customer_contract_id']) {
    const value = text(payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>)[key] : null)
    if (value) values.add(value.toLowerCase())
  }
  if (values.size !== 1) return null
  const [value] = values
  try {
    return normalizeUuidOrNull(value, 'customer_contract_id')
  } catch {
    return null
  }
}
