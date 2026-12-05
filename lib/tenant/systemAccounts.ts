/**
 * Plattformens systemkonton. Deras bolagsmedlemskap underhålls bara av
 * migrationer och plattformens egna funktioner (20261207500000); inget
 * medlemsflöde i appen får ändra, stänga av eller ta bort dem.
 */
export const CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID = '7e5e0000-0000-4000-8000-00000000d0a1'

const SYSTEM_ACCOUNT_IDS: ReadonlySet<string> = new Set([CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID])

export const SYSTEM_ACCOUNT_PROTECTED_CODE = 'staff_system_account_protected'

export function isSystemAccount(userId: string | null | undefined): boolean {
  return SYSTEM_ACCOUNT_IDS.has(String(userId ?? '').trim().toLowerCase())
}

export function assertNotSystemAccount(userId: string | null | undefined): void {
  if (isSystemAccount(userId)) throw new Error(SYSTEM_ACCOUNT_PROTECTED_CODE)
}
