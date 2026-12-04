import type { User } from '@supabase/supabase-js'
import { supabaseService } from '@/lib/supabase/service'

function normalizeEmail(value: string | null | undefined) {
  return String(value ?? '').trim().toLowerCase()
}

const LIST_PAGE_SIZE = 1000
const LIST_PAGE_LIMIT = 20

/** PostgREST: the function is not in the schema cache (migration not yet applied). */
function lookupFunctionMissing(error: { code?: string } | null | undefined) {
  return error?.code === 'PGRST202'
}

/** Previous bounded scan, kept only until gridex_find_auth_user_id_by_email_v1 is deployed. */
async function scanListedUsers(email: string): Promise<User | null> {
  for (let page = 1; page <= LIST_PAGE_LIMIT; page += 1) {
    const { data, error } = await supabaseService.auth.admin.listUsers({ page, perPage: LIST_PAGE_SIZE })
    if (error) throw error
    const users = data.users ?? []
    const match = users.find((user) => normalizeEmail(user.email) === email)
    if (match) return match
    if (users.length < LIST_PAGE_SIZE) return null
  }
  return null
}

/**
 * Server-side exact auth user lookup by e-mail for invitations and password
 * reset. The id comes from the service-role RPC (no page limit); the user is
 * read through the Auth admin API. Failures are thrown, never reported as a
 * missing user.
 */
export async function findAuthUserByNormalizedEmail(emailInput: string): Promise<User | null> {
  const email = normalizeEmail(emailInput)
  if (!email) return null

  const { data: userId, error } = await supabaseService.rpc('gridex_find_auth_user_id_by_email_v1', { p_email: email })
  if (error) {
    if (lookupFunctionMissing(error)) return scanListedUsers(email)
    throw error
  }
  if (typeof userId !== 'string' || !userId) return null

  const { data, error: userError } = await supabaseService.auth.admin.getUserById(userId)
  if (userError) throw userError
  const user = data?.user ?? null
  return user && normalizeEmail(user.email) === email ? user : null
}
