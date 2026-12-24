function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function upper(value: unknown): string | null {
  const output = clean(value)
  return output ? output.toUpperCase() : null
}

type CertificateMessage = { message_family?: unknown; message_type?: unknown }
type Message = { message_family?: unknown; message_code?: unknown }

/** TR.11: a party has one receiver certificate. The directory registers it as PRODAT, and UTILTS to the same
 * Ediel-id is encrypted with it, E73 too (TR.07, NY.55). It must be for the address the message goes to, which is
 * checked against the certificate itself when it is chosen. A certificate limited to one message code still serves only that code. */
function prodatCertificateServes(certificate: CertificateMessage, message: Message): boolean {
  const family = upper(certificate.message_family), type = upper(certificate.message_type)
  return (family ?? type) === 'PRODAT' && (type ?? 'PRODAT') === 'PRODAT' && upper(message.message_family) === 'UTILTS'
}

export function certificateMessageScopeBlocker(
  certificate: CertificateMessage,
  message: Message,
): 'receiver_certificate_message_family_mismatch' | 'receiver_certificate_message_code_mismatch' | null {
  const certificateFamily = upper(certificate.message_family)
  const certificateType = upper(certificate.message_type)
  const messageFamily = upper(message.message_family)
  const messageCode = upper(message.message_code)

  if (prodatCertificateServes(certificate, message)) return null

  if (certificateFamily && certificateFamily !== messageFamily) {
    return 'receiver_certificate_message_family_mismatch'
  }

  if (!certificateType) return null

  // Production recipient certificates are historically materialized with the
  // message family duplicated into message_type (for example PRODAT/PRODAT).
  // Treat that shape as family scope. A genuinely specific message_type such
  // as Z01 remains code-scoped and must match the actual message code.
  if (certificateType === messageFamily || (certificateFamily && certificateType === certificateFamily)) {
    return null
  }

  if (certificateType !== messageCode) {
    return 'receiver_certificate_message_code_mismatch'
  }

  return null
}

export function certificateSubaddressScopeBlocker(
  certificateOwnerSubaddress: unknown,
  receiverSubaddress: unknown,
  certificate: CertificateMessage = {},
  message: Message = {},
): 'receiver_certificate_subaddress_mismatch' | null {
  const certificateSubaddress = upper(certificateOwnerSubaddress)
  const routeSubaddress = upper(receiverSubaddress)

  // A recipient certificate without owner_subaddress is party-scoped and may
  // serve any route subaddress for that same Ediel owner. Once a certificate
  // explicitly carries a subaddress it is restrictive: the route must also
  // carry that exact subaddress, otherwise the certificate must not be used.
  if (!certificateSubaddress) return null
  if (certificateSubaddress === 'PRODAT' && prodatCertificateServes(certificate, message)) return null
  if (!routeSubaddress || certificateSubaddress !== routeSubaddress) {
    return 'receiver_certificate_subaddress_mismatch'
  }
  return null
}
