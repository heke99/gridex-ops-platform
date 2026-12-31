import 'server-only'
import { createHash } from 'node:crypto'
import { strictIsoDate } from '@/lib/time/stockholm'

type SwitchStart = {mode: 'specific_date' | 'earliest_possible'; day: string; basis: string; review: string}

// Bind the display to the current receipt. No new customer authorization.
// This is deliberately separate from the optional early delivery request.
export function receiptSwitchStart(row: Record<string, unknown>): SwitchStart | undefined {
  if (row.signed_at || row.switch_start == null) return undefined
  const fail = (): never => { throw new Error('signature_switch_date_unconfirmed') }
  if (typeof row.switch_start !== 'object' || Array.isArray(row.switch_start)) return fail()
  const s = row.switch_start as Record<string,unknown>
  // The SQL digest also covers the exact documents, order, version IDs and source.
  const review = s.review
  if (typeof review !== 'string' || !/^[0-9a-f]{64}$/.test(review)) return fail()
  const mode = s.mode
  const day = strictIsoDate(row.starts_at)
  if (s.source !== 'internal_offer_switch' || s.direction !== 'consumption' ||
      (mode !== 'specific_date' && mode !== 'earliest_possible') ||
      day !== row.starts_at || s.day !== day || s.expected !== day ||
      s.calculated !== (mode === 'specific_date' ? null : day)) return fail()
  const scope = [row.company_id,row.customer_id,row.contract_id,row.request_id,row.pricing_snapshot_sha256]
  if (!scope.every(v=>typeof v==='string' && v.trim()) ||
      !/^[0-9a-f]{64}$/.test(String(row.pricing_snapshot_sha256))) return fail()
  const basis = createHash('sha256').update(JSON.stringify(['offer-switch-day/2',...scope,review,
    s.source,mode,day,s.calculated,s.expected])).digest('hex')
  return {mode,day,basis,review}
}

export function readSwitchStartBasis(form: FormData): string | undefined {
  const values = form.getAll('switch_start_basis')
  if (!values.length) return undefined
  const value = values[0]
  if (values.length !== 1 || typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error('signature_switch_date_unconfirmed')
  }
  return value
}
