import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const emailSchema = z.email().max(254)

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Support contact for the company of an already verified signature receipt.
 * Same source and precedence as the customer portal branding
 * (branding.support_email, then companies.support_email). companyId must come
 * from the verified receipt, never from client input.
 */
export async function loadVerifiedCompanySupportMailto(companyId: string): Promise<string | null> {
  const { data, error } = await supabaseService
    .from('companies')
    .select('support_email,branding')
    .eq('id', companyId)
    .maybeSingle()
  if (error || !data) return null
  const branding = data.branding && typeof data.branding === 'object' && !Array.isArray(data.branding)
    ? (data.branding as Record<string, unknown>)
    : {}
  const email = [clean(branding.support_email), clean(data.support_email)]
    .find((candidate): candidate is string => emailSchema.safeParse(candidate).success)
  return email ? `mailto:${encodeURIComponent(email).replace('%40', '@')}` : null
}
