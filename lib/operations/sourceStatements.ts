import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { userFacingMessage } from '@/lib/http/userMessage'
import type { EdielEnvironment } from '@/lib/ediel/types'

/** Where staff register the company's own statements for supplier switches. */
export const SOURCE_STATEMENTS_PATH = '/admin/company-settings#underlag-leverantorsbyten'
export const SOURCE_STATEMENT_RIGHTS = ['communication.write', 'customers.write', 'contracts.write']

export type StatementState = 'missing' | 'waiting' | 'reviewed'
export type SourceIssuer = {
  id: string; purpose: 'own_statements' | 'network_registry'; representativeUserId: string | null; networkName: string | null
  authorityReference: string; documentName: string; validFrom: string; validTo: string; registeredBy: string; registeredAt: string
  approved: boolean | null; decidedBy: string | null; reason: string | null; networkKeyId: string | null; networkRepresentationId: string | null; withdrawnAt: string | null
}
export type SourceStatementOverview = {
  reviewers: Array<{ userId: string; permission: string }>
  networks: Array<{ actorId: string; name: string; edielId: string; gridAreaCode: string; registrySourceCurrent: boolean }>
  issuers: SourceIssuer[]
  balanceAgreements: Array<{ id: string; brpEdielId: string; reference: string; documentName: string; validFrom: string; validTo: string | null; registeredBy: string }>
  registryExtracts: Array<{ id: string; brpEdielId: string; networks: Array<{ gridAreaCode: string; edielId: string }>; registryVersion: string; sourceReference: string; documentName: string; registeredBy: string; approved: boolean | null }>
  contracts: Array<{
    contractId: string; contractNumber: string | null; customerId: string; customerNumber: string | null; startDate: string | null; gridAreaCode: string | null; gridOwnerEdielId: string | null
    requestedMethod: StatementState; requestedMethodArtifactId: string | null
    customerMasterdata: StatementState; customerMasterdataArtifactId: string | null
    balanceResponsible: StatementState; balanceResponsibleArtifactId: string | null
  }>
}

const OTHER_PERSON = 'En annan person måste godkänna. Den som registrerade uppgiften, eller som själv är utfärdaren, kan inte göra det.'
const RIGHTS = 'Du saknar behörigheten som krävs i bolaget. Plattformens administratör ger behörigheten.'
const DECIDED = 'Det är redan avgjort. Ladda om sidan.'
const REFUSALS: Record<string, string> = {
  protected_customer_handler_required: 'Kunden har skyddade uppgifter. Bara en medarbetare med den behörigheten kan lämna uppgiften.',
  source_statement_member_required: 'Du måste vara inloggad som aktiv medlem i bolaget. Plattformens administratör kan inte lämna uppgifter åt bolaget.',
  source_statement_permission_required: RIGHTS,
  source_statement_platform_admin_required: 'Bara plattformens administratör kan utse granskare.',
  source_statement_reviewer_member_required: 'Granskaren måste vara aktiv medlem i bolaget.',
  source_statement_pdf_required: 'Välj dokumentet som pdf, högst 10 MB.',
  source_statement_issuer_incomplete: 'Fyll i referens och giltighetstid. Slutdatumet får inte ha passerat.',
  source_statement_representative_required: 'Välj en person som är aktiv medlem i bolaget.',
  source_statement_network_key_required: 'Välj nätägaren och fyll i nyckeln och registerversionen exakt som nätägaren har lämnat dem.',
  source_statement_registration_missing: 'Registreringen finns inte längre. Ladda om sidan.',
  source_statement_other_person_required: OTHER_PERSON,
  source_statement_reason_required: 'Skriv vad du har kontrollerat eller varför.',
  source_statement_already_decided: DECIDED,
  source_statement_issuer_expired: 'Bemyndigandets giltighetstid har passerat. Registrera ett nytt.',
  source_statement_company_ediel_identity_required: 'Bolaget saknar en entydig Ediel-identitet i den här miljön. Plattformens administratör registrerar den under Starta bolag i drift.',
  source_statement_balance_agreement_incomplete: 'Fyll i den balansansvarigas Ediel-ID (fem siffror), avtalets referens och datum.',
  source_statement_balance_agreement_already_registered: 'Samma avtal registrerades nyss.',
  source_statement_registry_extract_incomplete: 'Fyll i registerutdragets källa och version och välj minst ett nätområde.',
  source_statement_balance_actor_not_verified: 'Den balansansvariga finns inte som kontrollerad aktör i plattformens aktörsregister. Plattformens administratör lägger in och kontrollerar aktören först.',
  source_statement_registry_actor_changed: 'Den balansansvariga eller nätägaren är inte längre en kontrollerad aktör med rätt roll i plattformens aktörsregister. Utdraget är inte godkänt. Plattformens administratör rättar aktören först; är rollen borta ska utdraget avslås.',
  source_statement_grid_area_not_verified: 'Nätområdet har ingen entydig, kontrollerad nätägare bland bolagets mätpunkter. Rätta mätpunktens nätägare först.',
  source_statement_kind_required: 'Välj vilken uppgift som lämnas.',
  source_statement_contract_missing: 'Avtalet hittades inte i bolaget.',
  source_statement_issuer_required: 'Du är inte bolagets godkända utfärdare i den här miljön. Bara personen i det godkända bemyndigandet kan lämna uppgiften.',
  source_statement_balance_agreement_required: 'Registrera bolagets avtal med den balansansvariga först. Det måste gälla på startdagen.',
  source_statement_registry_extract_required: 'Det saknas ett godkänt registerutdrag för den balansansvariga i avtalets nätområde.',
  source_statement_contract_not_ready: 'Avtalet är inte klart för uppgiften. Kontrollera att det är signerat, att originalet är arkiverat och att mätpunkten har anläggnings-ID, nätområde och nätägare.',
  source_statement_network_registry_required: 'Nätägarens underlag för nätregistret saknas eller har gått ut. Nätägaren måste lämna det, se Nätregister.',
  source_statement_method_required: 'Välj mätmetod enligt avtalet.',
  source_statement_customer_address_required: 'Kundens namn, person- eller organisationsnummer eller registrerade adress saknas på kundkortet. Rätta det där först.',
  source_statement_customer_already_current: 'Kundens uppgifter är redan lämnade och har inte ändrats.',
  source_statement_customer_replace_required: 'Det finns redan en lämnad uppgift om kunden. Markera att den nya ska ersätta den.',
  source_statement_not_accepted: 'Mottagningen godtog inte uppgiften. Ingenting sparades. Kontrollera att bemyndigandet fortfarande gäller.',
}

export function sourceStatementErrorText(error: unknown): string {
  return userFacingMessage(error, { context: 'source-statements', known: REFUSALS, fallback: 'Uppgiften kunde inte sparas. Försök igen.' })
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

/** Commands run as the signed-in person: the database refuses anyone acting for somebody else. */
export async function callSourceStatement<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const client = await createSupabaseServerClient()
  const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)(name, args)
  if (error) throw error
  return data as T
}

export async function loadSourceStatementOverview(companyId: string, environment: EdielEnvironment): Promise<SourceStatementOverview> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)('gridex_source_statement_overview_v1', { p_company_id: companyId, p_environment: environment })
  if (error) throw error
  return data as SourceStatementOverview
}

/** The archived original of the signed agreement, or null when it is missing or no longer matches its checksum. */
export async function readSignedAgreement(companyId: string, contractId: string): Promise<Buffer | null> {
  const contract = await tenantSelect(companyId, 'customer_contracts', 'document_sha256').eq('id', contractId).maybeSingle()
  if (contract.error) throw contract.error
  const sha256 = (contract.data as { document_sha256?: string | null } | null)?.document_sha256
  if (!sha256) return null
  const document = await tenantSelect(companyId, 'customer_contract_documents', 'storage_bucket,storage_path')
    .eq('customer_contract_id', contractId).eq('document_type', 'signed_contract_pdf').eq('document_sha256', sha256).not('verified_at', 'is', null).order('id').limit(1).maybeSingle()
  if (document.error) throw document.error
  const row = document.data as unknown as { storage_bucket: string; storage_path: string } | null
  if (!row?.storage_path) return null
  const file = await supabaseService.storage.from(row.storage_bucket).download(row.storage_path)
  if (file.error) throw file.error
  const bytes = Buffer.from(await file.data.arrayBuffer())
  return createHash('sha256').update(bytes).digest('hex') === sha256 ? bytes : null
}

/** An uploaded document behind a registration in this company, or null. */
export async function readSourceStatementDocument(companyId: string, documentId: string): Promise<{ name: string; bytes: Buffer } | null> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)('gridex_read_source_authority_document_v1', { p_company_id: companyId, p_document_id: documentId })
  if (error) throw error
  const row = data as { name: string; base64: string } | null
  return row ? { name: row.name, bytes: Buffer.from(row.base64, 'base64') } : null
}
