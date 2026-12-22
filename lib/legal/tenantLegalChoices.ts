import { canonicalLegalModuleLabel, isCanonicalLegalModule } from '@/lib/legal/canonicalModules'
import { legalTextErrorMessage } from '@/lib/legal/legalTextErrors'
import { listPublishedPlatformLegalTemplates } from '@/lib/legal/platformLegalTemplates'
import { unknownLegalFields } from '@/lib/legal/textComparison'
import { isWithdrawalTextModule, WITHDRAWAL_STANDARD_REQUIRED, type WithdrawalTextProblem } from '@/lib/legal/withdrawalText'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export const LEGAL_CHOICES = ['standard', 'standard_with_addendum', 'own_replacement'] as const
export type LegalChoice = (typeof LEGAL_CHOICES)[number]
export const LEGAL_CHOICE_LABELS: Record<LegalChoice, string> = {
  standard: 'Standardtext',
  standard_with_addendum: 'Standardtext med bolagets tillägg',
  own_replacement: 'Bolagets egen hela text',
}

/** The fields the database fills in (gridex_render_legal_document). */
export const RENDERED_LEGAL_FIELDS = [
  'company_name', 'legal_name', 'brand_name', 'organization_number', 'org_number', 'company_address',
  'customer_service_email', 'support_email', 'phone', 'website', 'complaints_email', 'data_protection_email',
  'billing_information', 'dispute_resolution_information',
] as const

export type CompanyLegalChoice = {
  id: string
  module_key: string
  contract_product_id: string | null
  customer_type: string | null
  choice: LegalChoice
  tenant_legal_override_id: string | null
  valid_from: string
  created_at: string
}
export type CompanyLegalText = { id: string; module_key: string; version_label: string | null; title: string; original_id: string | null }
export type CompanyLegalOriginal = {
  id: string; module_key: string; file_name: string; content_sha256: string; sender: string; received_on: string; mandate: string
}
export type OfferLegalStatus = {
  company_id: string
  offer_kind: 'website' | 'internal'
  offer_id: string
  offer_name: string | null
  contract_product_id: string | null
  customer_type: string
  required_modules: string[]
  legal_bundle_version_id: string
  outdated_modules: string[]
  /** Why signing links for the offer are refused; null when they are not. */
  withdrawal_problem: WithdrawalTextProblem | null
}

type Read<T> = PromiseLike<{ data: T[] | null; error: unknown }>

async function rows<T>(read: unknown): Promise<T[]> {
  const { data, error } = await (read as Read<T>)
  if (error) throw error
  return data ?? []
}

/** Published offers and whether their locked text still is the text that applies. Every company when none is given. */
export async function listPublishedOfferLegalStatus(companyId: string | null): Promise<OfferLegalStatus[]> {
  return rows<OfferLegalStatus>(supabaseService.rpc('gridex_published_offer_legal_status_v1', { p_company_id: companyId }))
}

export async function loadCompanyLegalChoices(companyId: string) {
  const db = tenantDb(companyId)
  const ordered = (table: string, columns: string, order: string) =>
    (db.from(table).select(columns) as { order: (column: string, options: { ascending: boolean }) => unknown }).order(order, { ascending: false })
  const [choices, texts, originals, products, offers, templates] = await Promise.all([
    rows<CompanyLegalChoice>(ordered('tenant_legal_module_choices',
      'id,module_key,contract_product_id,customer_type,choice,tenant_legal_override_id,valid_from,created_at', 'created_at')),
    rows<CompanyLegalText>(ordered('tenant_legal_overrides', 'id,module_key,version_label,title,original_id', 'created_at')),
    rows<CompanyLegalOriginal>(ordered('tenant_legal_originals',
      'id,module_key,file_name,content_sha256,sender,received_on,mandate', 'created_at')),
    rows<{ id: string; name: string; status: string }>(ordered('contract_products', 'id,name,status', 'created_at')),
    listPublishedOfferLegalStatus(companyId),
    listPublishedPlatformLegalTemplates(),
  ])
  return {
    choices, texts, originals, offers,
    products: products.filter((product) => product.status !== 'archived').map(({ id, name }) => ({ id, name })),
    templates: templates.map(({ id, type, version, title, body }) => ({ id, type, version, title, body })),
  }
}

const KNOWN_ERRORS: Record<string, string> = {
  tenant_legal_version_conflict: 'Versionen finns redan med en annan text, ett annat sätt eller ett annat original. Ange ett nytt versionsnamn.',
  tenant_legal_version_not_reusable: 'Versionen är redan publicerad eller arkiverad. Ange ett nytt versionsnamn.',
  tenant_legal_version_required: 'Ange ett versionsnamn.',
  legal_choice_standard_missing: 'Avtalsdelen saknar publicerad standardtext. Publicera standardtexten först eller välj en egen hel text.',
  withdrawal_standard_required: WITHDRAWAL_STANDARD_REQUIRED,
  legal_choice_product_not_in_company: 'En vald produkt hör inte till bolaget. Ladda om sidan.',
  legal_choice_original_not_in_company: 'Originalet hör inte till bolaget och avtalsdelen. Välj ett annat original.',
  legal_original_received_date_invalid: 'Ange dagen då originalet togs emot. Den kan inte ligga framåt i tiden.',
}

export function legalChoiceErrorMessage(error: unknown, fallback: string): string {
  return legalTextErrorMessage(error, { fallback, context: 'tenant-legal-choices', known: KNOWN_ERRORS })
}

export type LegalChoiceInput = {
  companyId: string
  moduleKey: string
  choice: string
  productIds: string[]
  customerType: string | null
  validFrom: Date | null
  version: string
  title: string
  body: string
  baseTemplateVersionId: string | null
  originalId: string | null
  actorUserId: string
}

/** Saves, publishes and applies the chosen text in one database transaction; the message describes the stored result. */
export async function applyCompanyLegalChoice(input: LegalChoiceInput): Promise<{ message: string }> {
  if (!isCanonicalLegalModule(input.moduleKey)) throw new Error('Välj avtalsdel.')
  const choice = LEGAL_CHOICES.find((value) => value === input.choice)
  if (!choice) throw new Error('Välj om standardtexten, standardtexten med tillägg eller en egen hel text ska gälla.')
  if (choice === 'own_replacement' && isWithdrawalTextModule(input.moduleKey)) throw new Error(WITHDRAWAL_STANDARD_REQUIRED)
  if (input.customerType && !['private', 'business'].includes(input.customerType)) throw new Error('Välj kundslag.')
  const withText = choice !== 'standard'
  if (withText) {
    if (!input.version.trim()) throw new Error('Ange ett versionsnamn.')
    if (!input.title.trim()) throw new Error('Ange rubrik.')
    if (!input.body.trim()) throw new Error('Ange text.')
    const unknown = unknownLegalFields(`${input.title}\n${input.body}`, RENDERED_LEGAL_FIELDS)
    if (unknown.length > 0) throw new Error(`Texten har fält som inte kan fyllas i: ${unknown.join(', ')}. Ta bort dem eller skriv texten i stället.`)
  }
  const { data, error } = await supabaseService.rpc('gridex_apply_tenant_legal_choice_v1', {
    p_company_id: input.companyId,
    p_module_key: input.moduleKey,
    p_choice: choice,
    p_contract_product_ids: input.productIds,
    p_customer_type: input.customerType,
    p_valid_from: input.validFrom?.toISOString() ?? null,
    p_version_label: withText ? input.version : null,
    p_title: withText ? input.title : null,
    p_body: withText ? input.body : null,
    p_base_template_version_id: choice === 'standard_with_addendum' ? input.baseTemplateVersionId : null,
    p_original_id: withText ? input.originalId : null,
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  const stored = (data ?? {}) as Record<string, unknown>
  if (stored.company_id !== input.companyId || stored.module_key !== input.moduleKey || stored.choice !== choice
    || (withText && stored.status !== 'published')) {
    throw new Error('Valet kunde inte bekräftas. Ladda om sidan och kontrollera vad som gäller.')
  }
  const label = canonicalLegalModuleLabel(input.moduleKey)
  const text = withText ? `${LEGAL_CHOICE_LABELS[choice]}, version ${String(stored.version_label)}` : LEGAL_CHOICE_LABELS[choice]
  return { message: `${label}: ${text} är sparad. Publicerade erbjudanden och tecknade avtal är oförändrade; listan visar vilka erbjudanden som behöver publiceras om.` }
}

export async function saveCompanyLegalOriginal(input: {
  companyId: string; moduleKey: string; file: File; sender: string; receivedOn: string; mandate: string; actorUserId: string
}): Promise<{ message: string }> {
  if (!isCanonicalLegalModule(input.moduleKey)) throw new Error('Välj avtalsdel.')
  if (input.file.size === 0) throw new Error('Välj en fil.')
  if (input.file.size > 10 * 1024 * 1024) throw new Error('Filen är för stor. Den får vara högst 10 MB.')
  if (input.sender.trim().length < 2) throw new Error('Ange vem som skickade originalet.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn)) throw new Error('Ange dagen då originalet togs emot.')
  if (input.mandate.trim().length < 2) throw new Error('Ange vem hos bolaget som har godkänt villkoren och med vilken rätt.')
  const { data, error } = await supabaseService.rpc('gridex_save_tenant_legal_original_v1', {
    p_company_id: input.companyId,
    p_module_key: input.moduleKey,
    p_file_name: input.file.name,
    p_mime_type: input.file.type || 'application/octet-stream',
    p_content_base64: Buffer.from(await input.file.arrayBuffer()).toString('base64'),
    p_sender: input.sender,
    p_received_on: input.receivedOn,
    p_mandate: input.mandate,
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  if ((data as { company_id?: string } | null)?.company_id !== input.companyId) {
    throw new Error('Originalet kunde inte bekräftas. Ladda om sidan och kontrollera listan.')
  }
  return { message: `Originalet ${input.file.name} är sparat.` }
}

export async function loadCompanyLegalOriginal(companyId: string, originalId: string): Promise<{ fileName: string; content: ArrayBuffer } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(originalId)) return null
  const found = await rows<{ file_name: string; content: string }>(
    (tenantDb(companyId).from('tenant_legal_originals').select('file_name,content') as { eq: (column: string, value: string) => unknown }).eq('id', originalId))
  if (!found[0]) return null
  // PostgREST answers bytea as \x followed by hex.
  const bytes = Buffer.from(found[0].content.replace(/^\\x/, ''), 'hex')
  const content = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(content).set(bytes)
  return { fileName: found[0].file_name, content }
}
