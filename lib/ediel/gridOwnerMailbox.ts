import { assertEdielSmtpReadiness } from './mailReadiness'

/** Enbart publika transportfält lämnar denna kontroll. */
export function verifiedMeteringSmtp(mailbox: string | null | undefined) {
  const expected = mailbox?.trim().toLowerCase()
  if (!expected) return null
  const { host, from, port, user } = assertEdielSmtpReadiness()
  if (from?.trim().toLowerCase() !== expected || user?.trim().toLowerCase() !== expected) return null
  return { host, from: expected, port }
}
