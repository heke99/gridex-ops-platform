type Thread = { fromName: string | null; headers: Record<string, string> }
const MESSAGE_ID = /^<[!-;=?-~]+@[!-;=?-~]+>$/

/** Rubrikerna som håller ett svar i nätägarens tråd. Uppgifterna är framräknade i databasen; formatet prövas igen här. */
export function mailReplyThread(value: unknown): Thread {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { fromName: null, headers: {} }
  const mail = value as Record<string, unknown>
  const id = (raw: unknown) => typeof raw === 'string' && MESSAGE_ID.test(raw) ? raw : null
  const inReplyTo = id(mail.in_reply_to)
  const references = (Array.isArray(mail.references) ? mail.references : []).map(id).filter((entry): entry is string => entry !== null)
  // Ett svar som tappat sin tråd ska stanna, inte gå iväg som ett nytt mejl.
  if (!inReplyTo || !references.includes(inReplyTo)) throw new Error('Svaret saknar id för tråden.')
  const name = typeof mail.from_name === 'string' ? mail.from_name.replace(/[\p{Cc}"<>\\]+/gu, ' ').trim() : ''
  return { fromName: name || null, headers: { 'In-Reply-To': inReplyTo, References: references.join(' ') } }
}
