// Systemkonton (t.ex. gallringscronens utförare) är tekniska aktörer som har ett
// medlemskap för spårbarhet men aldrig ska visas, räknas eller nås som vanliga
// användare. Kontona kan saknas i databasen; allt här är rena filter och fungerar
// därför oavsett om kontot har skapats.

/**
 * Gallringscronens utförare (customer_data_purge_system_actor). Dess
 * bolagsmedlemskap underhålls bara av migrationer och plattformens egna
 * funktioner (20261207500000); inget medlemsflöde i appen får ändra, stänga av
 * eller ta bort kontot.
 */
export const CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID = '7e5e0000-0000-4000-8000-00000000d0a1'

/**
 * Systemaktören som föreslår CRL-källor (M-11, 20261213900000). Kan bara föreslå; databasen nekar
 * den att besluta. Medlemskapet underhålls bara av migrationen.
 */
export const EDIEL_CRL_SOURCE_SYSTEM_ACCOUNT_ID = '7e5e0000-0000-4000-8000-00000000c71a'

export const SYSTEM_ACCOUNT_PROTECTED_CODE = 'staff_system_account_protected'

/** Kända systemkonto-ID. Används i databasfilter där app_metadata inte går att läsa. */
export const SYSTEM_ACCOUNT_USER_IDS: readonly string[] = Object.freeze([
  CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID,
  EDIEL_CRL_SOURCE_SYSTEM_ACCOUNT_ID,
])

const SYSTEM_ACCOUNT_ID_SET = new Set(SYSTEM_ACCOUNT_USER_IDS)

export type SystemAccountCandidate = {
  id?: string | null
  user_id?: string | null
  app_metadata?: Record<string, unknown> | null
  raw_app_meta_data?: Record<string, unknown> | null
}

export function isSystemAccountId(userId: string | null | undefined): boolean {
  return typeof userId === 'string' && SYSTEM_ACCOUNT_ID_SET.has(userId.trim().toLowerCase())
}

/** Sant för kända ID eller för konton märkta app_metadata.system_account=true. */
export function isSystemAccount(user: SystemAccountCandidate | null | undefined): boolean {
  if (!user) return false
  if (isSystemAccountId(user.id) || isSystemAccountId(user.user_id)) return true
  const meta = user.app_metadata ?? user.raw_app_meta_data
  return Boolean(meta && meta.system_account === true)
}

/** Filtrerar bort systemkonton ur en lista med användare/medlemskap. */
export function withoutSystemAccounts<T extends SystemAccountCandidate>(rows: readonly T[]): T[] {
  return rows.filter((row) => !isSystemAccount(row))
}

/** Filtrerar bort systemkontons adresser ur en mottagarlista. */
export function withoutSystemAccountRecipients<T extends SystemAccountCandidate & { email?: string | null }>(recipients: readonly T[]): string[] {
  const seen = new Set<string>()
  for (const recipient of recipients) {
    if (isSystemAccount(recipient)) continue
    const email = recipient.email?.trim().toLowerCase()
    if (email) seen.add(email)
  }
  return [...seen]
}

/** PostgREST-värde för `.not(column, 'in', ...)`. */
export function systemAccountIdInList(): string {
  return `(${SYSTEM_ACCOUNT_USER_IDS.join(',')})`
}

type NotInQuery<Q> = { not: (column: string, operator: string, value: string) => Q }

/** Lägger till ett databasfilter som utesluter systemkonton (påverkar även count). */
export function excludeSystemAccounts<Q extends NotInQuery<Q>>(query: Q, column = 'user_id'): Q {
  if (SYSTEM_ACCOUNT_USER_IDS.length === 0) return query
  return query.not(column, 'in', systemAccountIdInList())
}

export function assertNotSystemAccount(userId: string | null | undefined): void {
  if (isSystemAccountId(userId)) throw new Error(SYSTEM_ACCOUNT_PROTECTED_CODE)
}
