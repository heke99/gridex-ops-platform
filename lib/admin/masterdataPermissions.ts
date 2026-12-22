export const MASTERDATA_PERMISSIONS = {
  READ: 'masterdata.read',
  WRITE: 'masterdata.write',
  AUDIT_READ: 'masterdata.audit.read',
} as const

export type MasterdataPermission =
  (typeof MASTERDATA_PERMISSIONS)[keyof typeof MASTERDATA_PERMISSIONS]
/** K23: inside OPS only case handlers register a customer's move-out. */
export const CUSTOMER_MOVE_OUT_REGISTER_PERMISSION = 'customers.move_out.register' as const

/** Registrera en fullmakt på kundkortet eller i ett signerat avtal: någon av behörigheterna, i kundens eget bolag. */
export const REGISTER_POA_PERMISSIONS = ['masterdata.write', 'poa.write'] as const
