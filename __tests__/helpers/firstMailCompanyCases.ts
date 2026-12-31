// Varje bolag har en behörig ägare och ett eget mejl till sin egen kund. Bara mejlets och bindningens id byts.
import { createHash } from 'node:crypto'
import type { Case } from './companyIsolationProbe'
import { ownerDraft } from './firstZ03CompanyCases'
import { COMPANY, type SeedGraph } from './twoCompanySeedGraph'

const LOCK = '70000000-0000-4000-8000-000000000001', TO = 'recipient@example.invalid', FROM = 'sender@example.invalid', TYPE = 'switch_confirmation'
const sha = (...parts: (string | Buffer)[]) => { const hash = createHash('sha256'); for (const part of parts) hash.update(part); return hash }
/** Samma innehållskod som databasen räknar för mejlet nedan. */
const CONTENT = sha(JSON.stringify([TO, FROM, null, 'PROV', 'PROV', null])).digest('hex')
const mail = (graph: SeedGraph) => `${ownerDraft}
  delete from gridex_first_mail.decisions;
  update public.customers set email='${TO}';
${(['A', 'B'] as const).map(side => `  update public.tenant_email_outbox set email_type='${TYPE}',status='queued',attempts=0,customer_id='${graph.value('customers', side)}',
    to_email='${TO}',from_email='${FROM}',reply_to_email=null,subject='PROV',html_body='PROV',text_body=null,attachments='[]',provider_idempotency_key=null,request_id=null,
    communication_log_id=null,provider_message_id=null,sent_at=null,delivery_uncertain_at=null,delivery_review_id=null,lock_token=null where id='${graph.value('tenant_email_outbox', side)}';`).join('\n')}
`
/** Granskningskoden för A:s eget mejl, som ägaren fick när mejlet visades. */
const reviewed = (graph: SeedGraph) => sha(sha('[' + [COMPANY.A, graph.value('tenant_email_outbox', 'A'), graph.value('customers', 'A'), null, null, TYPE, null, null, null, null, null, CONTENT]
  .map(value => JSON.stringify(value)).join(', ') + ']').digest(), 'initial').digest('hex')

export const firstMailCompanyCases: Record<string, Case> = {
  gridex_assign_first_send_owner_v1: { args: pick => ({ p_membership: pick('company_memberships'), p_confirm: true }) },
  gridex_cancel_mail_v1: { prepare: mail, args: pick => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox'), p_confirm: true }) },
  gridex_retry_stopped_mail_v1: { prepare: mail, args: pick => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox'), p_confirm: true }) },
  gridex_review_first_mail_v1: { prepare: mail, args: pick => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox') }) },
  gridex_confirm_first_mail_v1: { prepare: mail, args: (pick, graph) => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox'),
    p_binding: pick('gridex_first_z03.owner_bindings'), p_basis: reviewed(graph), p_confirm: true }) },
  // Samma prövning som i bekräftelsen. Skillnaden är att mejlet också läggs i kön.
  gridex_approve_first_mail_v1: { prepare: graph => `${mail(graph)}
    update public.tenant_email_outbox set status='blocked_tenant_state',blocked_reason='first_mail_owner_consent_required'`, args: (pick, graph) => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox'),
    p_binding: pick('gridex_first_z03.owner_bindings'), p_basis: reviewed(graph), p_confirm: true }) },
  gridex_first_mail_transport_v1: {
    prepare: graph => `${mail(graph)}
      update public.companies set status='active',is_active=true,is_paused=false,metadata='{}',outbound_frozen=false,outbound_frozen_channels='{}';
      update public.platform_outbound_state set globally_frozen=false,frozen_channels='{}';
      update public.tenant_email_outbox set status='processing',lock_token='${LOCK}'`,
    args: pick => ({ p_channel: 'customer_email', p_id: pick('tenant_email_outbox'), p_claim: LOCK, p_content: CONTENT }),
  },
}
