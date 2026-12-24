// V2-ED-DDQ (manuell del): register och ärendetyp för energidelning som elhandlare.
// Livscykeln speglar gridex_energy_sharing_transition_v1 (databasen är auktoritativ).
// Rutinen är manuell: automatiskt avdrag och DGI är fortsatt spärrade i
// lib/ediel/core/futureCapabilityPolicy.ts och påverkas inte av registret.

import { strictIsoDate } from '@/lib/time/stockholm'

function validCalendarDate(value: string): boolean {
  try {
    return strictIsoDate(value) === value
  } catch {
    return false
  }
}

export const ENERGY_SHARING_PERMISSION = 'ediel.energy_sharing.manage' as const

export const ENERGY_SHARING_STATUSES = ['anmald', 'granskning', 'komplettering', 'bekraftad', 'avvisad', 'avslutad'] as const
export type EnergySharingStatus = (typeof ENERGY_SHARING_STATUSES)[number]

export const ENERGY_SHARING_STATUS_LABELS: Record<EnergySharingStatus, string> = {
  anmald: 'Anmäld',
  granskning: 'Under granskning',
  komplettering: 'Komplettering begärd',
  bekraftad: 'Bekräftad',
  avvisad: 'Avvisad',
  avslutad: 'Avslutad',
}

const TRANSITIONS: Record<EnergySharingStatus, readonly EnergySharingStatus[]> = {
  anmald: ['granskning'],
  granskning: ['komplettering', 'bekraftad', 'avvisad'],
  komplettering: ['granskning', 'avvisad'],
  bekraftad: ['avslutad'],
  avvisad: [],
  avslutad: [],
}

export function isEnergySharingStatus(value: unknown): value is EnergySharingStatus {
  return typeof value === 'string' && (ENERGY_SHARING_STATUSES as readonly string[]).includes(value)
}

export function energySharingNextStatuses(status: EnergySharingStatus): readonly EnergySharingStatus[] {
  return TRANSITIONS[status]
}

export function energySharingNoteRequired(to: EnergySharingStatus): boolean {
  return to === 'komplettering' || to === 'avvisad'
}

export type EnergySharingRegistration = {
  customerId: string | null
  meteringPointId: string
  notifiedAt: string
  sharingStartDate: string | null
  note: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validerar en registrering innan den skickas till databasen. Returnerar felkod eller null. */
export function validateEnergySharingRegistration(input: EnergySharingRegistration): string | null {
  if (!/^[0-9]{18}$/.test(input.meteringPointId)) return 'energy_sharing_metering_point_invalid'
  if (input.customerId !== null && !UUID.test(input.customerId)) return 'energy_sharing_customer_invalid'
  if (!validCalendarDate(input.notifiedAt.slice(0, 10)) || Number.isNaN(Date.parse(input.notifiedAt))) return 'energy_sharing_notified_at_invalid'
  if (input.sharingStartDate !== null && !validCalendarDate(input.sharingStartDate)) return 'energy_sharing_start_date_invalid'
  if ((input.note ?? '').length > 1000) return 'energy_sharing_note_too_long'
  return null
}

// GD4. Sista dagen räknas med. Databasen kontrollerar den mot ärendets start.
export function validateEnergySharingEnd(lastDay: string | null, note: string | null): string | null {
  if (!lastDay || !validCalendarDate(lastDay)) return 'energy_sharing_end_date_required'
  if ((note ?? '').length > 1000) return 'energy_sharing_note_too_long'
  return null
}

// Databasen prövar punktens tillhörighet och de sammanlagda andelarna.
export const ENERGY_SHARING_POINT_TYPES = ['uttag', 'inmatning'] as const
export type EnergySharingPointType = (typeof ENERGY_SHARING_POINT_TYPES)[number]

export const ENERGY_SHARING_POINT_TYPE_LABELS: Record<EnergySharingPointType, string> = {
  uttag: 'Uttagspunkt',
  inmatning: 'Inmatningspunkt',
}

export type EnergySharingPointInput = {
  caseId: string
  meteringPointId: string
  pointType: string
  externalSupplier?: boolean
  share: string
  validFrom: string
  validTo: string | null
  note: string | null
}

const SHARE = /^(0(\.\d{1,6})?|1(\.0{1,6})?)$/

/** Validerar en ingående punkt innan den skickas till databasen. Returnerar felkod eller null. */
export function validateEnergySharingPoint(input: EnergySharingPointInput): string | null {
  if (!UUID.test(input.caseId)) return 'energy_sharing_invalid_command'
  if (!/^[0-9]{18}$/.test(input.meteringPointId)) return 'energy_sharing_metering_point_invalid'
  if (!(ENERGY_SHARING_POINT_TYPES as readonly string[]).includes(input.pointType)) return 'energy_sharing_point_type_invalid'
  if (input.externalSupplier && (input.pointType !== 'uttag' || !input.note?.trim())) return 'energy_sharing_external_invalid'
  if (!SHARE.test(input.share) || Number(input.share) <= 0) return 'energy_sharing_share_invalid'
  if (!validCalendarDate(input.validFrom)) return 'energy_sharing_validity_invalid'
  if (input.validTo !== null && (!validCalendarDate(input.validTo) || input.validTo < input.validFrom)) return 'energy_sharing_validity_invalid'
  if ((input.note ?? '').length > 1000) return 'energy_sharing_note_too_long'
  return null
}
