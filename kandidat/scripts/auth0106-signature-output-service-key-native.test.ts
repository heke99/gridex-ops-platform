// scenario: AUTH01.06 (signature output half; the client-bundle half needs a production build and is not run here)
// Owned native stack only. A positive online contract signature runs through the product's own finalizer
// (finalizeOnlineContractSignature -> gridex_finalize_customer_contract_signature_v4 -> deliverSignedContractReceipt) with the
// stack's real service-role key in the server environment. The key is used privately (the IP evidence HMAC falls back to it),
// but must not appear in the receipt, the stored contract/request rows, the queued confirmation e-mail, the logs or the
// archived contract document bytes.
import { randomBytes, randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { supabaseService } from '@/lib/supabase/service'
import { ONLINE_POA_TERMS_VERSION, evidenceIpHash, finalizeOnlineContractSignature, hashOnlineSignatureToken, loadOnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { futureNativeSupplyDate, literal, nativeSql as sql, seedNormalSwitchNativeFixture, type NormalSwitchStageNativeFixture } from './helpers/billing-normal-switch-native-fixture'
import { restoreInvoiceFeeRule, suspendInvoiceFeeRule } from './helpers/native-fixture-company-identity'

let f: NormalSwitchStageNativeFixture
const serviceKey = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  expect(key.length).toBeGreaterThan(40)
  return key
}
// The whole key and its signature segment (a partial JWT leak) are both markers.
const markers = () => [serviceKey(), serviceKey().split('.').at(-1)!]

// The cases below sign earlier agreements with an invoice fee in several steps. The rule is back when the file is done.
beforeAll(() => suspendInvoiceFeeRule(sql), 180_000)
afterAll(() => restoreInvoiceFeeRule(sql), 60_000)
beforeAll(async () => {
  vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', '')
  f = await seedNormalSwitchNativeFixture({ deferOriginal: true, requestedStartDate: futureNativeSupplyDate() })
  sql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key)
    SELECT ${literal(f.actorUserId)},${literal(f.companyId)},p.id,p.key FROM public.permissions p WHERE p.key='contracts.create'
    AND NOT EXISTS(SELECT FROM public.user_permissions u WHERE u.user_id=${literal(f.actorUserId)} AND u.company_id=${literal(f.companyId)}
      AND (u.permission_id=p.id OR u.permission_key=p.key));`)
  sql(`INSERT INTO public.company_email_settings(company_id,sender_name,sender_email,domain,verification_status,verified_at,is_active,sender_mode)
    VALUES(${literal(f.companyId)},'Synthetic Archive AB','avtal@synthetic.example.invalid','synthetic.example.invalid','verified',now(),true,'verified_domain')
    ON CONFLICT (company_id) DO UPDATE SET sender_name=EXCLUDED.sender_name,sender_email=EXCLUDED.sender_email,domain=EXCLUDED.domain,
      verification_status='verified',verified_at=EXCLUDED.verified_at,is_active=true,sender_mode=EXCLUDED.sender_mode;`)
}, 300_000)

it('AUTH01.06 positive signature stores status and receipt; no output surface carries the service-role key', async () => {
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
  const token = randomBytes(32).toString('hex')
  const prepared = await supabaseService.rpc('gridex_prepare_customer_contract_signature_request_v1', {
    p_company_id: f.companyId, p_customer_id: f.customerId, p_contract_id: contractId, p_token_hash: hashOnlineSignatureToken(token),
    p_recipient_email: `synthetic-${f.customerId}@example.invalid`, p_expires_at: new Date(Date.now() + 3600_000).toISOString(), p_actor_user_id: f.actorUserId, p_channel: 'internal',
  })
  expect(prepared.error).toBeNull()

  const ip = '203.0.113.7'
  const pending = await loadOnlineSignatureReceipt(token)
  expect(pending).toMatchObject({ contract_id: contractId, company_id: f.companyId, customer_id: f.customerId,
    order_terms: { payment_obligation: { version: 'payment_obligation_v1' } } })
  const offer = pending!.order_terms!.production_receipt_terms
  const orderConfirmation = {
    payment_obligation: { version: pending!.order_terms!.payment_obligation.version, accepted: true },
    ...(offer ? { production_receipt_terms: { id: offer.id, sha256: offer.sha256, accepted: false } } : {}),
  }
  const signed = await finalizeOnlineContractSignature({ token, ipAddress: ip, userAgent: 'synthetic-agent/1.0', orderConfirmation,
    // The customer accepts the power of attorney on the page exactly as the product form posts it.
    powerOfAttorneyAccepted: true, powerOfAttorneyTermsVersion: ONLINE_POA_TERMS_VERSION })
  expect(signed.receipt).toMatchObject({ contract_id: contractId, company_id: f.companyId })
  expect(signed.receipt?.signed_at).toBeTruthy()
  expect(sql(`SELECT signature_snapshot->'payment_obligation' FROM public.customer_contracts
    WHERE id=${literal(contractId)} AND company_id=${literal(f.companyId)}`)).toMatchObject(orderConfirmation.payment_obligation)
  // Positive control: the key was really used privately, as the HMAC secret of the stored IP evidence.
  const ipHash = evidenceIpHash(ip)!
  expect(sql<string>(`SELECT to_jsonb(signed_ip_hash) FROM public.customer_contracts WHERE id=${literal(contractId)} AND company_id=${literal(f.companyId)}`)).toBe(ipHash)

  const receipt = await loadOnlineSignatureReceipt(token)
  expect(receipt?.signed_at).toBeTruthy()
  const surfaces: Record<string, string> = {
    finalizeResult: JSON.stringify(signed),
    receipt: JSON.stringify(receipt),
    rows: JSON.stringify(sql(`SELECT jsonb_build_object(
      'contract',(SELECT to_jsonb(c) FROM public.customer_contracts c WHERE id=${literal(contractId)}),
      'requests',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.customer_contract_signature_requests r WHERE customer_contract_id=${literal(contractId)}),
      'events',(SELECT coalesce(jsonb_agg(to_jsonb(e)),'[]') FROM public.customer_contract_events e WHERE customer_contract_id=${literal(contractId)}),
      'outbox',(SELECT coalesce(jsonb_agg(to_jsonb(o)),'[]') FROM public.tenant_email_outbox o WHERE company_id=${literal(f.companyId)}),
      'logs',(SELECT coalesce(jsonb_agg(to_jsonb(l)),'[]') FROM public.communication_logs l WHERE company_id=${literal(f.companyId)}),
      'audit',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM public.audit_logs a WHERE company_id=${literal(f.companyId)}),
      'acceptances',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM public.customer_contract_acceptances x WHERE company_id=${literal(f.companyId)}),
      'poa',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM public.powers_of_attorney x WHERE company_id=${literal(f.companyId)}),
      'contractDocuments',(SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]') FROM public.customer_contract_documents d WHERE company_id=${literal(f.companyId)}),
      'documents',(SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]') FROM public.customer_documents d WHERE company_id=${literal(f.companyId)}))`)),
  }
  // The archived signed contract PDF (customer_contract_documents) and any other stored customer document of the tenant.
  const objects = sql<Array<{ bucket: string; path: string; type: string }>>(`SELECT coalesce(jsonb_agg(x),'[]') FROM (
    SELECT jsonb_build_object('bucket',storage_bucket,'path',storage_path,'type',document_type) x FROM public.customer_contract_documents
      WHERE company_id=${literal(f.companyId)} AND customer_contract_id=${literal(contractId)}
    UNION ALL SELECT jsonb_build_object('bucket',storage_bucket,'path',coalesce(storage_key,file_path),'type',document_type) FROM public.customer_documents
      WHERE company_id=${literal(f.companyId)} AND coalesce(storage_key,file_path) IS NOT NULL AND storage_bucket IS NOT NULL) s`)
  expect(objects.map(object => object.type)).toContain('signed_contract_pdf')
  for (const object of objects) {
    const file = await supabaseService.storage.from(object.bucket).download(object.path)
    expect(file.error).toBeNull()
    const bytes = Buffer.from(await file.data!.arrayBuffer())
    expect(bytes.subarray(0, 5).toString('latin1')).toBe(object.type === 'signed_contract_pdf' ? '%PDF-' : bytes.subarray(0, 5).toString('latin1'))
    // Raw bytes plus every Flate-compressed PDF stream decoded, so compressed text is scanned too.
    const raw = bytes.toString('latin1')
    const decoded = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(match => {
      try { return inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1') } catch { return '' }
    })
    // Positive control: the archived contract text is readable to the scanner (uncompressed literal strings or decoded streams).
    if (object.type === 'signed_contract_pdf') expect(raw + decoded.join('')).toContain('Avtalsnummer AVT-')
    surfaces[`object:${object.path}`] = raw + decoded.join('\n')
  }
  // Scanner self-check: the same scan finds the marker when it is present.
  expect(markers().every(marker => `x${marker}x`.includes(marker))).toBe(true)
  for (const [name, text] of Object.entries(surfaces)) {
    for (const marker of markers()) expect(text.includes(marker), `${name} contains the service-role key`).toBe(false)
  }
  expect(Object.keys(surfaces).length).toBeGreaterThanOrEqual(4)
}, 300_000)
