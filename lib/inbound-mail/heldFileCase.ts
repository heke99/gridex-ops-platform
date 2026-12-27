import type { InterchangeFileCheck } from '@/lib/ediel/ack/ombudContrl'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { heldContentReason, rejectedFileReason, type FileReply } from './interchangeFileCase'
import { recordRejectedInterchangeCase } from './unreadableMailCase'

/** Ärendet för en hållen fil utan bolag. En felfri fil med UTILTS har ett innehåll att avgöra, en avvisad fil ett fel. */
export async function recordHeldFileCase(input: { mailId: string; mailboxId: string | null; environment: EdielEnvironment; receivedAt: string | null
  messageCount: number; interchangeService: Record<string, unknown>; reply: FileReply; cause?: 'interchange_file_content_held' }): Promise<string> {
  const { mailId, mailboxId, environment, receivedAt, messageCount, reply, cause } = input
  const received = receivedAt && Number.isFinite(Date.parse(receivedAt)) ? new Date(receivedAt) : null, at = received ?? new Date()
  const content = cause !== undefined && (input.interchangeService.ombudContrl as { outcome?: unknown } | null | undefined)?.outcome === 'positive'
  const reason = content ? heldContentReason(messageCount, reply, at)
    : rejectedFileReason(messageCount, input.interchangeService.fileCheck as InterchangeFileCheck, reply, at)
  await recordRejectedInterchangeCase({ mailId, companyId: null, storedCompanyId: null, mailboxId, environment, reason, receivedAt,
    dueAt: received && (content || reply.state !== 'queued') ? addEdielAckDeadline(received).toISOString() : null, ...(content ? { cause } : {}) })
  return reason
}
