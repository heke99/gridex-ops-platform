import { createHash } from 'node:crypto'
import type { Case } from './companyIsolationProbe'
import { COMPANY } from './twoCompanySeedGraph'

// En riktig länk är egen behörighet för kunden. Prova vad som händer om
// kunden behåller sin egen hemliga del men byter begärans id till B:s.
// Egen länk når kontroll av tidigare mätmetod. Ett ändrat val ska avvisas innan
// signering. Oförändrad egen länk signeras i ediel-signed-contract-check.
const signature: Case = {
  args: pick => ({
    p_token_hash: createHash('sha256').update('prov-a-' + String(pick('customer_contract_signature_requests'))).digest('hex'),
    p_signed_ip_hash: 'prov-ip', p_signed_user_agent: 'Provläsare', p_signer_ip: '192.0.2.8',
    p_poa_accepted: true, p_poa_scopes: ['supplier_switch', 'facility_information_lookup'],
    p_poa_terms_version: 'ops_online_poa_v1', p_requested_method: 'Z04',
  }),
  prepare: () => `update public.customer_contract_signature_requests set
    token_hash=encode(sha256(convert_to((case when company_id='${COMPANY.A}' then 'prov-a-' else 'prov-b-' end)||id::text,'UTF8')),'hex'),
    used_at=null,revoked_at=null,created_at=now()-interval '1 day',expires_at=now()+interval '1 day',
    metadata='{"accepted_switch_basis":{}}'`,
}

export const signedSourceCompanyCases: Record<string, Case | Case[]> = {
  ediel_ensure_signed_contract_sources_v1: [true, false].map((checkOnly): Case => ({
    args: pick => ({ p_point_id: pick('metering_points'), p_agreement_base64: null, p_check_only: checkOnly }),
    prepare: () => `update public.customer_contracts ct set energy_direction='consumption', starts_at='2026-12-01',
      customer_id=c.id, metering_point_id=m.id, customer_site_id=s.id, site_id=s.id
      from public.customers c join public.metering_points m using(company_id) join public.customer_sites s using(company_id)
      where c.company_id=ct.company_id`,
  })),
  gridex_get_customer_contract_signature_receipt_v1: signature,
  gridex_finalize_customer_contract_signature_v2: signature,
  gridex_finalize_customer_contract_signature_v3: signature,
  gridex_finalize_customer_contract_signature_v4: signature,
  // Keep the customer, application, contract and offer independent so the
  // probe replaces each one in turn before trying the entire foreign chain.
  gridex_finalize_website_contract_signature: {
    args: pick => ({
      p_application_id: pick('website_customer_applications'),
      p_public_contract_offer_id: pick('public_contract_offers'),
      p_offer_reference: 'SYNTHETIC',
      p_legal_versions: [], p_acceptance_evidence: [],
      p_signature_snapshot: {
        customer_id: pick('customers'),
        order_confirmation: { payment_obligation: { version: 'payment_obligation_v1', accepted: true } },
      },
    }),
    prepare: () => `
      delete from gridex_production_settings.term_versions;
      update public.customers set customer_type='private';
      update public.customer_contracts ct set customer_id=u.id,energy_direction='consumption',
        public_contract_offer_id=o.id,offer_reference='SYNTHETIC'
        from public.customers u join public.public_contract_offers o using(company_id)
        where ct.company_id=u.company_id;
      update public.website_customer_applications a set contract_id=ct.id,customer_id=ct.customer_id,
        public_contract_offer_id=ct.public_contract_offer_id,offer_reference=ct.offer_reference
        from public.customer_contracts ct where ct.company_id=a.company_id;`,
  },
  gridex_website_order_terms_v1: {
    args: pick => ({ p_offer_id: pick('public_contract_offers') }),
    prepare: () => `update public.public_contract_offers set is_public=true, is_archived=false,
      publication_status='published', customer_type='private', energy_direction='consumption';
      delete from gridex_production_settings.term_versions`,
  },
}
