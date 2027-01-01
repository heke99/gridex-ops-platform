import { tenantDb } from '@/lib/supabase/tenantDb'
import { loadTenantInvoiceProviderSelection } from './providers/registry'

export const capwayFields = [
  ['default_service', 'Tjänst', false],
  ['default_preferred_channel', 'Leveranssätt', false],
  ['default_payment_product_code', 'Betalningsprodukt', false],
  ['default_payment_code', 'Betalning', true],
  ['default_print_code', 'Utskrift', true],
  ['default_form_code', 'Blankett', true],
] as const

export function readSubmittedCodes(form: FormData) {
  const values: Record<string, string | null> = {}
  for (const [field, , optional] of capwayFields) {
    const value = form.get(field)
    if (typeof value !== 'string' || form.getAll(field).length !== 1 || /[\p{Cc}]/u.test(value)) return null
    const code = value.trim()
    if (optional && form.get('skip_' + field) === 'yes') {
      if (code) return null
      values[field] = null
    } else {
      if (!code || code.length > 100) return null
      values[field] = code
    }
  }
  return values
}

export async function readCapwayCodes(companyId: string) {
  const selected = await loadTenantInvoiceProviderSelection(companyId)
  const environment = selected?.billing_provider_environment
  if (selected?.invoice_export_target_system !== 'capway_aptic' ||
    (environment !== 'test' && environment !== 'production')) return null
  const { data, error } = await tenantDb(companyId).unscoped().from('billing_provider_connections')
    .select('id,updated_at,settings').eq('company_id', companyId).eq('provider', 'capway_aptic')
    .eq('environment', environment).maybeSingle()
  if (error) throw error
  if (!data) return null
  const settings = data.settings as Record<string, unknown> | null
  const codes: Record<string, string | null> = {}
  for (const [field, , optional] of capwayFields) {
    const value = settings?.[field]
    codes[field] = optional && value === null ? null : typeof value === 'string' ? value : ''
  }
  return { id: data.id, updatedAt: data.updated_at, environment, codes }
}
