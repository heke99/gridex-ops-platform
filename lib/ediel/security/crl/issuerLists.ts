import 'server-only'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { fetchVerifiedCrl, ldaptsCrlPort, type CrlLdapPort } from './crlFetch'
import { configuredCrlAllowedHosts, supabaseCrlSnapshotStore } from './crlRefresh'

const time = z.string().refine(value => Number.isFinite(Date.parse(value))).nullable()
const status = z.strictObject({
  ready: z.boolean(),
  lists: z.array(z.strictObject({
    version: z.enum(['v2', 'v3']), sourceId: z.uuid().nullable(), approved: z.boolean(), current: z.boolean(),
    fetchedAt: time, checkedAt: time, nextUpdate: time, failureCode: z.string().nullable(), failedAt: time,
  })).length(2),
})
type Status = z.infer<typeof status>
export type IssuerListView = { ready: boolean; lists: { version: 'v2' | 'v3'; issuer: string; current: boolean; fetchedAt: string | null; checkedAt: string | null; nextUpdate: string | null; problem: string | null; operations: string | null; failedAt: string | null }[] }
export type IssuerListFetch = { version: 'v2' | 'v3'; ok: boolean; message: string; operations?: string }

const issuer = { v2: 'EDIEL CA v2 (Steria)', v3: 'EDIEL CA v3 (Expisoft)' } as const
/** A plain sentence for the superadmin. operations: what whoever runs the system needs to know. */
type Reason = { text: string; operations?: string }
const reasons: Record<string, Reason> = {
  crl_host_not_allowed: { text: 'Systemet får inte hämta från utfärdarens katalog ännu. Be driftansvarig att ge systemet åtkomst.',
    operations: 'Lägg till sodir01.expisoft.se i inställningen EDIEL_CRL_ALLOWED_HOSTS.' },
  crl_fetch_failed: { text: 'Utfärdarens katalog svarade inte, eller lämnade ingen spärrlista. Prova igen. Kontakta driften om felet är kvar.',
    operations: 'Kontrollera anslutningen till sodir01.expisoft.se port 389 (LDAP).' },
  crl_ca_not_bound: { text: 'Den godkända utfärdaren stämmer inte med adressen till spärrlistan. Kontrollera vilken utfärdare som är godkänd.' },
  crl_too_large: { text: 'Spärrlistan är större än vad systemet tar emot. Kontakta driften.', operations: 'Gränsen är 4 miljoner byte.' },
  crl_parse_failed: { text: 'Spärrlistan gick inte att läsa. Prova igen senare.' },
  crl_signature_invalid: { text: 'Spärrlistans underskrift kommer inte från den godkända utfärdaren. Listan används inte. Kontakta driften.' },
  crl_not_current: { text: 'Katalogen lämnade en spärrlista som har gått ut eller inte har börjat gälla. Prova igen senare.' },
  crl_store_failed: { text: 'Spärrlistan hämtades men kunde inte sparas. Prova igen. Kontakta driften om felet är kvar.' },
}
export const issuerListReason = (code: string): Reason => reasons[code] ?? { text: 'Spärrlistan kunde inte hämtas. Kontakta driften.' }

async function administrator(): Promise<string> {
  const who = await requirePlatformAdminActionAccess()
  if (who.isAdmin !== true || who.isPlatformAdmin !== true) throw Error('issuer_list_reviewer_required')
  return z.uuid().parse(who.userId)
}
async function read(actor: string): Promise<Status> {
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc('ediel_issuer_crl_status_v1' as never, { p_actor_user_id: actor } as never)
  if (error) throw Error('issuer_list_status_unavailable')
  return status.parse(data)
}

/** What a superadmin sees. The page passes the person its own guard has confirmed, and the
 * database checks the role again. No list, certificate or internal id leaves the server. */
export async function readIssuerLists(actorUserId: string): Promise<IssuerListView> {
  const { ready, lists } = await read(z.uuid().parse(actorUserId))
  return { ready, lists: lists.map(list => ({
    version: list.version, issuer: issuer[list.version], current: list.current, fetchedAt: list.fetchedAt, checkedAt: list.checkedAt, nextUpdate: list.nextUpdate,
    failedAt: list.failedAt, operations: list.approved && list.failureCode ? issuerListReason(list.failureCode).operations ?? null : null,
    problem: !list.approved ? 'Utfärdaren saknar ett giltigt godkännande.'
      : [list.failureCode && issuerListReason(list.failureCode).text,
        list.nextUpdate && !list.current ? 'Listan har gått ut. Systemet använder den fortfarande när det skickar krypterade meddelanden. Hämta en ny lista.'
          : list.failureCode && list.current ? 'Den sparade listan gäller fortfarande och används.' : null].filter(Boolean).join(' ')
      || (list.current ? null
      : 'Listan har inte hämtats ännu.'),
  })) }
}

/** Fetches both lists now, also when the saved list is still current. Same fetcher, host
 * list and signature check as the scheduled job. Nothing is sent to any counterparty. */
export async function fetchIssuerLists(port: CrlLdapPort = ldaptsCrlPort): Promise<IssuerListFetch[]> {
  const actor = await administrator()
  const { lists } = await read(actor)
  const store = supabaseCrlSnapshotStore()
  const wanted = new Map((await store.listSources()).map(source => [source.sourceId, source]))
  return Promise.all(lists.map(async ({ version, sourceId }): Promise<IssuerListFetch> => {
    const source = sourceId ? wanted.get(sourceId) : undefined
    if (!source) return { version, ok: false, message: 'Utfärdaren saknar ett giltigt godkännande.' }
    const failed = async (code: Parameters<typeof store.recordFailure>[1]) => {
      await store.recordFailure(source.sourceId, code, new Date().toISOString()).catch(() => undefined)
      const { text, operations } = issuerListReason(code)
      return { version, ok: false, message: text, ...(operations ? { operations } : {}) }
    }
    // Issuer addresses are always LDAP. The https port is never used here.
    const result = await fetchVerifiedCrl({ url: source.url, allowedHosts: configuredCrlAllowedHosts(), caPems: source.caPems,
      fetch: async () => { throw Error('issuer_list_ldap_only') }, ldap: port })
    if (!result.ok) return failed(result.code)
    try { await store.saveSnapshot(source.sourceId, result.snapshot) } catch { return failed('crl_store_failed') }
    return { version, ok: true, message: 'Listan hämtades och är verifierad.' }
  }))
}
