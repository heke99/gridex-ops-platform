// Båda bolagen har en egen behörig ägare. Isoleringsprovet gör varje anrop som A,
// byter ett id i taget, jämför med okända id och rullar tillbaka hela provfallet.
import type { Case } from './companyIsolationProbe'
import { MEMBER } from './twoCompanySeedGraph'

export const ownerDraft = `
  delete from gridex_first_z03.resends;
  delete from gridex_first_z03.receipts;
  delete from gridex_first_z03.first_messages;
  delete from gridex_first_z03.origins;
  delete from gridex_first_z03.decisions;
  delete from gridex_first_z03.automation_choices;
  delete from public.customer_protected_identities;
  update public.companies set legal_company_id=null, operating_environment='production', live_ediel_enabled=true,
    ediel_production_enabled=true, ediel_production_status='live', live_approved_at=now()-interval '6 minutes';
  update public.company_memberships set membership_role='owner'
    where user_id in ('${MEMBER.A}','${MEMBER.B}');
  update public.ediel_production_state s set state='live', configuration_snapshot_id=gen_random_uuid(),
    readiness_check_id=gen_random_uuid(), first_live_send_approved_at=now()-interval '5 minutes',
    first_live_send_approved_by=m.user_id from public.company_memberships m
    where m.company_id=s.company_id and m.membership_role='owner';
  update gridex_first_z03.owner_bindings b set membership_id=m.id, owner_user_id=m.user_id,
    membership_accepted_at=m.accepted_at, live_approved_at=s.first_live_send_approved_at, snapshot_id=s.configuration_snapshot_id,
    readiness_id=s.readiness_check_id, require_platform_owner=false, configured_at=now()-interval '4 minutes', revoked_at=null
    from public.company_memberships m join public.ediel_production_state s on s.company_id=m.company_id
    where b.company_id=m.company_id and m.membership_role='owner';
  update public.customer_contracts set status='draft',signed_at=null,energy_direction='consumption';
  do $$begin
    if (select count(*) from public.companies c cross join lateral gridex_first_z03.current_owner_v1(c.id)) <> 2
      then raise exception 'Provet kräver två giltiga ägarbindningar'; end if;
  end$$;
`

const signed = `${ownerDraft}
  insert into gridex_first_z03.decisions(binding_id,company_id,actor_user_id,customer_id,contract_id,source_hash,decided_at,decision)
    select b.id,b.company_id,b.owner_user_id,c.customer_id,c.id,gridex_first_z03.source_v1(c,b.id),
      now()-interval '3 minutes','first_production_prodat_z03'
    from gridex_first_z03.owner_bindings b join public.customer_contracts c on c.company_id=b.company_id;
  update public.customer_contracts set status='signed',signed_at=now()-interval '2 minutes';
  update public.supplier_switch_requests w set customer_contract_id=c.id,contract_id=c.id,customer_id=c.customer_id,
    lifecycle_blocked=false,site_id=c.site_id,metering_point_id=c.metering_point_id
    from public.customer_contracts c where c.company_id=w.company_id;
  update public.ediel_message_intents i set supplier_switch_request_id=w.id,customer_id=w.customer_id,customer_site_id=w.site_id,
    direction='outbound',environment='production',message_family='PRODAT',message_code='Z03',business_process='supplier_switch',
    validation_status='validated',created_by=b.owner_user_id,created_at=now()-interval '1 minute',ediel_message_id=null
    from public.supplier_switch_requests w join gridex_first_z03.owner_bindings b on b.company_id=w.company_id
    where i.company_id=w.company_id;
  do $$begin
    if (select count(*) from public.customer_contracts c where public.gridex_z03_automation_enabled_v1(c.company_id)
        and public.gridex_z03_automation_contract_v1(c.company_id,c.id)) <> 2
      then raise exception 'Provet kräver ett giltigt signerat avtal per bolag'; end if;
  end$$;
`

const prepared = `${signed}
  update public.ediel_messages m set switch_request_id=w.id,customer_id=w.customer_id,site_id=w.site_id,
    metering_point_id=w.metering_point_id,intent_id=i.id,environment='production',direction='outbound',
    message_family='PRODAT',message_code='Z03'
    from public.supplier_switch_requests w join public.ediel_message_intents i on i.company_id=w.company_id
    where m.company_id=w.company_id;
  delete from public.ediel_outbox;
  delete from gridex_ediel_transport.attempts;
  insert into gridex_first_z03.origins(intent_id,company_id,binding_id,switch_id,contract_id,actor_user_id,manual,version)
    select i.id,i.company_id,b.id,w.id,w.customer_contract_id,b.owner_user_id,false,b.id
    from public.ediel_message_intents i join gridex_first_z03.owner_bindings b on b.company_id=i.company_id
    join public.supplier_switch_requests w on w.company_id=i.company_id;
`

const pause = `
  insert into gridex_first_z03.automation_choices(company_id,binding_id,actor_user_id,prior_version,enabled)
    select company_id,id,owner_user_id,id,false from gridex_first_z03.owner_bindings;
`

export const firstZ03CompanyCases: Record<string, Case | Case[]> = {
  gridex_first_z03_status_v1: { prepare: () => ownerDraft, args: pick => ({ p_company_id: pick('companies') }) },
  gridex_confirm_first_z03_v1: {
    prepare: () => ownerDraft, args: pick => ({ p_binding_id: pick('gridex_first_z03.owner_bindings'), p_confirm: true }),
  },
  gridex_set_z03_automation_v1: {
    prepare: () => signed,
    args: pick => ({ p_binding_id: pick('gridex_first_z03.owner_bindings'), p_version: pick('gridex_first_z03.owner_bindings'), p_enable: false }),
  },
  gridex_z03_automation_enabled_v1: { prepare: () => signed },
  gridex_z03_automation_contract_v1: { prepare: () => signed },
  gridex_register_z03_origin_v1: [
    { as: 'authenticated', prepare: () => signed, args: pick => ({ p_intent_id: pick('ediel_message_intents'), p_manual: true }) },
    { as: 'service_role', prepare: () => signed, args: pick => ({ p_intent_id: pick('ediel_message_intents'), p_manual: false }) },
  ],
  gridex_z03_automation_paused_v1: { prepare: () => prepared + pause },
  gridex_first_z03_allowed_v1: [
    { prepare: () => signed, args: () => ({ p_message_id: null }) },
    { prepare: () => prepared, args: () => ({ p_contract_id: null }) },
  ],
}
