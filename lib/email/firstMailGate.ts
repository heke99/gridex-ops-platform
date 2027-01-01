import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { getEmailProvider } from './providers'
import type { EmailAttachment } from './providers/types'

export type MailTransportClaim = {
  channel: 'customer_email' | 'manual_email'
  id: string
  lock: string | null
  to: string
  from: string
  replyTo?: string | null
  subject: string
  html: string
  text?: string | null
  attachments: EmailAttachment[]
  request?: {
    id: string | null; owner: string | null; customer: string | null
    site: string | null; type: string | null; target: string | null
  }
}

// Matches the compact text[] representation in gridex_first_mail.content_v1.
// Never retransmit message content, personal details or attachments to the RPC.
export function mailTransportDigest(mail: MailTransportClaim) {
  const values = [mail.to, mail.from, mail.replyTo ?? null, mail.subject, mail.html, mail.text ?? null,
    ...mail.attachments.flatMap(a => [a.filename, a.content, a.contentType ?? null])]
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

// Bind the request whose contact was checked by the worker to the same
// request under SQL locks, also after the first delivery.
export function manualRequestDigest(mail: MailTransportClaim) {
  const r = mail.request
  if (mail.channel !== 'manual_email' || !r?.id || !r.owner || !r.customer || !r.site || !r.type) return null
  return createHash('sha256').update(JSON.stringify([r.id, r.owner, r.customer, r.site, r.type, r.target])).digest('hex')
}

export async function mailTransportBlocker(companyId: string, mail: MailTransportClaim) {
  if (process.env.VERCEL_ENV !== 'production' || process.env.GRIDEX_E2E_TARGET ||
      process.env.GRIDEX_E2E_ALLOW_OUTBOUND === 'NO') return 'mail_delivery_environment_blocked'
  if (!mail.id || !mail.lock || !mail.to || !mail.from) return 'mail_delivery_claim_missing'
  // Saknas nyckeln till leverantören ska det märkas här, innan ägarens ja reserveras. Mejlet försöker då igen senare.
  getEmailProvider().requireReady?.()
  try {
    const ask = () => supabaseService.rpc('gridex_first_mail_transport_v1', {
      p_company: companyId, p_channel: mail.channel, p_id: mail.id, p_claim: mail.lock!,
      p_content: mailTransportDigest(mail), p_scope: manualRequestDigest(mail)!,
    })
    let answer = await ask()
    // Ägaren kan läsa mejlet just nu. Då är raden låst en kort stund och inget har beslutats.
    for (let wait = 0; wait < 3 && answer.error?.code === '55P03'; wait += 1) {
      await new Promise(resolve => setTimeout(resolve, 200))
      answer = await ask()
    }
    const { error, data, status } = answer
    if (!error && status === 200) {
      if (data === 'allowed') return null
      if (data === 'platform_outbound_paused' || data === 'outbound_frozen' || data === 'first_mail_owner_consent_required' ||
          data === 'invoice_mail_approval_required' || data === 'manual_mail_separate_approval_required') return String(data)
    }
  } catch {
    // A lost decision cannot authorize calling the provider.
  }
  return 'mail_delivery_unverified'
}
