/**
 * Bakåtkompatibel återexport. Enda källan för systemkontona (id-lista och
 * predikat) är lib/auth/systemAccounts.ts. Här är `isSystemAccount` den
 * id-baserade varianten (sträng in).
 */
export {
  CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID,
  SYSTEM_ACCOUNT_PROTECTED_CODE,
  assertNotSystemAccount,
  isSystemAccountId as isSystemAccount,
} from '@/lib/auth/systemAccounts'
