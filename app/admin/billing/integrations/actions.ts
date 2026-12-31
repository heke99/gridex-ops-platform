'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { reprocessInvoiceProviderEventsForOperator } from '@/lib/billing/providerEventProcessor'
import { CapwayConnectionChangedError, resolveCapwayConnectionConfig } from '@/lib/integrations/billing/capway/auth'
import { CapwayApticClient } from '@/lib/integrations/billing/capway/client'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import {
  InvoiceProviderConfigError,
  loadTenantInvoiceProviderSelection,
  saveNordfinClientId,
  selectTenantInvoiceProvider,
  setTenantInvoiceDispatchEnabled,
} from '@/lib/billing/providers/registry'

function safeProviderError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/client_secret=[^&\s]+/gi, 'client_secret=[redacted]')
    .replace(/authorization:\s*bearer\s+[^\s]+/gi, 'Authorization: Bearer [redacted]')
    .slice(0, 1000)
}

async function requireScopedBillingCompany() {
  const context = await requireAdminActionAccess({
    anyOf: ['billing_underlay.export', 'pricing.write'],
  })
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const scope = await resolveAdminSelectedCompanyReadScope(context)
  const companyId = scope.companyId
  if (!companyId) {
    throw new Error('Välj ett elhandelsbolag innan fakturaintegrationen testas.')
  }
  return { context, user, scope, companyId }
}

async function selectedEnvironment(companyId: string): Promise<'test' | 'production'> {
  const selection = await loadTenantInvoiceProviderSelection(companyId)
  return selection?.billing_provider_environment === 'production' ? 'production' : 'test'
}

function providerSettingsRedirect(status: string): never {
  revalidatePath('/admin/billing/integrations')
  redirect(`/admin/billing/integrations?provider=${encodeURIComponent(status)}`)
}

export async function selectInvoiceProviderAction(formData: FormData): Promise<void> {
  const { context, companyId } = await requireScopedBillingCompany()
  const provider = String(formData.get('provider') ?? '')
  const environment = String(formData.get('environment') ?? '') === 'production' ? 'production' : 'test'
  try {
    await selectTenantInvoiceProvider({ companyId, provider, environment, actorUserId: context.userId })
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof InvoiceProviderConfigError) providerSettingsRedirect(error.code)
    throw error
  }
  providerSettingsRedirect('selected')
}

export async function setInvoiceDispatchEnabledAction(formData: FormData): Promise<void> {
  const { context, companyId } = await requireScopedBillingCompany()
  const enabled = String(formData.get('enabled') ?? '') === 'true'
  try {
    await setTenantInvoiceDispatchEnabled({ companyId, enabled, actorUserId: context.userId })
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof InvoiceProviderConfigError) providerSettingsRedirect(error.code)
    throw error
  }
  providerSettingsRedirect(enabled ? 'enabled' : 'disabled')
}

export async function saveNordfinClientIdAction(formData: FormData): Promise<void> {
  const { context, companyId } = await requireScopedBillingCompany()
  const environment = await selectedEnvironment(companyId)
  try {
    await saveNordfinClientId({ companyId, environment, clientId: String(formData.get('client_id') ?? ''), actorUserId: context.userId })
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof InvoiceProviderConfigError) providerSettingsRedirect(error.code)
    throw error
  }
  providerSettingsRedirect('nordfin_client_id_saved')
}

export async function testCapwayConnectionAction(): Promise<void> {
  const { context, companyId } = await requireScopedBillingCompany()
  const testedAt = new Date().toISOString()
  const environment = await selectedEnvironment(companyId)
  const endpoint = '/v1/Invoices/Ping'
  const { data: existing, error: loadError } = await supabaseService
    .from('billing_provider_connections')
    .select('id,status,updated_at,readiness_issues')
    .eq('company_id', companyId)
    .eq('provider', 'capway_aptic')
    .eq('environment', environment)
    .maybeSingle()

  let result: { ok: true; authMode: string; response: Record<string, unknown> } | { ok: false; error: string }
  try {
    if (loadError) throw loadError
    if (!existing) throw new Error('Capway-koppling saknas. Välj Capway som fakturaleverantör först.')
    const config = await resolveCapwayConnectionConfig({
      companyId,
      environment,
      allowIncompleteStatus: true,
      expectedConnection: { id: existing.id, status: existing.status, updatedAt: existing.updated_at },
    })
    const response = await new CapwayApticClient(config).ping()
    result = { ok: true, authMode: config.authMode, response }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof CapwayConnectionChangedError) {
      revalidatePath('/admin/billing/integrations')
      return
    }
    result = { ok: false, error: safeProviderError(error) }
  }

  if (existing) {
    const issues = (Array.isArray(existing.readiness_issues) ? existing.readiness_issues : []).filter(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return true
      if (item.code === 'connection_test_failed') return false
      return !result.ok || item.code !== 'connection_test_required'
    })
    if (!result.ok) issues.push({
      code: 'connection_test_failed',
      message: 'OAuth/API-auth eller Aptic Ping kunde inte verifieras.',
    })
    const status = existing.status === 'paused' || existing.status === 'disabled'
      ? existing.status
      : result.ok ? 'ready' : 'incomplete'
    const revision = new Date(Math.max(Date.now(), Date.parse(existing.updated_at) + 1)).toISOString()
    const { data: updated, error: writeError } = await supabaseService
      .from('billing_provider_connections')
      .update({
        status,
        readiness_issues: issues,
        last_tested_at: testedAt,
        last_test_result: {
          ok: result.ok,
          environment,
          endpoint,
          ...(result.ok ? { auth_mode: result.authMode, response: result.response } : { error: result.error }),
          tested_at: testedAt,
          billing_activation_allowed: false,
        },
        updated_by: context.userId,
        updated_at: revision,
      })
      .eq('id', existing.id)
      .eq('company_id', companyId)
      .eq('provider', 'capway_aptic')
      .eq('environment', environment)
      .eq('status', existing.status)
      .eq('updated_at', existing.updated_at)
      .select('id')
      .maybeSingle()

    if (writeError) throw writeError
    if (!updated) {
      revalidatePath('/admin/billing/integrations')
      return
    }
  }

  await logAdminActionAndUsage({
    companyId,
    actorUserId: context.userId,
    entityType: 'billing_provider_connection',
    entityId: existing?.id ?? companyId,
    action: result.ok ? 'capway_test_connection_succeeded' : 'capway_test_connection_failed',
    label: result.ok ? 'Capway/Aptic testanslutning verifierad' : 'Capway/Aptic testanslutning misslyckades',
    newValues: result.ok
      ? { environment, endpoint, authMode: result.authMode, billingActivationAllowed: false }
      : { environment, error: result.error },
    source: 'billing_integrations',
  }).catch(() => undefined)
  revalidatePath('/admin/billing/integrations')
}

// Operator action for the previously dead-ended needs_review provider events:
// re-runs matching/processing for events that may have become resolvable.
export async function reprocessInvoiceProviderEventsAction(): Promise<void> {
  const { context, companyId } = await requireScopedBillingCompany()

  // Explicit operator reprocess: its own path, not the scheduled retry with wait and cap (API-198).
  const result = await reprocessInvoiceProviderEventsForOperator({
    companyId,
    limit: 100,
    // Sidan visar händelser oavsett ålder, så knappen når även äldre än 30 dagar.
    maxAgeDays: 365,
  })

  await logAdminActionAndUsage({
    companyId,
    actorUserId: context.userId,
    entityType: 'invoice_provider_events',
    entityId: companyId,
    action: 'invoice_provider_events_reprocessed',
    label: 'Providerhändelser ombearbetade',
    newValues: {
      processed: result.processed,
      stillNeedsReview: result.stillNeedsReview,
      failed: result.failed,
    },
    source: 'billing_integrations',
  }).catch(() => undefined)

  revalidatePath('/admin/billing/integrations')
}
