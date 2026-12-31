import { invoiceeNameLines } from '../prodat/partyNameLines'
import { declaredAddress } from '../prodat/addressSlots'
import { registeredBasisText } from './registeredBasisText'
// Handläggaren kan intyga exakt registrerade avtalsuppgifter. Paketet binder
// uppgifterna till avtalets PDF. Databasen prövar paketet, avtalet och granskningen igen.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { archiveContractOriginalSource, listContractOriginalSources, type ContractOriginalArtifact } from './contractOriginalSourceIntake'

export const REGISTERED_CONTRACT_KINDS = ['contract_requested_method', 'masterdata_declaration'] as const
/** Fält 217 i Z03: avtalad kvartsmätning, eller att nätägaren avgör. */
export const REQUESTED_METHODS = { Z04: 'Kvartsmätning', Z03: 'Nätägaren avgör' } as const

/** Databasens skäl att inte ta emot en uppgift, och vad handläggaren gör åt det. */
export const REGISTERED_CONTRACT_ERRORS: Record<string, string> = {
  ...Object.fromEntries(['signature','name','identity','point','network','poa','date','address','method',
    'evidence','permission','scope','review','dispute'].map(k => ['contract_check_'+k,registeredBasisText(['contract_check_'+k])])),
  registered_contract_input_invalid: 'Kontrollera uppgifterna. Fyll i obligatoriska fält och kontrollera att uppgifterna stämmer med avtalet.',
  contract_intake_current_company_network_source_required: 'Nätägaren är inte styrkt för anläggningens nätområde. Registrera och godkänn balansansvarig för nätområdet först.',
  contract_intake_actual_immutable_original_bytes_required: 'Filen är inte samma PDF som det arkiverade signerade avtalet.',
  contract_intake_actual_signed_contract_tuple_required: 'Avtalet är inte signerat för samma kund, anläggning och mätpunkt.',
  contract_intake_actual_signed_pdf_custody_required: 'Det signerade avtalets PDF är inte arkiverad och kontrollerad.',
  contract_intake_unique_legal_supplier_required: 'Bolagets eget Ediel-id saknas eller är inte entydigt i vald miljö.',
  contract_intake_idempotency_scope_conflict: 'Samma uppgift finns redan med ett tidigare underlag. Ange en ny version.',
  contract_intake_independent_exact_hash_bound_review_required: 'Den som registrerade uppgiften får inte granska den. Ladda om sidan om uppgiften har ändrats.',
  contract_intake_qualified_original_requires_explicit_revocation: 'Uppgiften är redan godkänd och kan inte avvisas eller avvaktas.',
  contract_intake_policy_changed_at_native_approval: 'Underlaget ändrades medan det godkändes. Ladda om sidan och försök igen.',
  contract_intake_current_legal_supplier_required: 'Bolagets elhandlarroll eller Ediel-id är inte giltigt i vald miljö.',
  contract_intake_current_reviewer_required: 'Du saknar behörighet att granska uppgiften.',
  contract_intake_current_explicit_permission_required: 'Du saknar behörighet för åtgärden i valt bolag.',
  contract_intake_revocation_reason_required: 'Ange varför uppgifterna återkallas, högst 2 000 tecken.',
  contract_intake_already_revoked: 'Uppgifterna är redan återkallade.',
  protected_customer_handler_required: 'Kunden har skyddade personuppgifter. Bara en särskilt behörig person får återkalla uppgifterna.',
}
/** Vad som återstår för en arkiverad uppgift. Koderna kommer från databasen. */
const REMAINING: Record<string, string> = {
  independent_current_source_review: 'En annan behörig person måste granska uppgiften.',
  independent_source_review_rejected: 'Granskaren har avvisat uppgiften.',
  independent_source_review_held: 'Granskaren avvaktar.',
  current_exact_signed_contract_actor_network_scope: 'Avtalet, anläggningen eller nätägaren har ändrats sedan uppgiften lämnades. Lämna den på nytt.',
  current_authentic_issuer_receipt_and_legal_representation: 'Utgivarens intyg saknas eller är inte giltigt, och uppgiften är inte registrerad mot avtalets PDF.',
  exact_signed_native_domain_claims: 'Uppgifterna är ofullständiga eller ogiltiga. Kontrollera dem och lämna dem på nytt.',
  current_exact_native_domain_relation: 'Uppgiften kunde inte läggas in. Kontrollera om en godkänd uppgift redan gäller för samma tid. En ny version måste ha ett eget versionsnamn, och kunduppgifter får inte börja gälla tidigare än den version som redan är godkänd.',
  current_qualified_contract_original: 'Den godkända uppgiften gäller inte nu. Kontrollera avtalet, nätägaren, balansansvarig och granskarens behörighet.',
}
export const CONTRACT_SOURCE_STATUS: Record<ContractOriginalArtifact['status'], string> = { archived: 'Väntar på granskning', held: 'Behöver kompletteras', rejected: 'Avvisad', authorized: 'Godkänd', revoked: 'Återkallad' }
export function remainingText(missing: readonly string[]): string {
  return [...new Set(missing.map(code => Object.hasOwn(REMAINING, code) ? REMAINING[code] : 'Underlaget behöver kompletteras.'))].join(' ')
}
export class RegisteredContractError extends Error {
  constructor(readonly code: string) { super(REGISTERED_CONTRACT_ERRORS[code] ?? code); this.name = 'RegisteredContractError' }
}
/** Databasens kända skäl som ett fel handläggaren kan få se. Ett okänt fel lämnas oförändrat. */
export async function withContractErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const code = (error as { message?: unknown } | null)?.message
    if (typeof code === 'string' && Object.hasOwn(REGISTERED_CONTRACT_ERRORS, code)) throw new RegisteredContractError(code)
    throw error
  }
}

const text = (max: number) => z.string().trim().min(1).max(max)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
const common = { contractId: z.string().uuid(), environment: z.enum(['test', 'production']), agreementBase64: z.string().min(1), sourceReference: text(500), sourceVersion: text(100) }
const inputSchema = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('contract_requested_method'), requestedMethod: z.enum(['Z03', 'Z04']) }).strict(),
  z.object({
    ...common, kind: z.literal('masterdata_declaration'), identityType: z.enum(['person', 'organization']), identity: text(20),
    name: text(70), firstName: z.string().trim().max(35).optional(),
    street: z.string().trim().max(35), box: z.string().trim().max(35).optional(), careOf: z.string().trim().max(35).optional(), postalCode: text(9), city: text(35), country: z.string().trim().regex(/^[A-Z]{2}$/), validFrom: day,
  }).strict(),
])
export type RegisteredContractSourceInput = z.input<typeof inputSchema>

/** Den godkända uppgift som en ny version ersätter. Null när ingen eller flera gäller. */
export function replacedDeclaration(items: readonly Pick<ContractOriginalArtifact, 'kind' | 'environment' | 'status' | 'sourceId' | 'claims'>[], environment: string): string | null {
  const own = items.filter(item => item.kind === 'contract_requested_method' && item.environment === environment && item.status === 'authorized' && item.sourceId)
  const replaced = new Set(own.map(item => item.claims.previousDeclarationId))
  const current = own.filter(item => !replaced.has(item.sourceId))
  return current.length === 1 ? current[0].sourceId : null
}

export async function registerContractSource(raw: RegisteredContractSourceInput) {
  const parsed = inputSchema.safeParse(raw)
  if (!parsed.success) throw new RegisteredContractError('registered_contract_input_invalid')
  const input = parsed.data
  const streetParts = input.kind === 'masterdata_declaration' ? declaredAddress(input.street, input.box, input.careOf) : []
  const nameParts = input.kind === 'masterdata_declaration' ? invoiceeNameLines(input.name, input.identityType === 'organization') : []
  if (!streetParts || !nameParts || (input.kind === 'masterdata_declaration' && input.identityType === 'organization' && input.firstName)) {
    throw new RegisteredContractError('registered_contract_input_invalid')
  }
  const claims = input.kind === 'contract_requested_method'
    ? { previousDeclarationId: replacedDeclaration(await listContractOriginalSources(input.contractId), input.environment), requestedMethod: input.requestedMethod }
    : {
      customerIdentity: { id: input.identity, qualifier: input.identityType === 'organization' ? 'SE1' : 'SE2', agency: '260' },
      endUserMasterdata: {
        nameParts: input.firstName ? [input.name, input.firstName] : nameParts,
        streetParts, postalCode: input.postalCode, city: input.city, country: input.country,
      },
      validFrom: `${input.validFrom}T00:00:00+01:00`, validTo: null,
    }
  const packet = {
    format: 'ediel_contract_registered_source_v1', kind: input.kind, environment: input.environment, contractId: input.contractId.toLowerCase(),
    agreementHash: createHash('sha256').update(Buffer.from(input.agreementBase64, 'base64')).digest('hex'),
    claims: { ...claims, sourceReference: input.sourceReference, sourceVersion: input.sourceVersion },
  }
  return withContractErrors(() => archiveContractOriginalSource({
    contractId: input.contractId, environment: input.environment, kind: input.kind, agreementBase64: input.agreementBase64,
    sourceBase64: Buffer.from(JSON.stringify(packet)).toString('base64'), issuerKeyId: null, representationId: null, signatureHex: null,
  }))
}
