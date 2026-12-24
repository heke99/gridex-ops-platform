/** Why messages cannot be encrypted for a receiver. Saved on the route as `receiver_certificate_problem`. */
export type RecipientCertificateProblem = 'missing' | 'expired' | 'revoked' | 'not_approved' | 'directory_unavailable'

export const RECIPIENT_CERTIFICATE_PROBLEMS: Record<RecipientCertificateProblem, string> = {
  missing: 'Mottagaren saknar certifikat. Certifikatkatalogen har inget för adressen.',
  expired: 'Mottagarens certifikat har gått ut och inget nytt finns.',
  revoked: 'Mottagarens certifikat är spärrat.',
  not_approved: 'Mottagarens certifikat finns men är inte prövat och godkänt för rutten.',
  directory_unavailable: 'Certifikatkatalogen svarade inte. Försök igen om en timme.',
}
