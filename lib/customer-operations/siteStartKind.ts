import type { CustomerProcessType } from './customerSiteProcessContext'
import { normalizeProcessType } from '@/lib/grid-owners/verifiedSupplierSwitch'

const filled = (value: unknown) => typeof value === 'string' ? value.trim() !== '' : value != null

type StartSite = {
  metadata?: unknown
  process_type?: unknown
  move_in_date?: unknown
  current_supplier_id?: unknown
  current_supplier_name?: unknown
  current_supplier_org_number?: unknown
  current_supplier_ediel_id?: unknown
  current_supplier_unknown?: unknown
}

export const START_KIND_CONFLICT = {
  code: 'start_kind_conflict',
  message: 'Anläggningen har både inflyttningsdatum och nuvarande elhandlare. Kontrollera om det är en inflyttning eller ett leverantörsbyte och ta bort den uppgift som inte stämmer.',
} as const

/** Första uttryckliga valet av process i källornas ordning. */
export function explicitProcessType(...sources: unknown[]): CustomerProcessType | null {
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    const value = source as Record<string, unknown>
    const candidate = normalizeProcessType(
      value.process_type ?? value.processType ?? value.customer_process_type ?? value.customerProcessType,
    )
    if (candidate) return candidate
  }
  return null
}

/**
 * Inflyttning eller leverantörsbyte för en anläggning utan pågående byte. Samma svar används när
 * kunden visas och när bytet skapas. Talar uppgifterna emot varandra är svaret `conflict`.
 */
export function siteStartKind(site: StartSite): 'move_in' | 'switch' | 'conflict' | 'unknown' {
  const explicit = explicitProcessType(site, site.metadata)
  if (explicit === 'move_in') return 'move_in'
  if (explicit === 'supplier_switch_existing_site') return 'switch'
  const supplier = [site.current_supplier_id, site.current_supplier_name, site.current_supplier_org_number, site.current_supplier_ediel_id].some(filled)
  if (filled(site.move_in_date)) return supplier ? 'conflict' : 'move_in'
  return supplier || site.current_supplier_unknown === true ? 'switch' : 'unknown'
}
