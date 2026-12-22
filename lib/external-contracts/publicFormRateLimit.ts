import { createHash } from 'node:crypto'
import { EXTERNAL_CONTRACT_TOO_MANY_MESSAGE } from '@/lib/external-contracts/publicIntakeFlash'
import { ipNetworkKey } from '@/lib/integrations/ipPolicy'
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>

/** Applications an hour to one company from one network address. Homes, offices and mobile networks share addresses. */
export const EXTERNAL_CONTRACT_LIMIT_PER_HOUR = 30
/** The address is unknown only when the app does not run behind a trusted proxy; everyone then shares one counter. */
export const EXTERNAL_CONTRACT_LIMIT_UNKNOWN_ADDRESS = 300

/**
 * Counts one submission of the public application form and refuses the ones above the limit, before
 * anything is saved. Like the API limiter it fails closed: an unread counter stops the submission.
 */
export async function assertExternalContractRateLimit(input: { companyId: string; clientIp: string | null }): Promise<void> {
  const network = ipNetworkKey(input.clientIp)
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)('gridex_public_form_rate_limit_check_v1', {
    p_company_id: input.companyId, p_form: 'external_contract',
    p_source_key: createHash('sha256').update(`${input.companyId}|${network ?? 'unknown'}`).digest('hex'),
    p_limit: network ? EXTERNAL_CONTRACT_LIMIT_PER_HOUR : EXTERNAL_CONTRACT_LIMIT_UNKNOWN_ADDRESS, p_window_seconds: 3600,
  })
  const allowed = (data as { allowed?: unknown } | null)?.allowed
  if (error || typeof allowed !== 'boolean') {
    console.error('[external-contract] rate limiter unavailable', { companyId: input.companyId, code: error?.code ?? null })
    throw new Error('public_form_rate_limiter_unavailable')
  }
  if (!allowed) {
    console.warn('[external-contract] rate limited', { companyId: input.companyId })
    throw new Error(EXTERNAL_CONTRACT_TOO_MANY_MESSAGE)
  }
}
