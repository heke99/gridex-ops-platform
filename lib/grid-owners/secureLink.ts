import { createHash, createHmac } from 'node:crypto'
import { getSupabaseServiceEnv } from '@/lib/env/supabaseServer'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { supabaseService } from '@/lib/supabase/service'

/** Formen på mejl till nätägare och nuvarande elhandlare: inga personuppgifter och ingen bilaga. Databasen vägrar allt annat. */
export const GRID_OWNER_MAIL_VERSION = 'secure-link/1'
export const ACCESS_CODE_KIND = 'access_code'
export const NEW_LINK_KIND = 'new_link'
export const SECURE_CASE_PATH = '/sakert-arende'
// Det hemliga läggs in först när mejlet lämnas till e-posttjänsten. I databasen och i förhandsvisningen står bara märket.
const LINK_MARK = '[[personlig-lank]]'
export const CODE_MARK = '[[engangskod]]'

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const keyed = (value: string) => createHmac('sha256',
  process.env.SIGNATURE_EVIDENCE_SECRET?.trim() || getSupabaseServiceEnv().serviceRoleKey).update(value, 'utf8')

// Samma mejl ger samma länk vid ett nytt försök, så e-posttjänsten känner igen det och skickar det inte två gånger.
// Id:t står efter # i adressen. Den delen skickas aldrig till någon server och hamnar inte i loggar.
export const secureLinkMark = () => `${getBaseAppUrl()}${SECURE_CASE_PATH}#${LINK_MARK}`
export const linkToken = (outboxId: string) => keyed(`grid-owner-link/1:${outboxId}`).digest('base64url')
export const tokenHash = (token: string) => sha256(token)
export const accessCode = (outboxId: string) => String(keyed(`grid-owner-code/1:${outboxId}`).digest().readUInt32BE(0) % 1_000_000).padStart(6, '0')
/** Sex siffror går att räkna upp, så hashen har en nyckel som inte finns i databasen. */
export const accessCodeHash = (linkId: string, code: string) => keyed(`grid-owner-code-hash/1:${linkId}:${code}`).digest('hex')

export function gridOwnerMailIssue(row: Row, requestType: unknown): { code: string; message: string } | null {
  const resolution = record(row.recipient_resolution)
  if (requestType === 'supplier_switch_manual' && resolution.follow_up_kind !== 'reply') {
    return { code: 'grid_owner_switch_mail_forbidden', message: 'En anmälan om byte eller inflyttning får inte skickas som mejl till nätägaren.' }
  }
  const attached = Array.isArray(row.attachments) && row.attachments.length > 0
  const current = requestType === 'metering_values_request' || resolution.follow_up_kind === 'reply' ||
    resolution.content_version === GRID_OWNER_MAIL_VERSION
  return attached || !current ? { code: 'grid_owner_mail_old_content',
    message: 'Mejlet är skrivet i den äldre formen och skickas inte. Skapa om utskicket.' } : null
}

/** Lägger in länken eller koden i det som lämnas till e-posttjänsten. Länken börjar gälla här och den förra slutar gälla. */
export async function withMailSecret(input: { companyId: string; outboxId: string; worker: string; html: string; text?: string }) {
  const fill = (mark: string, value: string) => ({ html: input.html.replaceAll(mark, value), text: input.text?.replaceAll(mark, value) })
  if (input.html.includes(CODE_MARK)) return fill(CODE_MARK, accessCode(input.outboxId))
  if (!input.html.includes(LINK_MARK)) return { html: input.html, text: input.text }
  const token = linkToken(input.outboxId)
  const { error } = await supabaseService.rpc('gridex_issue_grid_owner_link_v1', {
    p_company_id: input.companyId, p_outbox_id: input.outboxId, p_worker: input.worker, p_token_hash: tokenHash(token),
  })
  if (error) throw error
  return fill(LINK_MARK, token)
}
