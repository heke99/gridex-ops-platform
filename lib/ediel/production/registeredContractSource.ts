// Uppgifter ur kundens signerade avtal som en handläggare registrerar och en annan person
// godkänner, i stället för utgivarens signerade källa (R44.5.6 PB.03). Paketet binder
// uppgifterna till avtalets PDF. Databasen prövar paketet, avtalet och granskningen igen.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { archiveContractOriginalSource, listContractOriginalSources, type ContractOriginalArtifact } from './contractOriginalSourceIntake'

export const REGISTERED_CONTRACT_KINDS = ['contract_requested_method', 'masterdata_declaration'] as const
/** Fält 217 i Z03: avtalad kvartsmätning, eller att nätägaren avgör. */
export const REQUESTED_METHODS = { Z04: 'Kvartsmätning', Z03: 'Nätägaren avgör' } as const

/** Databasens skäl att inte ta emot en uppgift, och vad handläggaren gör åt det. */
export const REGISTERED_CONTRACT_ERRORS: Record<string, string> = {
  registered_contract_input_invalid: 'Kontrollera uppgifterna. Alla fält är obligatoriska och ska stämma med avtalet.',
  contract_intake_current_company_network_source_required: 'Nätägaren är inte styrkt för anläggningens nätområde. Registrera och godkänn balansansvarig för nätområdet först.',
  contract_intake_actual_immutable_original_bytes_required: 'Filen är inte samma PDF som det arkiverade signerade avtalet.',
  contract_intake_actual_signed_contract_tuple_required: 'Avtalet är inte signerat för samma kund, anläggning och mätpunkt.',
  contract_intake_actual_signed_pdf_custody_required: 'Det signerade avtalets PDF är inte arkiverad och kontrollerad.',
  contract_intake_unique_legal_supplier_required: 'Bolagets eget Ediel-id saknas eller är inte entydigt i vald miljö.',
  contract_intake_idempotency_scope_conflict: 'Samma uppgift finns redan med ett tidigare underlag. Ange en ny version.',
}
export class RegisteredContractError extends Error {
  constructor(readonly code: string) { super(REGISTERED_CONTRACT_ERRORS[code] ?? code); this.name = 'RegisteredContractError' }
}

const text = (max: number) => z.string().trim().min(1).max(max)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
const common = { contractId: z.string().uuid(), environment: z.enum(['test', 'production']), agreementBase64: z.string().min(1), sourceReference: text(500), sourceVersion: text(100) }
const inputSchema = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('contract_requested_method'), requestedMethod: z.enum(['Z03', 'Z04']) }).strict(),
  z.object({
    ...common, kind: z.literal('masterdata_declaration'), identityType: z.enum(['person', 'organization']), identity: text(20),
    name: text(70), street: text(35), postalCode: text(9), city: text(35), country: z.string().trim().regex(/^[A-Z]{2}$/), validFrom: day,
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
  const claims = input.kind === 'contract_requested_method'
    ? { previousDeclarationId: replacedDeclaration(await listContractOriginalSources(input.contractId), input.environment), requestedMethod: input.requestedMethod }
    : {
      customerIdentity: { id: input.identity, qualifier: input.identityType === 'organization' ? 'SE1' : 'SE2', agency: '260' },
      endUserMasterdata: {
        nameParts: input.name.length <= 35 ? [input.name] : [input.name.slice(0, 35), input.name.slice(35)],
        streetParts: [input.street], postalCode: input.postalCode, city: input.city, country: input.country,
      },
      validFrom: `${input.validFrom}T00:00:00+01:00`, validTo: null,
    }
  const packet = {
    format: 'ediel_contract_registered_source_v1', kind: input.kind, environment: input.environment, contractId: input.contractId.toLowerCase(),
    agreementHash: createHash('sha256').update(Buffer.from(input.agreementBase64, 'base64')).digest('hex'),
    claims: { ...claims, sourceReference: input.sourceReference, sourceVersion: input.sourceVersion },
  }
  try {
    return await archiveContractOriginalSource({
      contractId: input.contractId, environment: input.environment, kind: input.kind, agreementBase64: input.agreementBase64,
      sourceBase64: Buffer.from(JSON.stringify(packet)).toString('base64'), issuerKeyId: null, representationId: null, signatureHex: null,
    })
  } catch (error) {
    const code = (error as { message?: unknown } | null)?.message
    if (typeof code === 'string' && Object.hasOwn(REGISTERED_CONTRACT_ERRORS, code)) throw new RegisteredContractError(code)
    throw error
  }
}
