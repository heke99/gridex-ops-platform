import { supabaseService } from '@/lib/supabase/service'

export type VaultSubscriptionRef = {
  id: string
  company_id: string
  signing_secret_ref?: string | null
}

/** Run-scoped signing secrets: subscription id -> secret, or null when Vault could not be read. */
export type WebhookSigningSecrets = ReadonlyMap<string, string | null>

/**
 * Partner API subscriptions keep signing secrets in Supabase Vault. Read them
 * only for the subscriptions of the claimed batch (API-123) into a map owned by
 * this dispatch run; process.env is never mutated, so overlapping runs cannot
 * remove each other's keys (API-124). A Vault failure, returned or thrown, is recorded as `null`
 * for that subscription only, so other subscriptions in the batch still send.
 * Legacy deployments that configure WEBHOOK_SIGNING_SECRET_<ref> are not read
 * from Vault.
 */
export async function readVaultWebhookSigningSecrets(
  subscriptions: Iterable<VaultSubscriptionRef>,
): Promise<WebhookSigningSecrets> {
  const secrets = new Map<string, string | null>()
  // query-loop-budget: bounded-claimed-batch max=100 (one Vault read per distinct batch subscription)
  for (const subscription of subscriptions) {
    const ref = typeof subscription.signing_secret_ref === 'string' ? subscription.signing_secret_ref.trim() : ''
    if (!ref || secrets.has(subscription.id) || process.env[`WEBHOOK_SIGNING_SECRET_${ref}`]) continue
    let result: { data: unknown; error: unknown }
    try {
      result = await supabaseService.rpc('gridex_read_webhook_signing_secret_v1', {
        p_company_id: subscription.company_id,
        p_subscription_id: subscription.id,
      })
    } catch (error) {
      // A thrown transport failure (OPS-1811-33) is scoped like a returned error: only this subscription waits.
      result = { data: null, error: { code: error instanceof Error ? error.name : 'vault_read_threw' } }
    }
    if (result.error) {
      console.error('[webhooks] signing secret unavailable for subscription', { subscriptionId: subscription.id, code: (result.error as { code?: string }).code ?? null })
      secrets.set(subscription.id, null)
      continue
    }
    if (typeof result.data === 'string' && result.data) secrets.set(subscription.id, result.data)
  }
  return secrets
}
