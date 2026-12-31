import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { requireTenantInvoiceProvider } from './providers/registry'

type Company = {
  id: string
  updated_at: string
  status: string
  is_active: boolean
  is_paused: boolean
  operating_environment: string | null
  billing_automation_enabled: boolean
  invoice_export_enabled: boolean
  invoice_export_target_system: string | null
  billing_provider_environment: string | null
  billing_settings: Record<string, unknown>
}

export function isMonthlyCompanyId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
}

async function companySettings(companyId: string): Promise<Company> {
  if (!isMonthlyCompanyId(companyId)) throw new Error('Ogiltigt bolag.')
  const { data, error, status } = await tenantDb(companyId).unscoped().from('companies')
    .select('id,updated_at,status,is_active,is_paused,operating_environment,billing_automation_enabled,invoice_export_enabled,invoice_export_target_system,billing_provider_environment,billing_settings')
    .eq('id', companyId).maybeSingle<Company>()
  if (error || status !== 200 || data?.id !== companyId || !data.updated_at ||
      typeof data.billing_automation_enabled !== 'boolean' || typeof data.invoice_export_enabled !== 'boolean' ||
      !data.billing_settings || typeof data.billing_settings !== 'object' || Array.isArray(data.billing_settings)) {
    throw new Error('Faktureringsinställningarna kunde inte läsas.')
  }
  return data
}

function active(row: Company) {
  return row.status === 'active' && row.is_active === true && row.is_paused === false
}

function internalEnvironment(row: Company) {
  return row.invoice_export_enabled === false && row.invoice_export_target_system === null &&
    row.billing_provider_environment === null && (row.operating_environment === 'test' || row.operating_environment === 'production')
    ? row.operating_environment : null
}

function matchesSelection(row: Company) {
  const consent = row.billing_settings.monthly_drafts
  if (!consent || typeof consent !== 'object') return false
  if (!('company_id' in consent) || consent.company_id !== row.id) return false
  if ('mode' in consent) return consent.mode === 'internal' && internalEnvironment(row) !== null &&
    'environment' in consent && consent.environment === row.operating_environment
  return row.invoice_export_target_system !== null &&
    'provider' in consent && consent.provider === row.invoice_export_target_system &&
    'environment' in consent && consent.environment === row.billing_provider_environment
}

// En äldre inställning med avstängd export är inget medgivande till automatiska utkast.
// Läs på nytt när schemaläggaren kommer till bolaget, även vid omkörning.
export async function readMonthlyDraftMode(companyId: string) {
  const row = await companySettings(companyId)
  if (!active(row) || !row.billing_automation_enabled || !matchesSelection(row)) {
    throw new Error('Fakturaförberedelse är inte aktiverad för tenant.')
  }
  const environment = internalEnvironment(row)
  return environment ? { provider: null, environment } as const : requireTenantInvoiceProvider(row)
}

async function adminSettings(companyId: string, actorUserId: string) {
  const access = await supabaseService.rpc('gridex_portfolio_actor_is_superadmin', { p_actor_user_id: actorUserId })
  if (access.error || access.status !== 200) throw new Error('Behörigheten kunde inte kontrolleras.')
  if (access.data !== true) return null
  const row = await companySettings(companyId)
  const version = createHash('sha256').update(JSON.stringify(row)).digest('hex')
  return { row, version }
}

export async function readMonthlyDraftSettings(companyId: string, actorUserId: string) {
  const current = await adminSettings(companyId, actorUserId)
  if (!current) return null
  const { row, version } = current
  let needsIntegration = false
  const internal = internalEnvironment(row) !== null
  if (!internal) {
    try { requireTenantInvoiceProvider(row) } catch { needsIntegration = true }
  }
  const enabled = row.billing_automation_enabled
  const needsRenewal = enabled && (row.billing_settings.monthly_drafts !== undefined || !row.invoice_export_enabled) && !matchesSelection(row)
  return { version, enabled, internal, active: active(row), needsIntegration, needsRenewal }
}

export async function saveMonthlyDraftSettings(companyId: string, actorUserId: string, version: string, enabled: boolean) {
  const current = await adminSettings(companyId, actorUserId)
  if (!current || current.version !== version || typeof enabled !== 'boolean') return false
  const { row } = current
  if (enabled === row.billing_automation_enabled || (enabled && !active(row))) return false

  const settings = { ...row.billing_settings }
  const internal = internalEnvironment(row)
  if (enabled && internal) {
    settings.monthly_drafts = { company_id: companyId, mode: 'internal', environment: internal }
  } else if (enabled) {
    const { provider, environment } = requireTenantInvoiceProvider(row)
    settings.monthly_drafts = { company_id: companyId, provider, environment }
  } else {
    delete settings.monthly_drafts
  }

  // Samma versionsvillkor gäller vid dubbelklick och samtidiga ändringar av fakturavillkor.
  const update = tenantDb(companyId).unscoped().from('companies').update({
    billing_automation_enabled: enabled, billing_settings: settings,
    updated_by: actorUserId, updated_at: new Date().toISOString(),
  }).eq('id', companyId).eq('updated_at', row.updated_at)
    .eq('billing_automation_enabled', row.billing_automation_enabled).eq('invoice_export_enabled', row.invoice_export_enabled)
  if (enabled) {
    update.eq('is_active', true).eq('status', 'active').eq('is_paused', false)
    if (internal) {
      update.is('invoice_export_target_system', null).is('billing_provider_environment', null).eq('operating_environment', internal)
    } else {
      update.eq('invoice_export_target_system', row.invoice_export_target_system)
        .eq('billing_provider_environment', row.billing_provider_environment)
    }
  }
  const { data, error, status } = await update.select('id,billing_automation_enabled').maybeSingle()
  return !error && status === 200 && data?.id === companyId && data.billing_automation_enabled === enabled
}
