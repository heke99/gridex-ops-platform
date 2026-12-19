import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { addCalendarDays } from '@/lib/time/stockholm'
import { stockholmToday } from './poaReadiness'
import {
  POA_SIGNING_LINK_CONFIRMATION_DELIVERED_STATUSES,
  POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY,
  completePoaSigningLinkFollowUp,
  poaSigningLinkArchivePending,
  unblockAfterArchive,
  type PoaSigningLinkFollowUp,
  type PoaSigningLinkTerms,
  type PoaSigningLinkView,
} from './poaSigningLink'

// Samlad åtgärdsplan 2026-12-19 (2v): scheduled retry of the follow-up of an
// accepted fullmakt signing link (private PDF archive, confirmation e-mail) and
// of the unblocking of work that waited only for that fullmakt (gap L4).
//
// One company per run of runPoaSigningLinkFollowUpForCompany: every read is
// filtered on that company, and each link is handled with its own company,
// customer and contract. Bounded: only links accepted within the retry window,
// at most `limit` links per company per run. Every step is idempotent (archive
// replay, stable e-mail key, compare-and-set requeue), so overlapping or
// repeated runs do not duplicate work.

type Row = Record<string, unknown>

export const POA_SIGNING_LINK_FOLLOW_UP_WINDOW_DAYS = 14
export const POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT = 25
const MAX_LIMIT = 100
const DELIVERED_CONFIRMATION_STATUSES = [...POA_SIGNING_LINK_CONFIRMATION_DELIVERED_STATUSES]

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

export type PoaSigningLinkFollowUpLinkOutcome = {
  linkId: string
  followUp: PoaSigningLinkFollowUp | 'not_needed' | 'failed' | 'skipped'
  unblock: 'done' | 'pending' | 'not_run'
}

export type PoaSigningLinkFollowUpCompanyResult = {
  companyId: string
  ok: boolean
  checked: number
  links: PoaSigningLinkFollowUpLinkOutcome[]
  errorCode?: string
}

export type PoaSigningLinkFollowUpDeps = {
  completeFollowUp: (view: PoaSigningLinkView) => Promise<PoaSigningLinkFollowUp>
  unblock: (view: PoaSigningLinkView, poa: Row | null) => Promise<boolean>
}

const defaultDeps: PoaSigningLinkFollowUpDeps = {
  completeFollowUp: completePoaSigningLinkFollowUp,
  unblock: unblockAfterArchive,
}

function linkView(link: Row): PoaSigningLinkView {
  return {
    linkId: String(link.id), companyId: String(link.company_id), customerId: String(link.customer_id),
    contractId: String(link.customer_contract_id), status: 'accepted',
    signerKind: link.signer_kind === 'authorized_representative' ? 'authorized_representative' : 'customer',
    expiresAt: String(link.expires_at), acceptedAt: clean(link.accepted_at), powerOfAttorneyId: clean(link.power_of_attorney_id),
    terms: record(link.terms_snapshot) as unknown as PoaSigningLinkTerms, termsSha256: String(link.terms_sha256 ?? ''),
  }
}

const archivePending = poaSigningLinkArchivePending

/** Retries the follow-up of recently accepted links of ONE company. */
export async function runPoaSigningLinkFollowUpForCompany(input: {
  companyId: string
  now?: Date
  limit?: number
}, deps: PoaSigningLinkFollowUpDeps = defaultDeps): Promise<PoaSigningLinkFollowUpCompanyResult> {
  const companyId = input.companyId
  const now = input.now ?? new Date()
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.trunc(input.limit ?? POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT)))
  const since = new Date(now.getTime() - POA_SIGNING_LINK_FOLLOW_UP_WINDOW_DAYS * 86_400_000).toISOString()

  const linkColumns = 'id,company_id,customer_id,customer_contract_id,customer_site_id,status,signer_kind,expires_at,accepted_at,power_of_attorney_id,terms_snapshot,terms_sha256'
  // Also links whose fullmakt was chosen to start today or yesterday, however
  // long ago it was accepted: its waiting work is unblocked on the first valid day.
  const today = stockholmToday(now)
  const [links, startingNow] = await Promise.all([
    tenantSelect(companyId, 'power_of_attorney_signing_links', linkColumns)
      .eq('status', 'accepted').gte('accepted_at', since).order('accepted_at', { ascending: true }).limit(limit),
    tenantSelect(companyId, 'powers_of_attorney', 'id')
      .eq('source', 'ops_poa_signing_link').eq('status', 'signed').is('revoked_at', null)
      .in('valid_from', [addCalendarDays(today, -1), today]).limit(limit),
  ])
  if (links.error) throw links.error
  if (startingNow.error) throw startingNow.error
  const seen = new Set(((links.data ?? []) as Row[]).map((link) => String(link.id)))
  const startingIds = ((startingNow.data ?? []) as Row[]).map((poa) => String(poa.id))
  let starting: Row[] = []
  if (startingIds.length) {
    const read = await tenantSelect(companyId, 'power_of_attorney_signing_links', linkColumns)
      .eq('status', 'accepted').in('power_of_attorney_id', startingIds).limit(limit)
    if (read.error) throw read.error
    starting = ((read.data ?? []) as Row[]).filter((link) => !seen.has(String(link.id)))
  }
  const rows = [...((links.data ?? []) as Row[]), ...starting]
    .filter((link) => link.company_id === companyId && clean(link.power_of_attorney_id))
  if (rows.length === 0) return { companyId, ok: true, checked: 0, links: [] }

  const poaIds = rows.map((link) => String(link.power_of_attorney_id))
  const [poas, confirmations] = await Promise.all([
    tenantSelect(companyId, 'powers_of_attorney', 'id,customer_id,customer_site_id,site_id,status,revoked_at,document_id,metadata,source')
      .in('id', poaIds).eq('source', 'ops_poa_signing_link'),
    tenantSelect(companyId, 'communication_logs', 'id,status,metadata')
      .eq('template_key', POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY)
      .in('metadata->>poa_signing_link_id', rows.map((link) => String(link.id)))
      .in('status', DELIVERED_CONFIRMATION_STATUSES),
  ])
  if (poas.error) throw poas.error
  if (confirmations.error) throw confirmations.error
  const poaById = new Map(((poas.data ?? []) as Row[]).map((poa) => [String(poa.id), poa]))
  const confirmed = new Set(((confirmations.data ?? []) as Row[]).map((log) => clean(record(log.metadata).poa_signing_link_id)).filter(Boolean))

  const outcomes: PoaSigningLinkFollowUpLinkOutcome[] = []
  let ok = true
  for (const link of rows) {
    const linkId = String(link.id)
    const poa = poaById.get(String(link.power_of_attorney_id))
    // A fullmakt that is gone, revoked or no longer signed is not archived or
    // confirmed by the schedule and unblocks nothing.
    if (!poa || poa.customer_id !== link.customer_id || poa.status !== 'signed' || clean(poa.revoked_at)) {
      outcomes.push({ linkId, followUp: 'skipped', unblock: 'not_run' })
      continue
    }
    const view = linkView(link)
    let followUp: PoaSigningLinkFollowUpLinkOutcome['followUp'] = 'not_needed'
    let archived = !archivePending(poa)
    if (archivePending(poa) || !confirmed.has(linkId)) {
      try {
        const result = await deps.completeFollowUp(view)
        followUp = result
        archived = result.archive === 'archived'
        if (result.archive !== 'archived' || result.confirmation !== 'queued') ok = false
      } catch {
        followUp = 'failed'
        ok = false
      }
    }
    let unblock: PoaSigningLinkFollowUpLinkOutcome['unblock'] = 'not_run'
    if (archived) {
      unblock = await deps.unblock(view, poa) ? 'done' : 'pending'
      if (unblock === 'pending') ok = false
    }
    outcomes.push({ linkId, followUp, unblock })
  }
  return { companyId, ok, checked: rows.length, links: outcomes }
}

/** Runs the follow-up company by company; one company's failure never stops another. */
export async function runPoaSigningLinkFollowUpForCompanies(input: {
  companyIds: string[]
  now?: Date
  limit?: number
}, deps: PoaSigningLinkFollowUpDeps = defaultDeps): Promise<PoaSigningLinkFollowUpCompanyResult[]> {
  const results: PoaSigningLinkFollowUpCompanyResult[] = []
  for (const companyId of input.companyIds) {
    try {
      results.push(await runPoaSigningLinkFollowUpForCompany({ companyId, now: input.now, limit: input.limit }, deps))
    } catch {
      results.push({ companyId, ok: false, checked: 0, links: [], errorCode: 'poa_signing_link_follow_up_company_failed' })
    }
  }
  return results
}
