/**
 * Plan 20261219 avtalsmallar, step C (staff): preview the filled contract template before the
 * signing link is sent, list what is missing, and adjust the values the template prints.
 *
 * Which inputs are offered follows the published template's own field keys (the registry), so
 * no product key is named here. Every edit goes through the contract's existing update path:
 *   - a bound unsigned contract (offer, price plan or price snapshot): the unsigned-edit command
 *     (gridex_edit_unsigned_customer_contract_v1) through saveContractWithFeedbackAction; a price
 *     change creates a new binding and price snapshot, needs a reason and revokes open links;
 *   - an unbound draft: the full draft update (updateContractAction) with every stored value kept;
 *   - the business representative: setContractBusinessRepresentativeAction.
 * Signed contracts are never editable here.
 */
import 'server-only'

import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import type { ContractDocumentMissingValue } from './templateDocumentValues'
import { CONTRACT_SEND_FACILITY_LABELS, type ContractSendFacility, type ContractSendFacilityValues } from './contractSendFacility'
import { prepareContractTemplateDocument } from './contractTemplateSigning'
import { storedContractMixShares } from './documentFields'
import { usesAtomicUnsignedEdit } from './revision'
import type { CustomerContractRow } from './types'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

/** Staff message when the signing invitation is held for an unverified sender domain. */
export const SIGNATURE_INVITATION_HELD_WARNING = 'Signeringslänken är skapad men mejlet till kunden har inte skickats. '
  + 'Kunders mejl skickas bara från bolagets verifierade avsändardomän och den är inte verifierad ännu. '
  + 'Verifiera domänen i bolagets e-postinställningar och skicka sedan en ny signeringslänk.'

/**
 * Staff message after a send with facility values that differ from the site (plan §11 seam).
 * Until the write-back is built they are printed in the contract only; null when nothing differs.
 */
export function contractSendFacilityStaffNotice(facility: ContractSendFacility | null): string | null {
  if (!facility || facility.changes.length === 0) return null
  const fields = facility.changes.map((change) => CONTRACT_SEND_FACILITY_LABELS[change.field].toLocaleLowerCase('sv-SE'))
  return `Avtalet skickades med de anläggningsuppgifter du angav (${fields.join(', ')}). `
    + 'De sparas inte automatiskt på anläggningen ännu. Uppdatera anläggningen på kundkortet så att leverantörsbytet använder samma uppgifter.'
}

export type ContractTemplateEditKind = 'decimal' | 'integer' | 'date' | 'discount_unit' | 'portfolio'

type EditSource = {
  name: string
  label: string
  kind: ContractTemplateEditKind
  /** Shown when the published template prints any of these fields. */
  templateFields: readonly string[]
  /** The unsigned-edit command can change it on a bound contract. */
  boundEditable: boolean
}

/** The contract columns behind template fields, in form order. */
export const CONTRACT_TEMPLATE_EDIT_SOURCES: readonly EditSource[] = Object.freeze([
  { name: 'spot_markup_ore_per_kwh', label: 'Påslag (öre/kWh, exkl. moms)', kind: 'decimal', templateFields: ['pris.paslag'], boundEditable: true },
  { name: 'monthly_fee_sek', label: 'Månadsavgift (kr/månad, exkl. moms)', kind: 'decimal', templateFields: ['pris.manadsavgift'], boundEditable: true },
  { name: 'fixed_price_ore_per_kwh', label: 'Fast elpris (öre/kWh, exkl. moms)', kind: 'decimal', templateFields: ['pris.fast_elpris'], boundEditable: true },
  { name: 'fixed_share_percent', label: 'Fast andel (%)', kind: 'decimal', templateFields: ['pris.fast_andel'], boundEditable: false },
  { name: 'managed_share_percent', label: 'Förvaltad andel (%)', kind: 'decimal', templateFields: ['pris.forvaltad_andel'], boundEditable: false },
  { name: 'portfolio_id', label: 'Portfölj', kind: 'portfolio', templateFields: ['pris.inkopsportfolj'], boundEditable: false },
  { name: 'discount_value', label: 'Kampanj: värde', kind: 'decimal', templateFields: ['pris.kampanj'], boundEditable: false },
  { name: 'discount_unit', label: 'Kampanj: enhet', kind: 'discount_unit', templateFields: ['pris.kampanj'], boundEditable: false },
  { name: 'discount_months', label: 'Kampanj: antal månader', kind: 'integer', templateFields: ['pris.kampanj', 'pris.kampanjperiod'], boundEditable: false },
  { name: 'binding_months', label: 'Avtalstid/bindning (månader, tomt = tills vidare)', kind: 'integer', templateFields: ['avtal.bindning_manader', 'avtal.slutdatum'], boundEditable: true },
  { name: 'starts_at', label: 'Planerad leveransstart', kind: 'date', templateFields: ['avtal.leveransstart'], boundEditable: true },
  { name: 'notice_days', label: 'Uppsägningstid (dagar)', kind: 'integer', templateFields: ['avtal.uppsagningstid'], boundEditable: false },
])

export type ContractTemplateEditField = {
  name: string
  label: string
  kind: ContractTemplateEditKind
  value: string
  /** False when this contract's update path cannot change it (shown read-only with the reason). */
  editable: boolean
}

export type ContractTemplateStaffView =
  | { status: 'no_template' }
  | { status: 'signed' }
  | {
    status: 'missing_values' | 'ready'
    templateTitle: string
    templateVersionNumber: number
    missing: ContractDocumentMissingValue[]
    /** The filled document as the customer will see it (identities masked); null while values are missing. */
    html: string | null
    documentSha256: string | null
    editPath: 'unsigned_edit' | 'draft_update'
    expectedUpdatedAt: string
    fields: ContractTemplateEditField[]
    /** Why some fields are read-only on this contract, in Swedish; null when all are editable. */
    readOnlyNote: string | null
    portfolios: Array<{ id: string; name: string }>
    representative: { name: string; personalNumber: string } | null
    /** An offer- or catalogue-bound contract needs a reason for a price change. */
    reasonRequired: boolean
    /** The stored facility values, to prefill the send form's facility fields (plan §11 seam). */
    facility: ContractSendFacilityValues
    /**
     * True when the only missing value is the facility address, which staff can complete in the
     * send form (ContractSendFacilityFields): the send form stays available.
     */
    facilityCompletableAtSend: boolean
  }

const SEALED = new Set(['signed', 'active', 'terminated', 'cancelled', 'expired'])

export function contractTemplateEditable(row: Pick<CustomerContractRow, 'status' | 'signed_at' | 'locked_at'>): boolean {
  return !row.signed_at && !row.locked_at && !SEALED.has(row.status)
}

function text(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

/** The stored value of an edit source on the contract row, as a form value. */
export function contractTemplateFieldValue(row: CustomerContractRow, name: string): string {
  const shares = storedContractMixShares(row.price_snapshot)
  switch (name) {
    case 'fixed_share_percent': return shares ? text(shares.fixedPercent) : ''
    case 'managed_share_percent': return shares ? text(shares.portfolioPercent) : ''
    case 'portfolio_id': return shares?.portfolioId ?? ''
    case 'starts_at': return typeof row.starts_at === 'string' ? row.starts_at.slice(0, 10) : ''
    default: return text((row as Record<string, unknown>)[name])
  }
}

/**
 * The staff preview of the template document for one contract in `companyId`. `no_template`
 * means the existing flow applies unchanged.
 */
export async function loadContractTemplateStaffView(input: {
  companyId: string
  contract: CustomerContractRow
}): Promise<ContractTemplateStaffView> {
  const { companyId, contract } = input
  if (contract.company_id !== companyId) throw new Error('contract_template_company_mismatch')
  if (!contractTemplateEditable(contract)) return { status: 'signed' }
  const prepared = await prepareContractTemplateDocument({ companyId, contractId: contract.id })
  if (prepared.status === 'no_template') return { status: 'no_template' }
  const printed = new Set(prepared.template.fieldKeys)
  const bound = usesAtomicUnsignedEdit(contract)
  const fields = CONTRACT_TEMPLATE_EDIT_SOURCES
    .filter((source) => source.templateFields.some((key) => printed.has(key)))
    .map((source) => ({
      name: source.name, label: source.label, kind: source.kind,
      value: contractTemplateFieldValue(contract, source.name),
      editable: !bound || source.boundEditable,
    }))
  const portfolios = fields.some((field) => field.kind === 'portfolio')
    ? await loadActivePortfolios(companyId)
    : []
  return {
    status: prepared.status,
    templateTitle: prepared.template.title,
    templateVersionNumber: prepared.template.versionNumber,
    missing: prepared.status === 'missing_values' ? prepared.missing : [],
    html: prepared.status === 'ready' ? renderContractDocumentHtml(prepared.document, { checkboxes: {} }) : null,
    documentSha256: prepared.status === 'ready' ? prepared.document.documentSha256 : null,
    editPath: bound ? 'unsigned_edit' : 'draft_update',
    expectedUpdatedAt: contract.updated_at,
    fields,
    readOnlyNote: fields.some((field) => !field.editable)
      ? 'Avtalet är bundet till en prisversion. Andelar, portfölj, kampanj och uppsägningstid i dagar ändras genom en ny avtalsversion.'
      : null,
    portfolios,
    representative: printed.has('kund.foretradare')
      ? { name: contract.business_representative_name ?? '', personalNumber: contract.business_representative_personal_number ?? '' }
      : null,
    reasonRequired: Boolean(contract.contract_offer_id || contract.public_contract_offer_id || contract.contract_publication_version_id || bound),
    facility: prepared.facility.values,
    facilityCompletableAtSend: prepared.status === 'missing_values'
      && prepared.missing.length > 0 && prepared.missing.every((item) => item.key === 'anlaggning.adress'),
  }
}

async function loadActivePortfolios(companyId: string): Promise<Array<{ id: string; name: string }>> {
  const { data, error } = await tenantSelect(companyId, 'portfolios', 'id,name,status').eq('status', 'active').order('name')
  if (error) throw new Error('contract_template_portfolios_read_failed')
  return ((data ?? []) as unknown as Array<{ id: string; name: string | null }>).map((row) => ({ id: row.id, name: row.name ?? row.id }))
}

/** Form fields the full draft update reads; every one is filled from the row so nothing is cleared. */
const DRAFT_ROW_FIELDS = [
  'contract_name', 'contract_type', 'status', 'site_id', 'metering_point_id', 'signed_at', 'starts_at', 'ends_at',
  'termination_notice_date', 'termination_reason', 'auto_renew_term_months', 'campaign_name', 'campaign_code', 'campaign_version',
  'price_version', 'terms_version', 'fixed_price_ore_per_kwh', 'spot_markup_ore_per_kwh', 'variable_fee_ore_per_kwh',
  'monthly_fee_sek', 'invoice_fee_sek', 'green_fee_mode', 'green_fee_value', 'discount_value', 'discount_unit',
  'start_fee_sek', 'admin_fee_sek', 'break_fee_sek', 'binding_months', 'notice_months',
] as const

/**
 * The form for the contract's own update path: the edited template fields over the stored row.
 * `edits` holds only the names of CONTRACT_TEMPLATE_EDIT_SOURCES. Returns an error message for a
 * field this contract's path cannot change.
 */
export function contractTemplateEditForm(
  row: CustomerContractRow,
  edits: Readonly<Record<string, string>>,
  meta: { customerId: string; editRequestId: string; overrideReason: string; acknowledgeCurrentTerms: boolean },
): { ok: true; form: FormData; changed: string[] } | { ok: false; field: string; message: string } {
  const bound = usesAtomicUnsignedEdit(row)
  const changed: string[] = []
  for (const source of CONTRACT_TEMPLATE_EDIT_SOURCES) {
    if (!Object.hasOwn(edits, source.name)) continue
    const next = edits[source.name].trim()
    if (next === contractTemplateFieldValue(row, source.name)) continue
    if (bound && !source.boundEditable) {
      return { ok: false, field: source.name, message: `${source.label} kan inte ändras på ett avtal som är bundet till en prisversion. Skapa en ny avtalsversion.` }
    }
    changed.push(source.name)
  }
  const form = new FormData()
  form.set('customer_id', meta.customerId)
  form.set('customer_contract_id', row.id)
  if (meta.overrideReason.trim()) form.set('override_reason', meta.overrideReason.trim())
  if (bound) {
    // A partial patch: only the changed fields; the command keeps everything else.
    form.set('edit_request_id', meta.editRequestId)
    form.set('expected_updated_at', row.updated_at)
    if (meta.acknowledgeCurrentTerms) form.set('acknowledge_current_terms', 'on')
    for (const name of changed) form.set(name, edits[name].trim())
    return { ok: true, form, changed }
  }
  // The draft update is a full update: every field it reads is sent, the stored value unless edited.
  for (const name of DRAFT_ROW_FIELDS) form.set(name, text((row as Record<string, unknown>)[name]))
  form.set('starts_at', contractTemplateFieldValue(row, 'starts_at'))
  if (typeof row.ends_at === 'string') form.set('ends_at', row.ends_at.slice(0, 10))
  if (row.vat_rate !== null && row.vat_rate !== undefined) form.set('vat_rate', String(row.vat_rate * 100))
  if (row.auto_renew_enabled) form.set('auto_renew_enabled', 'on')
  form.set('site_id', text(row.customer_site_id ?? row.site_id))
  const editsMix = changed.some((name) => ['fixed_share_percent', 'managed_share_percent', 'portfolio_id'].includes(name))
  if (editsMix) {
    for (const name of ['fixed_share_percent', 'managed_share_percent', 'portfolio_id']) {
      form.set(name, Object.hasOwn(edits, name) ? edits[name].trim() : contractTemplateFieldValue(row, name))
    }
  }
  for (const name of changed) form.set(name, edits[name].trim())
  return { ok: true, form, changed }
}

/**
 * Revokes the contract's open (unused, unrevoked) signing links in `companyId`, as a new link
 * does: their frozen document no longer matches the contract. Returns how many were revoked.
 */
export async function revokeOpenContractSigningLinks(input: { companyId: string; customerId: string; contractId: string }): Promise<number> {
  const { data, error } = await tenantUpdate(input.companyId, 'customer_contract_signature_requests', { revoked_at: new Date().toISOString() })
    .eq('customer_id', input.customerId)
    .eq('customer_contract_id', input.contractId)
    .is('used_at', null)
    .is('revoked_at', null)
    .select('id')
  if (error) throw new Error('Öppna signeringslänkar kunde inte återkallas. Kontrollera signeringshistoriken innan du skickar en ny länk.')
  return Array.isArray(data) ? data.length : 0
}
