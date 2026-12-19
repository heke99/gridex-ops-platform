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

// AVT-039: the legal party is kept apart from the brand. Every customer-facing
// contract text names the company that is party to the agreement by its legal
// name, organisation number and address; a brand that differs from the legal
// name is shown only as a brand ("varumärke"), never as the party.

export type CustomerFacingLegalParty = {
  /** The company that is party to the agreement (registered name). */
  legalName: string
  organizationNumber: string | null
  address: string | null
  /** The brand the company sells under, or null when it is the legal name. */
  brandName: string | null
}

function clean(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text || null
}

function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, 'sv-SE', { sensitivity: 'base' }) === 0
}

/**
 * The legal party as customers read it. Without a registered legal name the
 * brand is the only name known; it is then used as the party name and no
 * separate brand is shown.
 */
export function customerFacingLegalParty(input: {
  legalName?: string | null
  brandName?: string | null
  organizationNumber?: string | null
  address?: string | null
}): CustomerFacingLegalParty {
  const legal = clean(input.legalName)
  const brand = clean(input.brandName)
  const legalName = legal ?? brand ?? 'ditt elbolag'
  return {
    legalName,
    organizationNumber: clean(input.organizationNumber),
    address: clean(input.address),
    brandName: legal && brand && !sameName(legal, brand) ? brand : null,
  }
}

/** One sentence naming the party: "Avtalsparten är X (org.nr Y), som säljer el under varumärket Z." */
export function legalPartySentence(party: CustomerFacingLegalParty): string {
  const orgNumber = party.organizationNumber ? ` (org.nr ${party.organizationNumber})` : ''
  const brand = party.brandName ? `, som säljer el under varumärket ${party.brandName}` : ''
  return `Avtalsparten är ${party.legalName}${orgNumber}${brand}.`
}

/** The party block of a contract document: party, organisation number, address and brand. */
export function legalPartyLines(party: CustomerFacingLegalParty): string[] {
  const lines = [`Avtalspart: ${party.legalName}`, `Org.nr: ${party.organizationNumber ?? '-'}`, `Adress: ${party.address ?? '-'}`]
  if (party.brandName) lines.push(`Varumärke: ${party.brandName}`)
  return lines
}
