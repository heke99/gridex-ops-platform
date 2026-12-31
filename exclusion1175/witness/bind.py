from pathlib import Path
import hashlib,difflib
s=orig=Path('../../writer1174/v4/writer.sql').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='b9100d59d2ac24afffb0aeba970f6a6a7d851a4a19d50e14aca5955c31c48592'
def edit(a,n):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,n)
anchor='  INSERT INTO public.ediel_route_profiles(company_id,actor_setting_id,communication_route_id,environment,environment_type,route_name,route_type,'
edit(anchor,"""  -- Samma standardvärde som id-kolumnen. Bind även id:t före INSERT.
  v_profile:=gen_random_uuid();
  IF v_split THEN
   INSERT INTO gridex_ediel_readiness.split_profile_write_v1(operation,profile,expected)
    VALUES(pg_current_xact_id(),v_profile,jsonb_build_object(
     'company_id',p_company_id,'actor_setting_id',v_setting,'communication_route_id',v_channel,
     'environment','production','environment_type','production','route_type','email','message_family',v_family,
     'message_code',v_code,'application_reference',v_app,'ack_mode',v_ack,'ack_policy',v_ack,'default_test_flag',0,
     'sender_ediel_id',v_sender,'own_ediel_id',v_sender,'sender_sub_address',v_sender_sub,'sender_subaddress',v_sender_sub,
     'own_subaddress',v_sender_sub,'receiver_ediel_id',v_receiver,'counterparty_ediel_id',v_receiver,
     'receiver_sub_address',v_sub,'receiver_subaddress',v_sub,'counterparty_subaddress',v_sub,'receiver_source','fixed_counterparty',
     'receiver_email',v_address,'smtp_to',v_address,'mailbox_id',NULL,'mailbox',v_mailbox,'encryption_mode','smime',
     'transport_type','smtp','transport_security_mode','required_encrypted','tls_required',true,'certificate_required',true,
     'receiver_certificate_id',p_certificate_id,'security_policy_status','approved','is_active',true,'is_enabled',true,
     'is_test_route',false,'is_production_route',NULL,'production_mode','live','is_production_ready',true,'metadata',v_meta));
  END IF;
"""+anchor.replace('(company_id','(id,company_id'))
edit("  VALUES(p_company_id,v_setting,v_channel,'production','production',v_name,'email',","  VALUES(v_profile,p_company_id,v_setting,v_channel,'production','production',v_name,'email',")
anchor='  RETURNING id,route_version INTO v_profile,v_version;'
edit(anchor,anchor+"""
  IF v_split AND (v_profile IS NULL OR EXISTS(
   SELECT FROM gridex_ediel_readiness.split_profile_write_v1 w WHERE w.operation=pg_current_xact_id()
  )) THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;""")
Path('writer.sql').write_text(s)
Path('writer.patch').write_text(''.join(difflib.unified_diff(orig.splitlines(True),s.splitlines(True),'writer.v4','writer.guarded')))
