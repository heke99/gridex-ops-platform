import { supabaseService } from '@/lib/supabase/service'

/**
 * H22: companies created after migration 20261224972000 must prove who the customer is before the
 * customer portal API answers. Older companies have the value false. Before the migration is
 * applied no company has the requirement; every other read error is raised, never read as "no".
 */
export async function readCustomerIdentityRequired(companyId: string): Promise<boolean> {
  const { data, error } = await supabaseService
    .from('companies')
    .select('customer_identity_required')
    .eq('id', companyId)
    .maybeSingle()
  if (error) {
    if (['42703', 'PGRST204'].includes(error.code ?? '') && /customer_identity_required/.test(error.message ?? '')) return false
    throw error
  }
  return (data as { customer_identity_required?: boolean | null } | null)?.customer_identity_required === true
}
