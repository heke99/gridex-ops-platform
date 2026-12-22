/**
 * What has actually happened to an open supplier switch request. "We are
 * waiting for an answer" may only be said about a request that has been sent.
 */
type JsonRecord = Record<string, unknown>

export type OpenSwitchProgress = {
  state: 'held' | 'sent' | 'not_sent'
  blockers: Array<{ code: string; message: string }>
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

export function openSwitchProgress(request: unknown): OpenSwitchProgress {
  const row = record(request)
  const status = text(row.status)
  const metadata = record(row.metadata)
  const dispatch = record(metadata.dispatch_blocker)
  const blockers: OpenSwitchProgress['blockers'] = []
  const add = (code: string | null, message: string | null) => {
    if (message && !blockers.some((item) => item.message === message)) blockers.push({ code: code ?? 'supplier_switch_held', message })
  }
  const sent = Boolean(text(row.submitted_at) || text(row.outbound_z03_message_id)) || status === 'submitted' || status === 'waiting_response'
  // A dispatch blocker is cleared on a successful send; one left on a sent request is old.
  const dispatchHeld = !sent && Boolean(text(dispatch.blocker_code) || text(dispatch.blocker_reason))
  if (row.lifecycle_blocked === true || status === 'manual_followup_required' || dispatchHeld) {
    if (Array.isArray(metadata.supplier_switch_blockers)) {
      for (const item of metadata.supplier_switch_blockers.map(record)) add(text(item.code), text(item.message))
    }
    if (dispatchHeld) add(text(dispatch.blocker_code), text(dispatch.blocker_reason))
    if (blockers.length === 0) {
      add(text(row.lifecycle_block_source), text(row.pause_reason) ?? 'Leverantörsbytet är stoppat och behöver hanteras av en handläggare.')
    }
    return { state: 'held', blockers }
  }
  return { state: sent ? 'sent' : 'not_sent', blockers }
}
