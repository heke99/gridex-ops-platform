import { RELAY_TRACE_MAX_HEADER_BYTES } from './relayTrace'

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

// Reads one unfolded field by RFC 5322: a quoted string becomes a single " and a comment a space, so nothing the sender
// chose (address, HELO) can look like structure. Null when the text has no certain reading.
function scan(value: string, quotesInComments: boolean): { text: string; quoted: string[] } | null {
  let text = '', own = '', comment = '', depth = 0, inQuotes = false
  const quoted: string[] = []
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (depth && (ch === '"' || ch === ';')) comment += ch
    if (ch === '\\' && (inQuotes || depth)) {
      if (++i === value.length) return null
      own += value[i]
    } else if (inQuotes) {
      if (ch !== '"') { own += ch; continue }
      inQuotes = false
      if (depth) continue
      // Text directly after the closing mark means that the server copied a quoted address without protecting its marks.
      if (i + 1 < value.length && !/[ \t;@,(]/.test(value[i + 1])) return null
      quoted.push(own)
      text += '"'
    } else if (ch === '"' && (!depth || quotesInComments)) { inQuotes = true; own = '' }
    else if (ch === '(') depth++
    else if (ch === ')') { if (--depth < 0) return null; if (depth) continue
      // An address whose marks are unprotected can open a comment that swallows the next result.
      if (comment.includes('"') && comment.includes(';')) return null
      comment = ''
      text += ' '
    }
    else if (!depth) {
      // Outside a quoted string a backslash escapes nothing, but the writer may have meant it to.
      if (ch === '\\' && /["();\\]/.test(value[i + 1] ?? '')) return null
      text += ch
    }
  }
  return inQuotes || depth ? null : { text: text.replace(/[ \t]+/g, ' '), quoted }
}

// A quotation mark has no meaning inside a comment. A server may still copy a quoted address there unescaped,
// and then its parentheses move the end of the comment. Only a text that reads alike both ways is certain.
function readField(value: string) {
  if (/[\0-\x08\n-\x1f\x7f]/.test(value)) return null
  const read = scan(value, false), other = scan(value, true)
  return read && read.text === other?.text ? read : null
}

const METHOD = /^(spf|dkim|dmarc)(?:\/\d+)?=([a-z]+)$/i
const RESULT = /^[a-z][\w.-]*(?:\/\d+)?=[^ ]*$/i
const PROPERTY = /^[a-z][\w.-]*=[^ ]*$/i
const NAMES_METHOD = /^(?:spf|dkim|dmarc)(?![\w-])/i

export function receiverChecks(raw: string, server: ReceivingServer | null): ReceiverChecks {
  if (!server || ![server.authservId, server.receivedBy].every(name => /^[a-z0-9.-]+$/.test(name))) return missing
  // The same limit as inspectMimeStructure: the blank line may begin at the limit itself.
  const start = raw.slice(0, RELAY_TRACE_MAX_HEADER_BYTES + 4)
  const end = start.search(/\r?\n\r?\n/)
  if (end < 0 || end > RELAY_TRACE_MAX_HEADER_BYTES) return failed
  const headers = start.slice(0, end).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  const boundary = headers.findIndex(line => /^received\s*:/i.test(line))
  if (boundary < 0) return missing
  const trace = readField(headers[boundary].slice(headers[boundary].indexOf(':') + 1))
  if (!trace) return failed
  const by = [...(' ' + trace.text.split(';')[0]).matchAll(/ by ([^ ]+)/ig)].map(match => match[1].toLowerCase())
  if (!by.includes(server.receivedBy)) return missing
  if (by.length !== 1) return failed
  const result = { ...missing }
  for (const header of headers.slice(0, boundary)) {
    if (!/^authentication-results[ \t]*:/i.test(header)) continue
    const read = readField(header.slice(header.indexOf(':') + 1))
    if (!read) return failed
    const [name, ...parts] = read.text.split(';')
    const [id, ...version] = name.replace(/"/g, () => read.quoted.shift()!).trim().toLowerCase().split(' ')
    if (id !== server.authservId) continue
    if (version.length > 1 || version.some(value => !/^\d+$/.test(value))) return failed
    const inconclusive = new Set<string>(), passed = new Set<keyof ReceiverChecks>()
    for (const part of parts) {
      const [first, ...properties] = part.replace(/ ?([=/.]) ?/g, '$1').trim().split(' ')
      if (!first || (first.toLowerCase() === 'none' && !properties.length)) continue
      const match = METHOD.exec(first)
      // The server's own line has another form than RFC 8601 allows: what it says is not certain.
      if (!RESULT.test(first) || properties.some(value => NAMES_METHOD.test(value))
        || (match ? !properties.every(value => PROPERTY.test(value)) : NAMES_METHOD.test(first))) return failed
      if (!match) continue
      const key = match[1].toLowerCase() as keyof ReceiverChecks
      const value = match[2].toLowerCase()
      if (value === 'none' || value === 'neutral') inconclusive.add(key)
      else if (value === 'pass') passed.add(key)
      else result[key] = 'fail'
    }
    // Both "none" or "neutral" and "pass" for one method in one line: one of them may be text the sender chose. It proves nothing.
    for (const key of passed) if (!inconclusive.has(key) && result[key] !== 'fail') result[key] = 'pass'
  }
  return result
}
