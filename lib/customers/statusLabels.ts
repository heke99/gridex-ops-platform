import type { EnergyResolutionStatus } from '@/lib/energy/types'

/**
 * The stored customer status 'active' only means that the customer record is in use: it is set at
 * registration, before any contract or delivery (H40). 'Aktiv kund' therefore needs an active
 * contract; without one, or when it is not known, the customer is 'Registrerad'.
 */
export function customerStatusLabel(value: string | null | undefined, options: { hasActiveContract?: boolean } = {}): string {
  switch (String(value ?? '').toLowerCase()) {
    case 'active': return options.hasActiveContract ? 'Aktiv kund' : 'Registrerad'
    case 'inactive': return 'Inaktiv'
    case 'blocked': return 'Blockerad'
    case 'pending_verification': return 'Väntar på verifiering'
    case 'application_received': return 'Ny ansökan'
    case 'pending_validation': return 'Väntar på kontroll'
    case 'needs_information': return 'Saknar uppgifter'
    case 'needs_facility_data': return 'Anläggningsuppgifter saknas'
    case 'facility_data_requested': return 'Uppgifter begärda från nätägare'
    case 'ready_for_switch': return 'Redo för leverantörsbyte'
    case 'switch_requested': return 'Leverantörsbyte startat'
    case 'cancelled': return 'Avbruten'
    case 'withdrawn': return 'Ångrad'
    case 'rejected': return 'Avvisad'
    case 'archived': return 'Arkiverad'
    case 'terminated': return 'Avslutad'
    case 'moved': return 'Utflyttad'
    case 'draft': return 'Utkast'
    case 'pending_signature': return 'Väntar signering'
    case 'signature_failed': return 'Signering misslyckades'
    case 'signed': return 'Signerad'
    case 'failed': return 'Fel kräver åtgärd'
    case 'manual_review': return 'Kräver manuell kontroll'
    default: return value ? 'Status behöver kontrolleras' : '—'
  }
}

export function intakeStatusLabel(value: string | null | undefined): string {
  switch (String(value ?? '').toLowerCase()) {
    case 'application_received': return 'Ny ansökan'
    case 'received': return 'Mottagen'
    case 'draft': return 'Utkast'
    case 'incomplete': return 'Ofullständig'
    case 'needs_completion': return 'Behöver kompletteras'
    case 'pending_information': return 'Väntar på uppgifter'
    case 'pending_power_of_attorney': return 'Väntar på fullmakt'
    case 'pending_duplicate_review': return 'Möjlig dubblett – kräver granskning'
    case 'blocked': return 'Blockerad'
    case 'ready_for_contract': return 'Redo för avtal'
    case 'ready_for_operations': return 'Redo för drift'
    case 'needs_contract_or_poa': return 'Avtal eller fullmakt saknas'
    case 'needs_grid_owner_resolution': return 'Nätägare behöver verifieras'
    case 'needs_facility_lookup': return 'Anläggningsuppgifter behöver hämtas'
    case 'facility_lookup_ready_to_send': return 'Redo att fråga nätägaren'
    case 'facility_lookup_waiting_response': return 'Väntar på nätägare'
    case 'ready_for_supplier_switch': return 'Redo för leverantörsbyte'
    case 'supplier_switch_waiting_response': return 'Leverantörsbyte pågår'
    case 'active_supply': return 'Aktiv leverans'
    case 'needs_admin_review': return 'Kräver handläggning'
    case 'customer_created': return 'Kund skapad'
    case 'created': return 'Skapad'
    case 'customer_matched': return 'Kund matchad'
    case 'linked_existing_customer': return 'Kopplad till befintlig kund'
    case 'needs_information': return 'Saknar uppgifter'
    case 'needs_address_resolution': return 'Adress behöver kontrolleras'
    case 'needs_facility_data': return 'Anläggningsuppgifter saknas'
    case 'facility_data_requested': return 'Uppgifter begärda från nätägare'
    case 'facility_data_received': return 'Anläggningsuppgifter mottagna'
    case 'information_request_ready': return 'Redo att begära uppgifter'
    case 'information_request_sent': return 'Uppgifter begärda'
    case 'waiting_grid_owner_response': return 'Väntar på nätägare'
    case 'address_resolved': return 'Adress matchad'
    case 'grid_area_resolved': return 'Nätområde matchat'
    case 'ready_for_switch': return 'Redo för leverantörsbyte'
    case 'switch_requested': return 'Leverantörsbyte startat'
    case 'switch_confirmed': return 'Leverantörsbyte bekräftat'
    case 'active': return 'Aktiv kund'
    case 'completed': return 'Klar'
    case 'pending_review': return 'Kräver granskning'
    case 'manual_review': return 'Kräver manuell kontroll'
    case 'confirmation_pending': return 'Väntar bekräftelse'
    case 'webhook_pending': return 'Väntar synk'
    case 'failed': return 'Fel kräver åtgärd'
    case 'rejected': return 'Avvisad'
    case 'cancelled': return 'Avbruten'
    case 'switch_rejected': return 'Leverantörsbyte avvisat'
    case 'negative_aperak_received': return 'Nätägaren avvisade uppgiften'
    case 'z02_rejected': return 'Nätägaren kunde inte bekräfta uppgiften'
    case 'grid_owner_rejected_request': return 'Nätägaren avvisade begäran'
    case 'facility_data_invalid': return 'Anläggningsuppgifter behöver rättas'
    case 'customer_information_mismatch': return 'Kunduppgifter stämmer inte'
    case 'needs_customer_correction': return 'Kunden behöver rätta uppgifter'
    case 'needs_grid_owner_followup': return 'Nätägaren behöver följas upp'
    case 'duplicate_facility_id': return 'Anläggnings-ID finns redan'
    case 'cross_tenant_facility_conflict': return 'Anläggnings-ID behöver verifieras innan automation'
    case 'protected_identity': return 'Skyddad identitet kräver manuell process'
    default: return value ? 'Behöver granskning' : '—'
  }
}

const ENERGY_RESOLUTION_STATUS_LABELS: Record<EnergyResolutionStatus, string> = {
  postal_suggested: 'Förslag från postnummer',
  address_resolved: 'Adress matchad',
  grid_area_resolved: 'Nätområde matchat',
  grid_area_master_validated: 'Nätområde verifierat',
  facility_data_requested: 'Anläggningsuppgifter begärda',
  facility_data_received: 'Anläggningsuppgifter mottagna',
  facility_verified: 'Anläggningsuppgifter verifierade',
  needs_review: 'Behöver granskning',
  facility_data_invalid: 'Anläggningsuppgifter behöver rättas',
  customer_information_mismatch: 'Kunduppgifter stämmer inte',
  grid_owner_rejected_request: 'Nätägaren avvisade begäran',
  negative_aperak_received: 'Nätägaren avvisade uppgiften',
  z02_rejected: 'Nätägaren kunde inte bekräfta uppgiften',
  needs_customer_correction: 'Kunden behöver rätta uppgifter',
  needs_grid_owner_followup: 'Nätägaren behöver följas upp',
  protected_identity: 'Skyddad identitet kräver manuell hantering',
  failed: 'Matchning misslyckades',
}

export function energyResolutionStatusLabel(value: string | null | undefined): string {
  const status = String(value ?? '').trim().toLowerCase()
  if (!status) return '—'
  const label = ENERGY_RESOLUTION_STATUS_LABELS[status as EnergyResolutionStatus]
  return typeof label === 'string' ? label : 'Behöver granskning'
}

export function missingFieldLabel(value: string | null | undefined): string {
  switch (String(value ?? '').toLowerCase()) {
    case 'metering_point_id': return 'Mätpunkt saknas'
    case 'customer.email': return 'E-post saknas'
    case 'customer.name': return 'Kundnamn saknas'
    case 'customer.identity': return 'Person-/organisationsnummer saknas'
    case 'site': return 'Anläggning saknas'
    case 'site.address': return 'Adress behöver kompletteras'
    case 'facility_id': return 'Anläggnings-ID saknas'
    case 'facility_verified': return 'Anläggningen är inte verifierad'
    case 'power_of_attorney': return 'Fullmakt saknas'
    case 'grid_owner_id': return 'Nätägare saknas'
    case 'grid_owner': return 'Nätägare behöver verifieras'
    case 'grid_area_code': return 'Nätområdeskod saknas'
    case 'price_area_code': return 'Prisområde saknas'
    case 'price_area': return 'Elområde saknas'
    case 'price_plan': return 'Prisplan/avtal saknas'
    case 'terms_accepted': return 'Avtalsvillkor/samtycke saknas'
    case 'customer_identity': return 'Kundidentitet behöver kontrolleras'
    case 'requested_start_date': return 'Startdatum saknas'
    case 'contract': return 'Avtal saknas'
    default: return value ? 'Uppgift behöver kompletteras' : '—'
  }
}

export function sourceLabel(value: string | null | undefined): string {
  switch (String(value ?? '').toLowerCase()) {
    case 'website': return 'Hemsida'
    case 'website_application':
    case 'website_customer_application': return 'Ansökan från hemsida'
    case 'api': return 'API'
    case 'manual': return 'Manuell registrering'
    case 'external_contract_intake': return 'Ansökan från hemsida'
    case 'customer_portal': return 'Mina sidor'
    default: return value ? 'Annan källa' : '—'
  }
}

export function gridOwnerVerificationLabel(value: string | null | undefined): string {
  switch (String(value ?? '').toLowerCase()) {
    case 'verified': return 'Verifierad'
    case 'strong_match': return 'Stark matchning'
    case 'suggested': return 'Föreslagen nätägare'
    case 'unidentified': return 'Ej identifierad nätägare'
    case 'conflict': return 'Konflikt'
    case 'manual_review': return 'Kräver manuell kontroll'
    case 'needs_review': return 'Behöver granskning'
    case 'route_missing': return 'Utskicksväg saknas'
    case 'certificate_missing': return 'Saknar certifikat'
    case 'contact_missing': return 'Saknar kontaktväg'
    default: return value ? 'Behöver granskning' : '—'
  }
}

export function humanizeTechnicalValue(value: string | null | undefined): string {
  const raw = String(value ?? '').trim()
  if (!raw) return '—'
  return raw
    .replace(/_/g, ' ')
    .replace(/\bapi\b/gi, 'API')
    .replace(/\bediel\b/gi, 'Ediel')
    .replace(/\bprodat\b/gi, 'PRODAT')
    .replace(/\butilts\b/gi, 'UTILTS')
    .replace(/^./, (char) => char.toUpperCase())
}
