import { supabaseService } from '@/lib/supabase/service'

export type PublicResourceReferencePrefix = 'facility' | 'poa'

/**
 * Mints a public resource reference (`<prefix>_<32 hex>`) for a row that a staff
 * writer inserts with the handler's own authenticated session.
 *
 * The column DEFAULT public.gridex_new_public_resource_reference(text) is
 * EXECUTE-granted to service_role only, so an authenticated INSERT that relies on
 * the DEFAULT fails with "permission denied for function". The function only
 * formats the prefix and gen_random_uuid(); it reads no tenant data, so calling
 * it with the service client discloses nothing. The INSERT itself (RLS, tenant
 * and permission checks) must stay on the caller's user client.
 */
export async function mintPublicResourceReference(prefix: PublicResourceReferencePrefix): Promise<string> {
  const { data, error } = await supabaseService.rpc('gridex_new_public_resource_reference', { p_prefix: prefix })
  if (error) throw error
  if (typeof data !== 'string' || !data.startsWith(`${prefix}_`)) {
    throw new Error('Kunde inte skapa en publik referens för den nya posten.')
  }
  return data
}
