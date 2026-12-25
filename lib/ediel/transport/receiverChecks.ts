import { stripComments, RELAY_TRACE_MAX_HEADER_BYTES } from './relayTrace'

type Verdict = 'pass' | 'fail' | 'unknown'
export type ReceiverChecks = Record<'spf' | 'dkim' | 'dmarc', Verdict>
const missing: ReceiverChecks = { spf: 'unknown', dkim: 'unknown', dmarc: 'unknown' }
const failed: ReceiverChecks = { spf: 'fail', dkim: 'fail', dmarc: 'fail' }

// Operator-pinned IMAP endpoint -> receiving server. The name in Received (RECEIVED_BY)
// may differ from the name in Authentication-Results (AUTHSERV_ID); without RECEIVED_BY
// one name serves for both. Both are compared exactly. Only configure gateways
// which prepend their own Received on every delivery and place their
// Authentication-Results above it. A matching name further down is untrusted.
export type ReceivingServer = { authservId: string; receivedBy: string }
export function receivingServer(imap: string | null, environment: string | null): ReceivingServer | null {
  if (!imap || (environment !== 'production' && environment !== 'test')) return null
  const prefix = 'GRIDEX_SHARED_EDIEL_' + environment.toUpperCase() + '_'
  const endpoint = process.env[prefix + 'IMAP_HOST']?.trim().toLowerCase()
  if (!endpoint || endpoint !== imap.trim().toLowerCase()) return null
  const name = (key: string) => process.env[prefix + key]?.trim().toLowerCase() || null
  const authservId = name('AUTHSERV_ID')
  return authservId ? { authservId, receivedBy: name('RECEIVED_BY') ?? authservId } : null
}

export function receiverChecks(raw: string, server: ReceivingServer | null): ReceiverChecks {
  if (!server || ![server.authservId, server.receivedBy].every(name => /^[a-z0-9.-]+$/.test(name))) return missing
  const start = raw.slice(0, RELAY_TRACE_MAX_HEADER_BYTES)
  const end = start.search(/\r?\n\r?\n/)
  if (end < 0) return missing
  const headers = start.slice(0, end).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  const boundary = headers.findIndex(line => /^received\s*:/i.test(line))
  if (boundary < 0) return missing
  const trace = stripComments(headers[boundary])?.text
  const by = trace?.split(';')[0].match(/\sby\s+([^\s]+)/ig)
  if (by?.length !== 1 || by[0].trim().split(/\s+/)[1].toLowerCase() !== server.receivedBy) return missing
  const result = { ...missing }
  for (const header of headers.slice(0, boundary)) {
    if (!/^authentication-results:/i.test(header)) continue
    const text = stripComments(header.slice(header.indexOf(':') + 1))?.text
    if (!text) return failed
    const [id, ...parts] = text.split(';')
    if (id.trim().toLowerCase().replace(/\s+\d+$/, '') !== server.authservId) continue
    for (const part of parts) {
      const match = /^\s*(spf|dkim|dmarc)(?:\/\d+)?\s*=\s*([a-z]+)(?:\s|$)/i.exec(part)
      if (!match) {
        if (/^\s*(spf|dkim|dmarc)\b/i.test(part)) return failed
        continue
      }
      const key = match[1].toLowerCase() as keyof ReceiverChecks
      const value = match[2].toLowerCase()
      if (value === 'none' || value === 'neutral') continue
      if (value !== 'pass') result[key] = 'fail'
      else if (result[key] !== 'fail') result[key] = 'pass'
    }
  }
  return result
}
