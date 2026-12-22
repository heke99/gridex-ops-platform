import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { NextRequest } from 'next/server'
import { vi } from 'vitest'
import { form, go, type Journey, type Mail } from './resa'
import type { Company } from './bolag'

/*
 * Det manuella mejlet mellan bolaget och nätägaren. Simulerat, för att det ligger utanför systemet:
 *  - brevlådans IMAP-server: tar emot nätägarens mejl och lämnar ut det till systemets egen hämtning.
 *  - nätägarens DKIM-nyckel i DNS. Mejlet signeras på riktigt och systemets egen kontroll godkänner det.
 *  - nätägarens handläggare: läser begäran och svarar på det ärendenummer som står i den.
 */
const OPS_MAIL = 'leverantorsbyte@kundresan.example'
const GRID_DOMAIN = 'mellansjo.example'
export const GRID_DESK = `natkund@${GRID_DOMAIN}`
const inbox: Array<{ uid: number; source: Buffer; envelope: Record<string, unknown>; seen: boolean }> = []
const key = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { format: 'der', type: 'spki' }, privateKeyEncoding: { format: 'pem', type: 'pkcs8' } })

vi.mock('node:dns/promises', async (original) => {
  const actual = await original<typeof import('node:dns/promises')>()
  class Resolver extends actual.Resolver {
    resolveTxt = (async (name: string) => {
      if (name === `post._domainkey.${GRID_DOMAIN}`) return [[`v=DKIM1; k=rsa; p=${key.publicKey.toString('base64')}`]]
      throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    }) as InstanceType<typeof actual.Resolver>['resolveTxt']
  }
  return { ...actual, Resolver, default: { ...actual, Resolver } }
})
vi.mock('imapflow', () => ({ ImapFlow: class {
  // Bara bolagets egen brevlåda har post; plattformens delade är tom.
  constructor(options: { auth: { user: string } }) { this.mine = options.auth.user === OPS_MAIL }
  private mine: boolean
  get mailbox() { return { uidValidity: BigInt(1), uidNext: inbox.length + 1 } }
  async connect() {}
  async logout() {}
  async getMailboxLock() { return { release() {} } }
  async search(query: { seen?: boolean; uid?: string }) { return inbox.filter((mail) => this.mine && (query.seen === false ? !mail.seen : mail.uid >= Number(query.uid!.split(':')[0]))).map((mail) => mail.uid) }
  async fetchOne(uid: string) { const mail = inbox.find((row) => row.uid === Number(uid)); return mail && { uid: mail.uid, source: mail.source, envelope: mail.envelope, internalDate: new Date() } }
  async messageFlagsAdd(uid: number) { inbox.find((row) => row.uid === uid)!.seen = true; return true }
} }))

/** Plattformen registrerar bolagets brevlåda för leverantörsbyten och nätägarens adress för frågor om anläggningar, på sina egna sidor. */
export async function openGridOwnerMailRoute(j: Journey, c: Company, { gridOwnerId = c.gridOwnerId, email = GRID_DESK } = {}) {
  await j.actAs(c.admin)
  process.env.MANUAL_OPS_IMAP_PASS = 'kundresan'
  // Utanför drift skickar systemet bara till en uttryckligen angiven adress.
  process.env.MANUAL_GRID_OWNER_SAFE_RECIPIENT = email
  const { saveManualMailboxAction } = await import('@/app/admin/manual-mailboxes/actions')
  await go(saveManualMailboxAction(form({ mailbox_name: 'Leverantörsbyten', mailbox_type: 'general_manual_operations', environment: 'test', from_email: OPS_MAIL, imap_host: 'imap.kundresan.example', imap_port: 993, imap_secure: 'on',
    company_id: c.companyId, is_active: 'on', is_verified: 'on' })))
  const { upsertGridOwnerContactChannelAction } = await import('@/app/admin/network-owners/[id]/contact-channels/actions')
  await go(upsertGridOwnerContactChannelAction(form({ grid_owner_id: gridOwnerId, channel_type: 'facility_information_request', email, company_id: c.companyId, is_enabled: 'on', is_verified: 'on' })))
}

const cron = (path: string, method: string) => new NextRequest(`https://ops.example.invalid${path}`, { method, headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })
export async function sendGridOwnerMail(j: Journey): Promise<Mail[]> {
  const before = j.mail.length
  const { POST } = await import('@/app/api/internal/manual-email/outbox/process/route')
  const response = await POST(cron('/api/internal/manual-email/outbox/process', 'POST'))
  if (response.status !== 200) throw new Error(await response.text())
  return j.mail.slice(before)
}

/** Nätägaren svarar på begäran från sin egen adress. Systemets hämtning av brevlådan läser svaret. */
export async function gridOwnerReplies(request: Mail, answer: string[], from = GRID_DESK) {
  const subject = `Re: ${request.subject}`.replace(/[^\x20-\x7e]/g, '')
  const id = `<${randomUUID()}@${GRID_DOMAIN}>`
  const fields = [['From', `Natkund <${from}>`], ['To', OPS_MAIL], ['Subject', subject], ['Message-ID', id], ['MIME-Version', '1.0'], ['Content-Type', 'text/plain; charset=utf-8'], ['Content-Transfer-Encoding', '8bit']]
  const body = `${answer.join('\r\n')}\r\n`
  const signature = `DKIM-Signature: v=1; a=rsa-sha256; c=simple/simple; d=${GRID_DOMAIN}; s=post; h=${fields.map(([name]) => name.toLowerCase()).join(':')}; bh=${createHash('sha256').update(body).digest('base64')}; b=`
  const head = fields.map(([name, value]) => `${name}: ${value}\r\n`).join('')
  const proof = sign('sha256', Buffer.from(head + signature), createPrivateKey(key.privateKey)).toString('base64')
  inbox.push({ uid: inbox.length + 1, seen: false, source: Buffer.from(`${signature}${proof}\r\n${head}\r\n${body}`), envelope: { messageId: id, subject, from: [{ name: 'Natkund', address: from }], to: [{ address: OPS_MAIL }] } })
  const { GET } = await import('@/app/api/internal/manual-inbound/cron/route')
  const response = await GET(cron('/api/internal/manual-inbound/cron', 'GET'))
  return await response.json() as Record<string, unknown>
}
