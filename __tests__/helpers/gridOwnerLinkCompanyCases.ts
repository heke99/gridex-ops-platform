// Varje bolag har en egen länk till en nätägare. Hela vägen prövas i grid-owner-secure-link-sql.
import type { Case } from './companyIsolationProbe'

const LINKS = 'gridex_grid_owner_links.links'
const waiting: Case['prepare'] = graph => (['A', 'B'] as const).map(side => `update gridex_grid_owner_links.links
  set revoked_at=null,revoked_reason=null,used_at=null,session_hash=null,session_expires_at=null,expires_at=now()+interval '1 day' where id='${graph.value(LINKS, side)}'`).join(';')

export const gridOwnerLinkCompanyCases: Record<string, Case> = {
  gridex_issue_grid_owner_link_v1: { args: pick => ({ p_outbox_id: pick('manual_email_outbox'), p_token_hash: 'a'.repeat(64) }) },
  gridex_grid_owner_link_code_v1: { args: pick => ({ p_link_id: pick(LINKS), p_code_hash: 'a'.repeat(64), p_ip_hash: 'b'.repeat(64) }), prepare: waiting },
  gridex_open_grid_owner_link_v1: { args: pick => ({ p_link_id: pick(LINKS), p_code_hash: 'a'.repeat(64), p_session_hash: 'c'.repeat(64), p_ip_hash: 'b'.repeat(64) }), prepare: waiting },
  gridex_grid_owner_link_status_v1: { args: pick => ({ p_request_id: pick(LINKS, 'request_id') }), prepare: waiting },
  gridex_revoke_grid_owner_link_v1: { args: pick => ({ p_request_id: pick(LINKS, 'request_id') }), prepare: waiting },
}
