/** Set on the UTILTS production routes that were closed because they carried the PRODAT application reference. */
export const UTILTS_ROUTE_QUARANTINE = 'legacy_utilts_route_contains_prodat_application_reference'

const BLOCKERS: Record<string, string> = {
  changed: 'Sändningsvägen ändrades under tiden. Försök igen.',
  actor_test_not_approved: 'Bolaget saknar ett godkänt aktörstest för mätvärden.',
  company_not_active: 'Bolaget är inte aktivt.',
  sender_identity_unresolved: 'Bolagets eller ombudets Ediel-id är inte entydigt.',
  sender_mismatch: 'Avsändaren på sändningsvägen är inte bolagets eget Ediel-id. Ombudets id ska inte stå på sändningsvägen.',
  sender_change_requires_new_approval: 'Sändningsvägen har en egen subadress som inte gäller för mätvärden. Bolaget är i drift, så en ändring kräver ett nytt godkännande.',
  registry_route_not_verified: 'Motpartens adress för mätvärden är inte verifierad i registret.',
  registry_auto_send_not_allowed: 'Automatisk sändning till motpartens adress är inte tillåten i registret.',
  registry_route_mismatch: 'Registrets sändningsväg gäller inte mätvärden i drift.',
  registry_application_reference_wrong: 'Registrets applikationsreferens gäller inte för bolagets mätvärden.',
  receiver_mismatch: 'Mottagarens Ediel-id stämmer inte med registret.',
  receiver_address_mismatch: 'Mottagarens adress stämmer inte med registret.',
  receiver_subaddress_present: 'Mätvärden ska inte ha någon subadress för mottagaren.',
  route_settings_wrong: 'Sändningsvägen är inte en aktiv sändningsväg för produktion.',
  message_code_wrong: 'Sändningsvägens meddelandekod gäller inte för bolagets mätvärden.',
  transport_security_unverified: 'Transportsäkerheten är inte verifierad.',
  route_shared: 'Sändningsvägen delas med kvittenser eller en annan sändningsväg.',
  receiver_certificate_missing: 'Mottagaren saknar ett certifikat som får användas.',
}
export const utiltsRouteBlockerText = (code: string) => BLOCKERS[code] ?? code

/** Why a quarantined UTILTS route is still closed, from its last check. Null when the route is not quarantined. */
export function utiltsQuarantineReasons(metadata: unknown): string[] | null {
  const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {}
  if (meta.quarantineReason !== UTILTS_ROUTE_QUARANTINE) return null
  const codes = Array.isArray(meta.utiltsRouteBlockers) ? meta.utiltsRouteBlockers.filter((code): code is string => typeof code === 'string') : []
  return codes.length ? codes.map(utiltsRouteBlockerText) : ['Sändningsvägen hade referensen för avtalsärenden och har inte prövats sedan dess.']
}
