/**
 * Reading and writing the company settings the contract templates print
 * (companySettingsRules.ts). Reads are bound to the one company; the write goes
 * through gridex_update_company_contract_document_settings_v1 (20261224750000),
 * which checks the owner, the values and writes the audit row. Database
 * refusals become Swedish messages; raw database text never leaves this module.
 */
import 'server-only'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS,
  CONTRACT_DOCUMENT_PRODUCT_LABELS,
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import {
  CONTRACT_DOCUMENT_COMPANY_SETTINGS,
  contractDocumentCompanySetting,
  contractDocumentCompanySettingApplicabilityText,
  validateContractDocumentCompanySettings,
  type ContractDocumentCompanySettingKey,
  type ContractDocumentCompanySettings,
} from './companySettingsRules'

const SETTINGS_COLUMNS = 'id,contract_withdrawal_info_url,contract_district_court,contract_payment_method'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string | null } | null }>
// The writer is newer than the generated database types.
const rpc = (name: string, args: Record<string, unknown>) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

const MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  contract_document_template_service_role_required: 'Avtalsinställningarna kunde inte sparas: fel databasbehörighet.',
  contract_document_template_scope_required: 'Bolag och användare krävs för att ändra avtalsinställningarna.',
  contract_document_template_company_not_operational:
    'Bolaget måste vara aktivt eller under onboarding för att avtalsinställningarna ska kunna ändras.',
  contract_document_template_owner_required: 'Bara bolagets ägare kan ändra avtalsinställningarna.',
  company_contract_document_settings_company_not_found: 'Bolaget finns inte.',
  company_contract_document_settings_invalid: 'Rätta de markerade fälten och spara igen.',
  company_contract_document_settings_read_failed: 'Avtalsinställningarna kunde inte läsas.',
  company_contract_document_settings_save_failed: 'Avtalsinställningarna kunde inte sparas. Försök igen.',
})

/** Database messages that name one refused setting (the writer's errors and the column constraints). */
const SETTING_ERRORS: readonly { pattern: RegExp; key: ContractDocumentCompanySettingKey }[] = [
  { pattern: /company_contract_document_settings_withdrawal_url_invalid|companies_contract_withdrawal_info_url_check/, key: 'withdrawalInfoUrl' },
  { pattern: /company_contract_document_settings_district_court_invalid|companies_contract_district_court_check/, key: 'districtCourt' },
  { pattern: /company_contract_document_settings_payment_method_invalid|companies_contract_payment_method_check/, key: 'paymentMethod' },
]

export class ContractDocumentCompanySettingsError extends Error {
  readonly code: string
  readonly fieldErrors: Partial<Record<ContractDocumentCompanySettingKey, string>>

  constructor(code: string, fieldErrors: Partial<Record<ContractDocumentCompanySettingKey, string>> = {}) {
    super(MESSAGES[code] ?? MESSAGES.company_contract_document_settings_save_failed)
    this.name = 'ContractDocumentCompanySettingsError'
    this.code = MESSAGES[code] ? code : 'company_contract_document_settings_save_failed'
    this.fieldErrors = fieldErrors
  }
}

function settingsError(error: { message?: string | null } | null | undefined): ContractDocumentCompanySettingsError {
  const message = error?.message ?? ''
  const refused = SETTING_ERRORS.find((item) => item.pattern.test(message))
  if (refused) {
    return new ContractDocumentCompanySettingsError('company_contract_document_settings_invalid', {
      [refused.key]: contractDocumentCompanySetting(refused.key).invalidMessage,
    })
  }
  const code = Object.keys(MESSAGES).find((candidate) => message.includes(candidate))
  return new ContractDocumentCompanySettingsError(code ?? 'company_contract_document_settings_save_failed')
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function requireCompany(companyId: string | null | undefined): string {
  const id = companyId?.trim()
  if (!id) throw new ContractDocumentCompanySettingsError('contract_document_template_scope_required')
  return id
}

/** The three settings of the company (null when not set). */
export async function loadContractDocumentCompanySettings(companyId: string): Promise<ContractDocumentCompanySettings> {
  const id = requireCompany(companyId)
  // The company row itself has no company_id column; the read is bound to the one company id.
  const { data, error } = await tenantDb(id).unscoped().from('companies').select(SETTINGS_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new ContractDocumentCompanySettingsError('company_contract_document_settings_read_failed')
  const row = (data ?? null) as Record<string, unknown> | null
  if (!row) throw new ContractDocumentCompanySettingsError('company_contract_document_settings_company_not_found')
  return {
    withdrawalInfoUrl: text(row.contract_withdrawal_info_url),
    districtCourt: text(row.contract_district_court),
    paymentMethod: text(row.contract_payment_method),
  }
}

export type ContractDocumentCompanySettingUse = {
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  label: string
  status: 'published' | 'draft'
}

/**
 * The company's templates whose published version or draft prints each
 * setting (its field is in the version's field keys).
 */
export async function loadContractDocumentCompanySettingUses(
  companyId: string,
): Promise<Record<ContractDocumentCompanySettingKey, ContractDocumentCompanySettingUse[]>> {
  const id = requireCompany(companyId)
  const [templates, versions] = await Promise.all([
    tenantSelect(id, 'contract_document_templates', 'id,company_id,product_key,customer_kind'),
    tenantSelect(id, 'contract_document_template_versions', 'template_id,company_id,status,field_keys').in('status', ['draft', 'published']),
  ])
  if (templates.error || versions.error) throw new ContractDocumentCompanySettingsError('company_contract_document_settings_read_failed')
  const templateById = new Map<string, { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind }>()
  for (const row of (templates.data ?? []) as unknown as Record<string, unknown>[]) {
    if (row.company_id !== id || !isContractDocumentProductKey(row.product_key) || !isContractDocumentCustomerKind(row.customer_kind)) continue
    templateById.set(String(row.id), { productKey: row.product_key, customerKind: row.customer_kind })
  }
  const uses = Object.fromEntries(CONTRACT_DOCUMENT_COMPANY_SETTINGS.map((setting) => [setting.key, [] as ContractDocumentCompanySettingUse[]])) as
    Record<ContractDocumentCompanySettingKey, ContractDocumentCompanySettingUse[]>
  const rows = ((versions.data ?? []) as unknown as Record<string, unknown>[])
    .filter((row) => row.company_id === id && (row.status === 'published' || row.status === 'draft'))
    // Published first, so a template with both is listed as published.
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'published' ? -1 : 1))
  for (const row of rows) {
    const template = templateById.get(String(row.template_id))
    if (!template) continue
    const fieldKeys = Array.isArray(row.field_keys) ? row.field_keys : []
    for (const setting of CONTRACT_DOCUMENT_COMPANY_SETTINGS) {
      if (!fieldKeys.includes(setting.field)) continue
      const list = uses[setting.key]
      if (list.some((use) => use.productKey === template.productKey && use.customerKind === template.customerKind)) continue
      list.push({
        ...template,
        label: `${CONTRACT_DOCUMENT_PRODUCT_LABELS[template.productKey]}, ${CONTRACT_DOCUMENT_CUSTOMER_KIND_LABELS[template.customerKind].toLowerCase()}`,
        status: row.status as 'published' | 'draft',
      })
    }
  }
  return uses
}

export type SavedContractDocumentCompanySettings = {
  values: ContractDocumentCompanySettings
  unchanged: boolean
  changedSettings: ContractDocumentCompanySettingKey[]
}

/**
 * Saves the three settings for the company as the acting owner. Values are
 * trimmed and an empty value clears the setting; invalid values are refused
 * with a Swedish message per setting before the database is asked.
 */
export async function updateContractDocumentCompanySettings(input: {
  companyId: string
  actorUserId: string
  values: Partial<Record<ContractDocumentCompanySettingKey, unknown>>
}): Promise<SavedContractDocumentCompanySettings> {
  const companyId = requireCompany(input.companyId)
  if (!input.actorUserId?.trim()) throw new ContractDocumentCompanySettingsError('contract_document_template_scope_required')
  const validation = validateContractDocumentCompanySettings(input.values)
  if (Object.keys(validation.errors).length) {
    throw new ContractDocumentCompanySettingsError('company_contract_document_settings_invalid', validation.errors)
  }
  // The payment text is derived from the company's payment methods. The database ignores the value; the current
  // text is sent so that nothing is cleared where 20261224940000 is not applied yet.
  const current = await loadContractDocumentCompanySettings(companyId)
  const { data, error } = await rpc('gridex_update_company_contract_document_settings_v1', {
    p_company_id: companyId,
    p_actor_user_id: input.actorUserId,
    p_withdrawal_info_url: validation.values.withdrawalInfoUrl,
    p_district_court: validation.values.districtCourt,
    p_payment_method: current.paymentMethod,
  })
  if (error) throw settingsError(error)
  const row = (data ?? {}) as Record<string, unknown>
  const columns = Array.isArray(row.changed_fields) ? row.changed_fields : []
  return {
    values: {
      withdrawalInfoUrl: text(row.contract_withdrawal_info_url),
      districtCourt: text(row.contract_district_court),
      paymentMethod: text(row.contract_payment_method),
    },
    unchanged: row.unchanged === true,
    changedSettings: CONTRACT_DOCUMENT_COMPANY_SETTINGS.filter((setting) => columns.includes(setting.column)).map((setting) => setting.key),
  }
}

export type ContractDocumentCompanySettingsView = {
  values: ContractDocumentCompanySettings
  uses: Record<ContractDocumentCompanySettingKey, { key: string; label: string; status: 'published' | 'draft'; current: boolean }[]>
  applicability: Record<ContractDocumentCompanySettingKey, string>
}

/**
 * What the settings section shows: the values, the company's templates that
 * print each setting (marking the template open in the editor) and where the
 * setting may be used.
 */
export async function loadContractDocumentCompanySettingsView(
  companyId: string,
  current?: { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind } | null,
): Promise<ContractDocumentCompanySettingsView> {
  const [values, uses] = await Promise.all([loadContractDocumentCompanySettings(companyId), loadContractDocumentCompanySettingUses(companyId)])
  const view = {} as ContractDocumentCompanySettingsView['uses']
  const applicability = {} as ContractDocumentCompanySettingsView['applicability']
  for (const setting of CONTRACT_DOCUMENT_COMPANY_SETTINGS) {
    view[setting.key] = uses[setting.key].map((use) => ({
      key: `${use.productKey}.${use.customerKind}`,
      label: use.label,
      status: use.status,
      current: current?.productKey === use.productKey && current?.customerKind === use.customerKind,
    }))
    applicability[setting.key] = contractDocumentCompanySettingApplicabilityText(setting.key)
  }
  return { values, uses: view, applicability }
}
