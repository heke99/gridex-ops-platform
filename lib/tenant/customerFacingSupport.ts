// AVT-057: the customer's own address is never presented as the company's customer
// service. Callers pass only approved company contacts (support address, reply-to)
// in priority order and every address the message goes to. A contact that equals a
// recipient is skipped; with no approved contact the text names the company instead.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalize(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed && EMAIL.test(trimmed) ? trimmed : null
}

export function customerFacingSupportEmail(input: {
  companyContacts: ReadonlyArray<string | null | undefined>
  recipientEmails: ReadonlyArray<string | null | undefined>
}): string | null {
  const recipients = new Set(
    input.recipientEmails.map(normalize).filter((value): value is string => value !== null).map(value => value.toLowerCase()),
  )
  for (const candidate of input.companyContacts) {
    const email = normalize(candidate)
    if (email && !recipients.has(email.toLowerCase())) return email
  }
  return null
}

/** Value for a {{support_email}} template variable: the approved address, or a neutral text. */
export function customerSupportContactText(email: string | null, companyName: string | null | undefined): string {
  if (email) return email
  const name = typeof companyName === 'string' ? companyName.trim() : ''
  return `kundservice hos ${name || 'ditt elbolag'}`
}
