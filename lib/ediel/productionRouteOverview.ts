import { UTILTS_ROUTE_QUARANTINE, utiltsRouteBlockerText } from '@/lib/ediel/utiltsRouteQuarantine'
import { RECIPIENT_CERTIFICATE_PROBLEMS } from '@/lib/ediel/recipientCertificateProblems'
import { countTestSystemReplyRoutes, loadReplyRouteOverview, type ReplyRouteOverview } from '@/lib/ediel/replyRoutes'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type CompanyProductionRoutes = {
  companyId: string; name: string | null
  /** UTILTS routes that are switched off until everything on them is right, and closed routes in use. */
  quarantined: number; closed: number
  /** Why quarantined routes stayed closed at their last check, without the certificate, which is listed per receiver. */
  reasons: { text: string; routes: number }[]
  /** Receivers that messages cannot be encrypted for. */
  withoutCertificate: { receiverEdielId: string; receiverName: string | null; families: string[]; reason: string }[]
  /** Routes for CONTRL, APERAK and UTILTS-ERR to the counterparties the company has business routes to. */
  replies: ReplyRouteOverview
  /** How many of the two routes for answers to the test system that are missing. They are needed during an actor test. */
  testSystemMissing: number
}

type Row = {
  id: string; message_family: string | null; receiver_ediel_id: string | null; receiver_name: string | null; is_enabled: boolean | null
  is_production_ready: boolean | null; production_mode: string | null; quarantine: string | null; blockers: unknown; certificate: string | null; problem: string | null
}
const PAGE = 1000
const COLUMNS = 'id,message_family,receiver_ediel_id,receiver_name,is_enabled,is_production_ready,production_mode,quarantine:metadata->>quarantineReason,blockers:metadata->utiltsRouteBlockers,certificate:metadata->>receiver_certificate_status,problem:metadata->>receiver_certificate_problem'

async function companyRows(companyId: string): Promise<Row[]> {
  const rows: Row[] = []
  for (let after: string | null = null; ;) {
    let query = tenantDb(companyId).unscoped().from('ediel_route_profiles').select(COLUMNS).eq('company_id', companyId).eq('environment', 'production').in('message_family', ['PRODAT', 'UTILTS'])
      .or('is_active.is.null,is_active.eq.true').order('id').limit(PAGE)
    if (after) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw error
    const page = (data ?? []) as unknown as Row[]
    rows.push(...page)
    if (page.length < PAGE) return rows
    after = page[page.length - 1].id
  }
}

/** The production routes of the given companies that need something, one company at a time. The caller checks that the
 * reader is a platform administrator. A company with nothing to do is left out. */
export async function loadProductionRouteOverview(companies: readonly { id: string; name: string | null }[], actorUserId: string): Promise<CompanyProductionRoutes[]> {
  const result: CompanyProductionRoutes[] = []
  for (const { id, name } of companies) {
    const company: CompanyProductionRoutes = { companyId: id, name, quarantined: 0, closed: 0, reasons: [], withoutCertificate: [], replies: await loadReplyRouteOverview(id, actorUserId),
      testSystemMissing: 2 - await countTestSystemReplyRoutes(id, actorUserId) }
    for (const row of await companyRows(id)) {
      const quarantined = row.is_enabled === false && row.quarantine === UTILTS_ROUTE_QUARANTINE
      // Somebody else's switched-off route is not waiting for anything.
      if (row.is_enabled === false && !quarantined) continue
      if (quarantined) company.quarantined += 1
      else if (row.is_production_ready === false || row.production_mode === 'disabled') company.closed += 1
      for (const code of quarantined && Array.isArray(row.blockers) ? row.blockers : []) {
        if (typeof code !== 'string' || code === 'receiver_certificate_missing') continue
        const text = utiltsRouteBlockerText(code), known = company.reasons.find(reason => reason.text === text)
        if (known) known.routes += 1
        else company.reasons.push({ text, routes: 1 })
      }
      if (row.certificate !== 'blocked' || !row.receiver_ediel_id) continue
      const reason = RECIPIENT_CERTIFICATE_PROBLEMS[row.problem as keyof typeof RECIPIENT_CERTIFICATE_PROBLEMS] ?? 'Mottagaren saknar ett certifikat som får användas.'
      const known = company.withoutCertificate.find(entry => entry.receiverEdielId === row.receiver_ediel_id && entry.reason === reason)
      const family = row.message_family ?? 'PRODAT'
      if (!known) company.withoutCertificate.push({ receiverEdielId: row.receiver_ediel_id, receiverName: row.receiver_name, families: [family], reason })
      else if (!known.families.includes(family)) known.families.push(family)
    }
    if (company.quarantined + company.closed + company.withoutCertificate.length + company.replies.missing + company.replies.closed + company.replies.unclear.length + company.testSystemMissing > 0) result.push(company)
  }
  return result.sort((a, b) => (a.name ?? a.companyId).localeCompare(b.name ?? b.companyId, 'sv'))
}
