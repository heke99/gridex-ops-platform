// Brev som ligger i brevlådan men inte kunde läsas in i OPS. Hämtningen sparar försöken på
// brevlådans rad och sidan för brevlådor visar dem i klartext.

export type MessageAttempt = {
  attempts: number; last_attempt_at: string; dead_lettered_at?: string; uid?: number | null
  uid_validity?: string; mailbox_fingerprint?: string
  /** Finns bara så länge brevet saknas i OPS, så att personalen kan hitta det. */
  received_at?: string; sender?: string; message_id?: string
  /** Brevlådan byttes eller numrerades om medan brevet saknades. Hämtningen letar efter brevet med dess brev-id. */
  lost_at?: string; searched_at?: string
}
export type MailboxScan = { version: 1; uid_validity: string; mailbox_fingerprint: string; last_scanned_uid: number }
type Row = Record<string, unknown>
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

/** Efter de täta omtagen prövas ett brev en gång per dygn, tills det går att läsa eller har tagits bort ur brevlådan. */
export const SLOW_RETRY_MS = 24 * 60 * 60_000
export const UNREAD_NOTICE = 'Brev som inte kunde läsas in'

export function validUid(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffff_ffff
}

export function attemptInScan(attempt: MessageAttempt, scan: Pick<MailboxScan, 'uid_validity' | 'mailbox_fingerprint'>): boolean {
  return attempt.uid_validity === scan.uid_validity && attempt.mailbox_fingerprint === scan.mailbox_fingerprint
}

export function readMessageAttempts(metadata: unknown): Record<string, MessageAttempt> {
  const attempts: Record<string, MessageAttempt> = {}
  for (const [key, value] of Object.entries(object(object(metadata).message_attempts))) {
    const count = Number(object(value).attempts)
    if (Number.isFinite(count) && count > 0) attempts[key] = { ...(value as MessageAttempt), attempts: Math.floor(count) }
  }
  return attempts
}

/** Ett brev som saknas i OPS, i den nuvarande brevlådan eller sedan före ett byte. */
export const stillMissing = (attempt: MessageAttempt, scan: Pick<MailboxScan, 'uid_validity' | 'mailbox_fingerprint'>) =>
  Boolean(attempt.lost_at) || attemptInScan(attempt, scan) && validUid(attempt.uid)

export type UnreadLetter = { key: string; lost: boolean; receivedAt: string | null; sender: string | null; attempts: number; nextAttemptAt: string | null }

/** De brev som saknas just nu, äldst först. Nästa försök är null när ingen hämtning är planerad. */
export function unreadManualLetters(mailbox: { metadata: unknown; is_active: boolean; is_verified: boolean; last_polled_at: string | null; poll_interval_minutes: number | null }): UnreadLetter[] {
  const scan = object(object(mailbox.metadata).manual_imap_scan)
  if (typeof scan.uid_validity !== 'string' || typeof scan.mailbox_fingerprint !== 'string') return []
  const current = { uid_validity: scan.uid_validity, mailbox_fingerprint: scan.mailbox_fingerprint }
  const interval = Number(mailbox.poll_interval_minutes)
  const lastPoll = Date.parse(mailbox.last_polled_at ?? '')
  const nextPoll = Number.isNaN(lastPoll) ? 0 : lastPoll + (interval > 0 ? interval : 5) * 60_000
  return Object.entries(readMessageAttempts(mailbox.metadata))
    .filter(([, attempt]) => stillMissing(attempt, current))
    .sort(([, a], [, b]) => Number(Boolean(b.lost_at)) - Number(Boolean(a.lost_at)) || (a.uid ?? 0) - (b.uid ?? 0))
    .map(([key, attempt]) => {
      const slow = attempt.dead_lettered_at ? Date.parse(attempt.last_attempt_at) + SLOW_RETRY_MS : 0
      const next = Math.max(nextPoll, Number.isNaN(slow) ? 0 : slow)
      return {
        key, lost: Boolean(attempt.lost_at), attempts: attempt.attempts,
        receivedAt: typeof attempt.received_at === 'string' && !Number.isNaN(Date.parse(attempt.received_at)) ? attempt.received_at : null,
        sender: typeof attempt.sender === 'string' && attempt.sender ? attempt.sender : null,
        nextAttemptAt: !attempt.lost_at && mailbox.is_active && mailbox.is_verified ? new Date(next).toISOString() : null,
      }
    })
}
