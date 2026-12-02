// Scriptable loopback SMTPS server for the failure semantics GreenMail cannot produce (4xx/5xx replies, a connection that
// ends after DATA but before the final reply). TLS uses the same throwaway local CA as GreenMail (certificate for 127.0.0.1),
// and the product client keeps rejectUnauthorized. Accepted messages are retained so a test can compare the received bytes.
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {createServer, type Server, type TLSSocket} from 'node:tls'

export type SmtpScript = {
  /** Reply to RCPT TO, e.g. '450 4.2.0 mailbox busy'. Default: 250. */
  rcpt?: string
  /** Reply to MAIL FROM. Default 250. */
  mailFrom?: string
  /** After the message body is received: 'accept' (250), a literal reply line, or 'drop' = close without a final reply. */
  afterData?: 'accept' | 'drop' | string
}
export type ScriptedMessage = {from: string; to: string[]; raw: Buffer; finalReply: string}

export async function startScriptedSmtp(initial: SmtpScript = {}) {
  const pkiDir = dirname(process.env.NODE_EXTRA_CA_CERTS ?? '')
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321' || !pkiDir || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw Error('owned_local_verified_tls_required')
  const script: SmtpScript = {...initial}
  const messages: ScriptedMessage[] = []
  const stats = {connections: 0, rcptAttempts: 0, dataStarted: 0, dropped: 0}
  const sockets = new Set<TLSSocket>()
  const server: Server = createServer({key: readFileSync(join(pkiDir, 'server.key')), cert: readFileSync(join(pkiDir, 'server.pem')), minVersion: 'TLSv1.2'}, socket => {
    sockets.add(socket); stats.connections++
    socket.setTimeout(15000, () => socket.destroy())
    socket.on('error', () => undefined); socket.on('close', () => sockets.delete(socket))
    let buffer = Buffer.alloc(0), from: string | null = null, rcpts: string[] = [], data: Buffer[] | null = null, challenge = false
    const reply = (text: string) => socket.write(text + '\r\n')
    reply('220 scripted.localhost ESMTP SYNTHETIC SCRIPTED')
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.subarray(0, end); buffer = buffer.subarray(end + 2)
        if (data) {
          if (line.length === 1 && line[0] === 46) {
            const body = Buffer.concat(data); data = null
            const mode = script.afterData ?? 'accept'
            if (mode === 'drop') { stats.dropped++; messages.push({from: from ?? '', to: rcpts, raw: body, finalReply: 'DROPPED'}); socket.destroy(); return }
            const final = mode === 'accept' ? '250 2.0.0 scripted accepted' : mode
            messages.push({from: from ?? '', to: rcpts, raw: body, finalReply: final}); reply(final)
            from = null; rcpts = []
          } else data.push(Buffer.from(line[0] === 46 ? line.subarray(1) : line), Buffer.from('\r\n'))
          continue
        }
        const text = line.toString('ascii'), command = text.split(' ', 1)[0].toUpperCase()
        if (challenge) { challenge = false; reply('235 2.7.0 ok'); continue }
        if (command === 'EHLO' || command === 'HELO') reply('250-scripted.localhost\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SIZE 8388608')
        else if (command === 'AUTH') { const parts = text.split(/\s+/); if (parts[1]?.toUpperCase() === 'PLAIN' && parts[2]) reply('235 2.7.0 ok'); else if (parts[1]?.toUpperCase() === 'PLAIN') { challenge = true; reply('334 ') } else reply('235 2.7.0 ok') }
        else if (command === 'MAIL') { const r = script.mailFrom ?? '250 2.1.0 ok'; if (r.startsWith('250')) from = text; reply(r) }
        else if (command === 'RCPT') { stats.rcptAttempts++; const r = script.rcpt ?? '250 2.1.5 ok'; if (r.startsWith('250')) rcpts.push(text); reply(r) }
        else if (command === 'DATA') { if (!rcpts.length) reply('503 5.5.1 need RCPT'); else { stats.dataStarted++; data = []; reply('354 end with <CRLF>.<CRLF>') } }
        else if (command === 'RSET') { from = null; rcpts = []; reply('250 2.0.0 reset') }
        else if (command === 'NOOP') reply('250 2.0.0 ok')
        else if (command === 'QUIT') { reply('221 2.0.0 bye'); socket.end() }
        else reply('500 5.5.2 unsupported')
      }
    })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen({host: '127.0.0.1', port: 0}, () => resolve()) })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('scripted_smtp_listener_required')
  return {port: address.port, script, messages, stats,
    reset() { messages.length = 0; stats.connections = stats.rcptAttempts = stats.dataStarted = stats.dropped = 0 },
    async close() { for (const s of sockets) s.destroy(); await new Promise<void>(resolve => server.close(() => resolve())) }}
}
