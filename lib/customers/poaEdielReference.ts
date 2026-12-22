/** RFF+ANJ (fullmaktens referens) holds at most 35 characters in PRODAT. */
export const POA_EDIEL_REFERENCE_MAX = 35

const PUBLIC_REFERENCE = /^poa_([0-9a-f]{32})$/
export const POA_EDIEL_REFERENCE_FORM = /^[A-Za-z0-9._/-]+$/

export type PoaIdentity = { id: string; power_of_attorney_reference?: string | null }

/**
 * The fullmakt's reference in Ediel. It is derived from the public reference
 * (poa_ and 32 characters), whose random part is unique and fits the field; a
 * public reference of another form is used whole when it fits, else the id.
 */
export function poaEdielReference(poa: PoaIdentity): string {
  const reference = poa.power_of_attorney_reference?.trim() ?? ''
  const publicPart = poaEdielReferenceOfPublic(reference)
  if (publicPart) return publicPart
  if (reference && reference.length <= POA_EDIEL_REFERENCE_MAX && POA_EDIEL_REFERENCE_FORM.test(reference)) return reference
  return poa.id.replace(/-/g, '')
}

/** The Ediel reference behind a public reference, for texts that already state the public one; null when it is stated whole. */
export function poaEdielReferenceOfPublic(reference: string | null | undefined): string | null {
  return PUBLIC_REFERENCE.exec(reference?.trim() ?? '')?.[1] ?? null
}
