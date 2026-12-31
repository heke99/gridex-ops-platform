/** Texten som den som skriver under för ett företag intygar. Databasen kräver exakt samma text. */
export const COMPANY_SIGNER_STATEMENT = 'Jag har rätt att skriva under för företaget'

export type SignerAuthorityMode = 'accept_statement' | 'company_checks_first'
export const SIGNER_AUTHORITY_LABELS: Record<SignerAuthorityMode, string> = {
  accept_statement: 'Godta undertecknarens intyg',
  company_checks_first: 'Vi kontrollerar behörigheten själva först',
}
export const isSignerAuthorityMode = (value: unknown): value is SignerAuthorityMode => value === 'accept_statement' || value === 'company_checks_first'

export const isOrganizationCustomer = (type: string | null | undefined) => (type ?? 'private') !== 'private'

export const INCOMPLETE_DRAFT_SIGNING_MESSAGE =
  'Avtalsutkastet är äldre och saknar uppgift om vilka villkor som gäller. Skapa ett nytt avtal från en aktuell avtalsmall och skicka det för signering.'
