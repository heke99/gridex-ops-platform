// masterplan: none (finding proof)
// Finding proved here: OPS-1711-73 — a replacement signing link must not revoke the customer's current link
// before the new e-mail is durably queued. Owned offline native stack: a disposable tenant, a contract in
// pending_signature with an open request from the real prepare RPC, and the product command
// sendOnlineContractSignatureRequest -> gridex_queue_customer_contract_signature_command_v1.
// The e-mail queue failure is a scoped BEFORE INSERT fault on tenant_email_outbox (this tenant only), removed in finally.
import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { supabaseService } from '@/lib/supabase/service'
import { sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'
import { futureNativeSupplyDate, literal, nativeSql as sql, seedNormalSwitchNativeFixture, type NormalSwitchStageNativeFixture } from './helpers/billing-normal-switch-native-fixture'
import { restoreInvoiceFeeRule, suspendInvoiceFeeRule } from './helpers/native-fixture-company-identity'

let f: NormalSwitchStageNativeFixture
const recipient = () => `synthetic-${f.customerId}@example.invalid`

// The cases below sign earlier agreements with an invoice fee in several steps. The rule is back when the file is done.
// Signing links need an explicit https origin; the native stack has none.
beforeAll(() => { vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://sign.example.invalid') })
afterAll(() => { vi.unstubAllEnvs() })
beforeAll(() => suspendInvoiceFeeRule(sql), 180_000)
afterAll(() => restoreInvoiceFeeRule(sql), 60_000)
beforeAll(async () => {
  f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate() })
  sql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key)
    SELECT ${literal(f.actorUserId)},${literal(f.companyId)},p.id,p.key FROM public.permissions p WHERE p.key='contracts.create'
    AND NOT EXISTS(SELECT FROM public.user_permissions u WHERE u.user_id=${literal(f.actorUserId)} AND u.company_id=${literal(f.companyId)}
      AND (u.permission_id=p.id OR u.permission_key=p.key));`)
  // The tenant's verified sender identity (legal/critical mail requires a verified domain).
  sql(`INSERT INTO public.company_email_settings(company_id,sender_name,sender_email,domain,verification_status,verified_at,is_active,sender_mode)
    VALUES(${literal(f.companyId)},'Synthetic Archive AB','avtal@synthetic.example.invalid','synthetic.example.invalid','verified',now(),true,'verified_domain')
    ON CONFLICT (company_id) DO UPDATE SET sender_name=EXCLUDED.sender_name,sender_email=EXCLUDED.sender_email,domain=EXCLUDED.domain,
      verification_status='verified',verified_at=EXCLUDED.verified_at,is_active=true,sender_mode=EXCLUDED.sender_mode;`)
}, 300_000)

/** A new draft on the fixture's locked publication, moved to pending_signature with one open request by the real prepare RPC. */
async function pendingContract(): Promise<{ contractId: string; requestId: string }> {
  const contractId = randomUUID()
  sql(`INSERT INTO public.customer_contracts(id,company_id,customer_id,site_id,metering_point_id,contract_offer_id,status,contract_version,
      requested_start_date,starts_at,metadata,created_by,contract_publication_version_id,contract_product_id,contract_product_version_id,
      price_plan_id,price_plan_version_id,price_book_id,legal_bundle_version_id,offer_reference,commercial_snapshot,legal_snapshot)
    SELECT ${literal(contractId)},o.company_id,o.customer_id,o.site_id,o.metering_point_id,o.contract_offer_id,'draft','v1',o.requested_start_date,o.starts_at,
      '{}'::jsonb,${literal(f.actorUserId)},v.id,p.contract_product_id,v.contract_product_version_id,v.price_plan_id,v.price_plan_version_id,v.price_book_id,
      v.legal_bundle_version_id,v.offer_reference,p.commercial_snapshot,l.rendered_snapshot
    FROM public.customer_contracts o JOIN public.contract_publication_versions v ON v.id=o.contract_publication_version_id
    JOIN public.contract_product_versions p ON p.id=v.contract_product_version_id JOIN public.legal_bundle_versions l ON l.id=v.legal_bundle_version_id
    WHERE o.id=${literal(f.contractId)} AND o.company_id=${literal(f.companyId)} AND v.status='published';`)
  const prepared = await supabaseService.rpc('gridex_prepare_customer_contract_signature_request_v1', {
    p_company_id: f.companyId, p_customer_id: f.customerId, p_contract_id: contractId, p_token_hash: randomBytes(32).toString('hex'),
    p_recipient_email: recipient(), p_expires_at: new Date(Date.now() + 3600_000).toISOString(), p_actor_user_id: f.actorUserId, p_channel: 'internal',
  })
  expect(prepared.error).toBeNull()
  const receipt = prepared.data as { ok: boolean; status: string; request_id: string }
  expect({ ok: receipt.ok, status: receipt.status }).toEqual({ ok: true, status: 'pending_signature' })
  return { contractId, requestId: receipt.request_id }
}

type State = { status: string; open: string[]; revoked: string[]; logs: number; outbox: Array<{ status: string; log: string | null; html: string }> }
const state = (contractId: string): State => sql(`SELECT jsonb_build_object(
  'status',(SELECT status FROM public.customer_contracts WHERE id=${literal(contractId)}),
  'open',(SELECT coalesce(jsonb_agg(id ORDER BY created_at),'[]') FROM public.customer_contract_signature_requests WHERE customer_contract_id=${literal(contractId)} AND revoked_at IS NULL AND used_at IS NULL),
  'revoked',(SELECT coalesce(jsonb_agg(id ORDER BY created_at),'[]') FROM public.customer_contract_signature_requests WHERE customer_contract_id=${literal(contractId)} AND revoked_at IS NOT NULL),
  'logs',(SELECT count(*) FROM public.communication_logs WHERE company_id=${literal(f.companyId)} AND contract_id=${literal(contractId)} AND event_key='contract.signature_requested'),
  'outbox',(SELECT coalesce(jsonb_agg(jsonb_build_object('status',o.status,'log',o.communication_log_id,'html',o.html_body) ORDER BY o.created_at),'[]')
     FROM public.tenant_email_outbox o JOIN public.communication_logs l ON l.id=o.communication_log_id
     WHERE o.company_id=${literal(f.companyId)} AND o.email_type='contract.signature_requested' AND l.contract_id=${literal(contractId)}))`)

async function withQueueFault<T>(run: () => Promise<T>): Promise<T> {
  const name = `native_signature_queue_fault_${randomUUID().replaceAll('-', '')}`
  sql(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    IF NEW.company_id=${literal(f.companyId)}::uuid AND NEW.email_type='contract.signature_requested' THEN
      RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='native_signature_email_queue_unavailable';
    END IF;RETURN NEW;END$$;
    REVOKE ALL ON FUNCTION public.${name}() FROM PUBLIC,anon,authenticated,service_role;
    CREATE TRIGGER ${name} BEFORE INSERT ON public.tenant_email_outbox FOR EACH ROW EXECUTE FUNCTION public.${name}();`)
  try { return await run() } finally {
    sql(`DROP TRIGGER IF EXISTS ${name} ON public.tenant_email_outbox;DROP FUNCTION IF EXISTS public.${name}();`)
    expect(sql(`SELECT to_jsonb(NOT EXISTS(SELECT FROM pg_trigger WHERE tgname=${literal(name)}))`)).toBe(true)
  }
}

describe.sequential('OPS-1711-73 signature replacement on the owned native stack', () => {
  it('OPS-1711-73: when the e-mail queue fails, the replacement rolls back and the customer\'s current link stays valid', async () => {
    const { contractId, requestId } = await pendingContract()
    const before = state(contractId)
    expect(before).toEqual({ status: 'pending_signature', open: [requestId], revoked: [], logs: 0, outbox: [] })
    const command = { id: randomUUID(), expectedRequestId: requestId }
    await expect(withQueueFault(() => sendOnlineContractSignatureRequest({
      companyId: f.companyId, customerId: f.customerId, contractId, recipientEmail: recipient(), actorUserId: f.actorUserId, command,
    }))).rejects.toThrow('Signeringslänkens läge kunde inte bekräftas')
    // Nothing of the replacement survives: the old link is not revoked, no new request, log or queued mail.
    expect(state(contractId)).toEqual(before)

    // The same command, retried once the queue works, replaces atomically: one new open link, the old one revoked,
    // and exactly one durable queued mail that carries the new link.
    const replaced = await sendOnlineContractSignatureRequest({
      companyId: f.companyId, customerId: f.customerId, contractId, recipientEmail: recipient(), actorUserId: f.actorUserId, command,
    })
    expect(replaced.request.request_id).not.toBe(requestId)
    expect(replaced.request.status).toBe('pending_signature')
    const after = state(contractId)
    expect(after).toMatchObject({ status: 'pending_signature', open: [replaced.request.request_id], revoked: [requestId], logs: 1 })
    expect(after.outbox).toHaveLength(1)
    expect(after.outbox[0].log).toBe(replaced.emailResult.log.id)
    expect(after.outbox[0].html).toMatch(/https:\/\/sign\.example\.invalid\/sign\/contract\/[a-f0-9]{64}/)
    // The durable row is never cancelled: it is sent, retriable or held for the tenant's state (the disposable
    // tenant is not commercially active and the offline provider is unreachable), so the new link is not lost.
    expect(['queued', 'processing', 'sent', 'failed', 'delivery_uncertain', 'blocked_tenant_state']).toContain(after.outbox[0].status)

    // Replaying the same command returns the same receipt and creates nothing new.
    const replay = await sendOnlineContractSignatureRequest({
      companyId: f.companyId, customerId: f.customerId, contractId, recipientEmail: recipient(), actorUserId: f.actorUserId, command,
    })
    expect(replay.request.request_id).toBe(replaced.request.request_id)
    expect(state(contractId)).toMatchObject({ open: [replaced.request.request_id], revoked: [requestId], logs: 1 })
    expect(state(contractId).outbox).toHaveLength(1)
  })

  it('OPS-1711-73: a replacement based on an already replaced link is refused as stale and changes nothing', async () => {
    const { contractId, requestId } = await pendingContract()
    const first = await sendOnlineContractSignatureRequest({
      companyId: f.companyId, customerId: f.customerId, contractId, recipientEmail: recipient(), actorUserId: f.actorUserId,
      command: { id: randomUUID(), expectedRequestId: requestId },
    })
    const before = state(contractId)
    expect(before).toMatchObject({ open: [first.request.request_id], revoked: [requestId], logs: 1 })
    await expect(sendOnlineContractSignatureRequest({
      companyId: f.companyId, customerId: f.customerId, contractId, recipientEmail: recipient(), actorUserId: f.actorUserId,
      command: { id: randomUUID(), expectedRequestId: requestId },
    })).rejects.toThrow('Signeringsläget har ändrats')
    expect(state(contractId)).toEqual(before)
  })
})
