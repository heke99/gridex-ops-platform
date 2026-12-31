import { isDeepStrictEqual } from 'node:util'
import { targetError } from './staging-c1-proof-findings.mjs'

// A valid A4 receipt still requires an independent later lease-expiry check.
export function validA4Receipt(text, sha, run) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2048 || typeof sha !== 'string' ||
      !/^[0-9a-f]{40}$/.test(sha) || typeof run !== 'string' || !/^[1-9][0-9]{0,19}$/.test(run)) return false
  let body
  try { body = JSON.parse(text) } catch { return false }
  // Accept the writer's exact JSON shape only, with no duplicate keys or extra records.
  if (JSON.stringify(body) + '\n' !== text) return false
  return isDeepStrictEqual(body, {
    sha, attempt: 1, run, month: '2026-11', complete: true, cleaned: true, phase: 'done',
    z03: 'render_only', z04: 'synthetic_validation_only', synthetic: true, monthlyRestore: 'disabled',
    outboxesVerifiedEmpty: true, drafts: 1, archivedWithHistory: true, requiresLeaseExpiryCheck: true,
    ok: true, refused: 0, internalOnly: true, switchPersisted: false, externalCounterpartyTested: false,
  })
}

// All outbound channels of public.platform_outbound_state in package A.
const channels = ['manual_email', 'customer_email', 'ediel', 'invoice_export', 'webhook']
export function validDraftFreeze(states) {
  const x = Array.isArray(states) && states.length === 1 ? states[0] : null
  if (typeof x?.globally_frozen !== 'boolean' || !Array.isArray(x.frozen_channels) ||
      !x.frozen_channels.every(k => channels.includes(k))) return false
  return x.globally_frozen || channels.every(c => x.frozen_channels.includes(c))
}

// Extra checkpoint only. The worker and network isolation must remain enforced independently.
export async function assertDraftFreeze(env, project, read) {
  const key = env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY
  if (!key || !project || project !== env.GRIDEX_E2E_SUPABASE_URL ||
      env.GRIDEX_C1_TARGET !== 'staging' || env.GRIDEX_E2E_ALLOW_OUTBOUND !== 'NO' ||
      env.GRIDEX_C1_APP_BASE_URL || env.RESEND_API_KEY || env.SMTP_HOST || env.EDIEL_SMTP_HOST ||
      env.EDIEL_SMTP_PASSWORD || targetError(env)) throw new Error('A4_STAGING_REQUIRED')
  const url = new URL('/rest/v1/platform_outbound_state?id=eq.true&select=globally_frozen,frozen_channels', project)
  if (url.origin !== project) throw new Error('A4_STAGING_REQUIRED')
  try {
    const response = await read(url, {
      method: 'GET', headers: { apikey: key, Authorization: 'REDACTED ' + key },
      redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store',
    })
    if (response.status === 200 && validDraftFreeze(await response.json())) return
  } catch { /* Do not forward response data or request headers. */ }
  throw new Error('A4_STAGING_MAIL_MUST_BE_ISOLATED')
}
