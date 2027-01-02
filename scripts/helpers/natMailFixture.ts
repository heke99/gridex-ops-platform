// Native mail fixture: real local PostgreSQL + the owned GreenMail (IMAPS 3993 / SMTPS 3465, strict TLS,
// throwaway local CA trusted only through NODE_EXTRA_CA_CERTS). No product TLS check is changed.
import {execFileSync} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {ImapFlow} from 'imapflow'
import nodemailer from 'nodemailer'
import {resolveImapTls} from '@/lib/inbound-mail/imapTls'

export const HOST = '127.0.0.1'
export const IMAPS = 3993
export const SMTPS = 3465
export const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
export const MAIL_USER = 'mailer'
export const MAIL_PASS = 'mailpw'
/** Shared Ediel sender mailbox. GreenMail runs with auth disabled (its configured-user login cannot contain '@'), so this address is
 * created by its first SMTP login; it is deliberately not a preconfigured user. TLS verification stays on. */
export const OUT_ADDRESS = 'ediel-out@localhost'
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

export const lit = (value: unknown): string => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return "'" + String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''") + "'"
}

/** Run SQL as the production `postgres` role. The last statement may return one JSON value (SELECT to_jsonb(..)). */
export function sql<T = unknown>(statement: string): T {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('local_native_only')
  const out = execFileSync('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    {input: statement, encoding: 'utf8', timeout: 30000, maxBuffer: 8_000_000}).trim()
  if (!out) return undefined as T
  const lines = out.split('\n')
  const last = lines[lines.length - 1]
  try { return JSON.parse(last) as T } catch { return last as unknown as T }
}

export function imapClient(user: string = MAIL_USER, pass: string = MAIL_PASS) {
  return new ImapFlow({host: HOST, port: IMAPS, ...resolveImapTls({host: HOST, port: IMAPS, secure: true, environment: 'test'}),
    auth: {user, pass}, logger: false, connectionTimeout: 10000, greetingTimeout: 10000})
}

export function smtpTransport() {
  return nodemailer.createTransport({host: HOST, port: SMTPS, secure: true, auth: {user: MAIL_USER, pass: MAIL_PASS},
    requireTLS: true, tls: {rejectUnauthorized: true, minVersion: 'TLSv1.2'}})
}

/** Remove every message of the INBOX so a test starts from a known mailbox (UIDVALIDITY is kept by GreenMail). */
export async function purgeMailbox(user: string = MAIL_USER, pass: string = MAIL_PASS): Promise<void> {
  const client = imapClient(user, pass)
  await client.connect()
  try {
    const lock = await client.getMailboxLock('INBOX')
    try {
      if ((client.mailbox as {exists?: number}).exists) await client.messageDelete('1:*')
    } finally { lock.release() }
  } finally { await client.logout() }
}

export type MailboxMessage = {uid: number; flags: string[]; source: Buffer}
export async function readMailbox(user: string = MAIL_USER, pass: string = MAIL_PASS): Promise<MailboxMessage[]> {
  const client = imapClient(user, pass)
  await client.connect()
  const found: MailboxMessage[] = []
  try {
    const lock = await client.getMailboxLock('INBOX')
    try {
      if ((client.mailbox as {exists?: number}).exists) {
        for await (const m of client.fetch('1:*', {uid: true, flags: true, source: true}))
          found.push({uid: m.uid, flags: [...(m.flags ?? [])], source: m.source as Buffer})
      }
    } finally { lock.release() }
  } finally { await client.logout() }
  return found
}

/** Deliver one raw RFC-822 message to the polled mailbox over verified SMTPS. */
async function deliverRaw(address: string, raw: string | Buffer): Promise<void> {
  const transport = smtpTransport()
  await transport.sendMail({envelope: {from: 'second@localhost', to: [address]}, raw})
  transport.close()
}

function edifactMail(address: string, input: {messageId: string; edifact: string; from?: string; subject?: string; date?: string}): string {
  return [`From: ${input.from ?? 'nat@example.invalid'}`, `To: ${address}`, `Subject: ${input.subject ?? 'EDIEL'}`,
    `Message-ID: <${input.messageId}>`, `Date: ${input.date ?? new Date().toUTCString()}`, 'MIME-Version: 1.0',
    'Content-Type: application/edifact', 'Content-Transfer-Encoding: 7bit', '', input.edifact, ''].join('\r\n')
}

/** Every suite shares one database, and the engine works through the whole mail queue. Jobs that an earlier suite left behind
 * would be counted as this suite's failures, so close them. Jobs created by this suite are never touched. */
const suiteStartedAt = new Date().toISOString()
function closeJobsFromEarlierSuites(): void {
  sql(`UPDATE public.inbound_processing_jobs SET status='failed',locked_at=NULL,locked_by=NULL
    WHERE status IN ('received','queued','retry','processing') AND created_at<${lit(suiteStartedAt)}; SELECT to_jsonb(true)`)
}

/** Company + active mailbox row pointing at the local IMAPS endpoint. The password is passed by env reference only. */
export function seedPollMailbox(companyId: string = randomUUID()) {
  process.env.NATMAIL_IMAP_PASS = MAIL_PASS
  closeJobsFromEarlierSuites()
  const mailboxId = randomUUID()
  // GreenMail creates this loopback account on login. One physical account per
  // mailbox keeps prior companies out of both address and IMAP ownership checks.
  const address = `poll-${mailboxId}@example.invalid`
  sql(`INSERT INTO public.companies(id,name,status) VALUES(${lit(companyId)},'Synthetic native mail company','active') ON CONFLICT DO NOTHING;
    INSERT INTO public.ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,imap_host,imap_port,username,secret_reference,
      is_active,poll_interval_minutes,metadata,smtp_host,smtp_port,smtp_from)
    VALUES(${lit(mailboxId)},${lit(companyId)},'test','Synthetic native IMAPS mailbox',${lit(address)},${lit(HOST)},${IMAPS},${lit(address)},
      'env:NATMAIL_IMAP_PASS',true,5,'{"imap_secure":true}'::jsonb,${lit(HOST)},${SMTPS},${lit(address)});`)
  return {
    companyId, mailboxId, address,
    deliverRaw: (raw: string | Buffer) => deliverRaw(address, raw),
    edifactMail: (input: Parameters<typeof edifactMail>[1]) => edifactMail(address, input),
    imapClient: () => imapClient(address),
    readMailbox: () => readMailbox(address),
    purgeMailbox: () => purgeMailbox(address),
  }
}

/** Move every pending IMAP retry of the mailbox into the past (the product schedules retries by wall clock). */
export function makeImapRetriesDue(mailboxId: string): void {
  sql(`UPDATE public.ediel_mailboxes m SET metadata=jsonb_set(m.metadata,'{ediel_imap_scan_v1,retries_v1}',
    (SELECT jsonb_object_agg(s.k,(SELECT jsonb_object_agg(u.k,jsonb_set(u.v,'{nextAttemptAt}',to_jsonb(to_char((now() AT TIME ZONE 'UTC')-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))))
      FROM jsonb_each(s.v) u(k,v))) FROM jsonb_each(m.metadata#>'{ediel_imap_scan_v1,retries_v1}') s(k,v))) WHERE m.id=${lit(mailboxId)}; SELECT to_jsonb(true)`)
}

export async function loadMailbox(mailboxId: string) {
  const {supabaseService} = await import('@/lib/supabase/service')
  const {data, error} = await supabaseService.from('ediel_mailboxes').select('*').eq('id', mailboxId).single()
  if (error) throw error
  return data as never
}
