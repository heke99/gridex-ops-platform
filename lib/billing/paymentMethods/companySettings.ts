/**
 * The payment methods a company offers. Reads are bound to the one company; the write goes through
 * gridex_save_company_payment_methods_v1 (20261222940000), which checks the actor's right, the
 * two-method rule and the version, derives the contract text and writes the audit row.
 */
import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isPaymentMethod, MINIMUM_PAYMENT_METHODS, PAYMENT_METHODS_LEGAL_REASON, paymentMethodsContractText, type PaymentMethod } from './catalog'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string | null } | null }>
// The function is newer than the generated database types.
const rpc = (name: string, args: Record<string, unknown>) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

const MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  company_payment_methods_two_required: `Välj minst två betalsätt. ${PAYMENT_METHODS_LEGAL_REASON}`,
  company_payment_methods_invalid: 'Listan innehåller ett okänt betalsätt eller samma betalsätt två gånger.',
  company_payment_methods_version_conflict: 'Någon annan har ändrat betalsätten. Läs om sidan och försök igen.',
  company_payment_methods_not_authorized: 'Du saknar behörighet att ändra bolagets betalsätt.',
  company_payment_methods_company_not_operational: 'Bolaget måste vara aktivt eller under uppstart för att betalsätten ska kunna ändras.',
  company_payment_methods_read_failed: 'Bolagets betalsätt kunde inte läsas.',
  company_payment_methods_save_failed: 'Betalsätten kunde inte sparas. Försök igen.',
})

export class CompanyPaymentMethodsError extends Error {
  readonly code: string
  constructor(code: string) {
    const known = MESSAGES[code] ? code : 'company_payment_methods_save_failed'
    super(MESSAGES[known])
    this.name = 'CompanyPaymentMethodsError'
    this.code = known
  }
}

export type CompanyPaymentMethodSettings = {
  methods: PaymentMethod[]
  /** 0 until the company has saved its list. */
  version: number
  updatedAt: string | null
}

export async function loadCompanyPaymentMethods(companyId: string): Promise<CompanyPaymentMethodSettings> {
  const { data, error } = await tenantSelect(companyId, 'company_payment_method_settings', 'company_id,methods,version,updated_at').maybeSingle()
  if (error) throw new CompanyPaymentMethodsError('company_payment_methods_read_failed')
  const row = (data ?? null) as unknown as Record<string, unknown> | null
  if (!row || row.company_id !== companyId) return { methods: [], version: 0, updatedAt: null }
  return {
    methods: Array.isArray(row.methods) ? row.methods.filter(isPaymentMethod) : [],
    version: Number(row.version),
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
  }
}

export type CompanyPaymentMethodsView = CompanyPaymentMethodSettings & {
  /** The text the contracts print today. */
  contractText: string | null
  /** The contract text is an earlier free text, not derived from the list. */
  contractTextIsLegacy: boolean
  meetsMinimum: boolean
  /** Customers whose method in use the company no longer offers. */
  customersOnWithdrawnMethods: number
}

export async function loadCompanyPaymentMethodsView(companyId: string): Promise<CompanyPaymentMethodsView> {
  const settings = await loadCompanyPaymentMethods(companyId)
  let withdrawn = tenantSelect(companyId, 'customer_payment_method_changes', 'id', { count: 'exact', head: true }).eq('status', 'active')
  if (settings.methods.length) withdrawn = withdrawn.not('method', 'in', `(${settings.methods.join(',')})`)
  const [company, customers] = await Promise.all([
    // The company row itself has no company_id column; the read is bound to the one company id.
    tenantDb(companyId).unscoped().from('companies').select('id,contract_payment_method').eq('id', companyId).maybeSingle(),
    withdrawn,
  ])
  if (company.error || customers.error) throw new CompanyPaymentMethodsError('company_payment_methods_read_failed')
  const contractText = ((company.data ?? null) as unknown as { contract_payment_method?: string | null } | null)?.contract_payment_method ?? null
  return {
    ...settings,
    contractText,
    contractTextIsLegacy: contractText !== null && contractText !== paymentMethodsContractText(settings.methods),
    meetsMinimum: settings.methods.length >= MINIMUM_PAYMENT_METHODS,
    customersOnWithdrawnMethods: settings.version ? customers.count ?? 0 : 0,
  }
}

/** Reads the posted form: the chosen methods in the posted order (position fields) and the version shown. */
export function parseCompanyPaymentMethodsForm(formData: FormData): { methods: PaymentMethod[]; expectedVersion: number } {
  const chosen = formData.getAll('methods')
  const version = Number(formData.get('expected_version'))
  if (!chosen.every(isPaymentMethod) || new Set(chosen).size !== chosen.length || !Number.isSafeInteger(version) || version < 0) {
    throw new CompanyPaymentMethodsError('company_payment_methods_invalid')
  }
  return { methods: chosen as PaymentMethod[], expectedVersion: version }
}

export async function saveCompanyPaymentMethods(input: {
  companyId: string
  actorUserId: string
  methods: readonly PaymentMethod[]
  expectedVersion: number
}): Promise<{ unchanged: boolean; contractText: string | null; version: number }> {
  const { data, error } = await rpc('gridex_save_company_payment_methods_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_methods: [...input.methods],
    p_expected_version: input.expectedVersion,
  })
  if (error) {
    throw new CompanyPaymentMethodsError(Object.keys(MESSAGES).find((code) => error.message?.includes(code)) ?? 'company_payment_methods_save_failed')
  }
  const row = (data ?? {}) as Record<string, unknown>
  if (row.company_id !== input.companyId) throw new CompanyPaymentMethodsError('company_payment_methods_save_failed')
  return { unchanged: row.unchanged === true, contractText: (row.contract_text as string | null) ?? null, version: Number(row.version) }
}
