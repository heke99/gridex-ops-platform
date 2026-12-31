import 'server-only'
import { createHash } from 'node:crypto'
import { cleanSigningOrigin, configuredSigningOrigin } from '../auth/signingOrigin'

type Subject = Readonly<{companyId: string; customerId: string; contractId: string}>
type ApprovedOrigin = Readonly<{companyId: string; origin: string; revision: string; active: true; derived?: boolean}>
type Template = Readonly<{template_id: string; template_key: string; language: string;
  subject: string; body_html: string; body_text?: string | null; updated_at?: string | null}>
type Message = Readonly<{subject: string; html: string; text: string}>
type Proof = Readonly<{origin: string; revision: string; digest: string}>

function required(value: unknown): asserts value {
  if (!value) throw new Error('signature_origin_unconfirmed')
}
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const hex = (v: string) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const valid = (s: string) => typeof s === 'string' && s.length <= 1048576 && s.trim().length > 0

// Use the original signing configuration and the versioned template snapshot
// already stored by the command. No new approval, domain setting or DB table.
// Caller must obtain the template from the server for this company and revision.
export function serverPolicy(companyId: string, template: Template, templateVersion: string): ApprovedOrigin {
  required(valid(companyId) && template && valid(template.template_id) &&
    template.template_key === 'contract.signature_requested' && template.language === 'sv' &&
    valid(template.subject) && valid(template.body_html) &&
    (template.body_text == null || typeof template.body_text === 'string') &&
    typeof templateVersion === 'string' && (!template.updated_at || templateVersion === template.updated_at))
  const origin = configuredSigningOrigin()
  const revision = hash(JSON.stringify(['signature-template/1', companyId, origin, template.template_id,
    templateVersion, template.subject, template.body_html, template.body_text ?? null]))
  return { companyId, origin, revision, active: true, derived: !template.body_text }
}

// Never derive policy from the candidate link or a form.
function current(key: Subject, policy: ApprovedOrigin) {
  required(key && policy && valid(key.companyId) && valid(key.customerId) && valid(key.contractId))
  required(policy.active === true && valid(policy.revision) && key.companyId === policy.companyId)
  const origin = configuredSigningOrigin()
  required(origin === cleanSigningOrigin(policy.origin))
  return origin
}

export function makeSigningUrl(key: Subject, policy: ApprovedOrigin, token: string) {
  required(hex(token))
  return current(key, policy) + '/sign/contract/' + token
}

// Narrow, auditable template subset. Hold any unsupported HTML for review.
// No regex inference from arbitrary HTML. Require the same exact signing link across both
// formats and allow no other attributes, active tags, escaped URLs or links.
function checkBodies(mail: Message, url: string, token: string, derived: boolean) {
  required(mail && valid(mail.subject) && valid(mail.html) && valid(mail.text))
  const marker = '<a href="' + url + '">'
  const [before, tail, extra] = mail.html.split(marker)
  required(extra === undefined && tail !== undefined)
  const [label, after, more] = tail.split('</a>')
  required(more === undefined && after !== undefined && valid(label) && !/[<>]/.test(label))
  // The actual renderer derives plain text by stripping HTML if body_text
  // is absent. In this case only, require its exact link-free projection.
  const plain = mail.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  if (derived) required(mail.text === plain)
  const [left, right, repeated] = derived ? [plain, ''] : mail.text.split(url)
  required(repeated === undefined && right !== undefined && (derived || !left || /\s$/u.test(left)) &&
    (!right || /^\s/u.test(right)))
  for (const value of [mail.subject, before, label, after, left, right]) {
    const text = value.replace(/<\/?(?:p|strong|em)>|<br\s*\/?>/g, '')
      .replace(/&(?:amp|lt|gt|quot|#39);/g, '')
    required(!/[<>\\\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))
    required(!/(?:&(?:#|\w+;)|:\/|\/\/|www\.|\/sign\/contract\/|[0-9a-f]{64})/i.test(text))
    required(!text.includes(token))
  }
}

function inspect(key: Subject, policy: ApprovedOrigin, mail: Message, tokenHash: string): Proof {
  const origin = current(key, policy)
  required(hex(tokenHash) && mail && valid(mail.html))
  const token = mail.html.match(/<a href="https:\/\/[a-z0-9.:-]+\/sign\/contract\/([0-9a-f]{64})">/)?.[1]
  required(token && hash(token) === tokenHash)
  checkBodies(mail, origin + '/sign/contract/' + token, token, policy.derived === true)
  // No token, address or message text in the stored proof.
  const digest = hash(JSON.stringify(['signature-origin/1', key.companyId, key.customerId,
    key.contractId, origin, policy.revision, tokenHash, mail.subject, mail.html, mail.text]))
  return { origin, revision: policy.revision, digest }
}

// Save next to the exact request and its log/outbox ids in the queue transaction.
// Use the final persisted bytes. If the transaction changes them, fail the insert.
export function queueProof(key: Subject, policy: ApprovedOrigin, mail: Message, signingUrl: string): Proof {
  const token = typeof signingUrl === 'string' && signingUrl.slice(-64)
  required(token && signingUrl === makeSigningUrl(key, policy, token))
  return inspect(key, policy, mail, hash(token))
}

// Only an additional hold. A match cannot approve a message. The caller must
// already have re-bound request, outbox, actor, purpose, recipient and expiry.
export function originMatches(key: Subject, policy: ApprovedOrigin, stored: Proof | null,
  mail: Message, requestTokenHash: string): boolean {
  try {
    if (!stored || !hex(stored.digest)) return false
    const checked = inspect(key, policy, mail, requestTokenHash)
    return checked.origin === stored.origin && checked.revision === stored.revision &&
      checked.digest === stored.digest
  } catch { return false }
}
