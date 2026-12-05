// Serverkontroller för systemkonton i ändringsflöden. Utöver den fasta ID-listan
// läses Auth-kontot så att även konton märkta app_metadata.system_account=true
// skyddas. Policy (se även PR-beskrivningen):
//  - Listor/läsningar: systemkonton visas inte.
//  - UI-/staff-API-ändringar: systemkontot behandlas exakt som ett okänt konto
//    (samma text/kod som en verkligt okänd användare).
//  - Den interna personalkommandot changeAccess svarar 409
//    staff_system_account_protected som ett extra skydd för OPS-flöden.
import type { User } from '@supabase/supabase-js'
import { supabaseService } from '@/lib/supabase/service'
import { findAuthUserByNormalizedEmail } from '@/lib/auth/authUserLookup'
import { isSystemAccount, isSystemAccountId } from '@/lib/auth/systemAccounts'

export const USER_NOT_FOUND_MESSAGE = 'Användaren hittades inte.'
export const EMAIL_NOT_FOUND_MESSAGE = 'Den här e-postadressen finns inte som användare i Gridex.'

function isNotFoundError(error: unknown): boolean {
  const record = error as { status?: number; code?: string } | null
  return record?.status === 404 || record?.code === 'user_not_found'
}

/** Läser Auth-kontot; null när det inte finns. Andra fel kastas (fail closed). */
async function loadAuthUser(userId: string): Promise<User | null> {
  const { data, error } = await supabaseService.auth.admin.getUserById(userId)
  if (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
  return data?.user ?? null
}

/** Sant för fasta systemkonto-ID och för Auth-konton med app_metadata.system_account=true. */
export async function isSystemAccountUserId(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  if (isSystemAccountId(userId)) return true
  return isSystemAccount(await loadAuthUser(userId))
}

/** Kräver ett befintligt, synligt Auth-konto; okänt och systemkonto ger samma fel. */
export async function requireVisibleAuthUser(userId: string): Promise<User> {
  if (isSystemAccountId(userId)) throw new Error(USER_NOT_FOUND_MESSAGE)
  const user = await loadAuthUser(userId)
  if (!user || isSystemAccount(user)) throw new Error(USER_NOT_FOUND_MESSAGE)
  return user
}

/** Mejl till ett systemkonto avvisas med samma text som en okänd adress. */
export async function assertEmailIsNotSystemAccount(email: string): Promise<void> {
  const user = await findAuthUserByNormalizedEmail(email)
  if (user && isSystemAccount(user)) throw new Error(EMAIL_NOT_FOUND_MESSAGE)
}
