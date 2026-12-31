-- Private integration proposal. The caller must be the authenticated current owner.
-- This deliberately supplies no API grants and no automatic restart or delivery.
create function public.gridex_review_first_contract_mail_v1(
 p_company uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid,p_purpose text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid := auth.uid();
 obj jsonb; reviewed jsonb; proof text;
begin
 if auth.role() is distinct from 'authenticated' or actor is null or public.gridex_is_current_session_allowed() is not true
    or num_nulls(p_company,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,p_purpose)<>0
 then raise exception 'contract_mail_review_denied' using errcode='42501';end if;
 case p_purpose
  when 'contract.signature_requested' then
   obj:=gridex_first_mail.signature_preview_v1(p_company,actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id);
   proof:=obj->>'signatureBasis';
   if (obj->>'contractHash' ~ '^[0-9a-f]{64}$') is not true then raise exception 'contract_mail_not_reviewable';end if;
  when 'contract.confirmation_sent' then
   obj:=gridex_first_mail.confirmation_preview_v1(p_company,actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id);
   proof:=obj->>'confirmationBasis';
  else raise exception 'contract_mail_not_reviewable';
 end case;
 reviewed:=obj->'reviewed';
 if (reviewed->>'channel'='customer_email' and reviewed->>'purpose'=p_purpose
    and reviewed->>'id'=p_id::text and reviewed->>'bindingId'=p_binding::text
    and reviewed->>'basis' ~ '^[0-9a-f]{64}$' and proof ~ '^[0-9a-f]{64}$'
    and nullif(btrim(reviewed->>'address'),'') is not null
    and public.gridex_is_current_session_allowed() and auth.uid()=actor) is not true
 then raise exception 'contract_mail_not_reviewable';end if;
 return obj;
end $$;
revoke all on function public.gridex_review_first_contract_mail_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create function public.gridex_confirm_first_contract_mail_v1(
 p_company uuid,p_binding uuid,p_snapshot uuid,p_customer uuid,p_contract uuid,p_request uuid,p_id uuid,p_purpose text,
 p_basis text,p_proof text,p_contract_hash text,p_confirm boolean
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare obj jsonb; proof text;
begin
 if (p_confirm and p_basis ~ '^[0-9a-f]{64}$' and p_proof ~ '^[0-9a-f]{64}$'
   and ((p_purpose='contract.confirmation_sent' and p_contract_hash is null)
      or (p_purpose='contract.signature_requested' and p_contract_hash ~ '^[0-9a-f]{64}$'))) is not true
 then raise exception 'contract_mail_confirmation_required';end if;
 obj:=public.gridex_review_first_contract_mail_v1(p_company,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,p_purpose);
 proof:=case when p_purpose='contract.signature_requested' then obj->>'signatureBasis' else obj->>'confirmationBasis' end;
 if proof is distinct from p_proof or obj->>'contractHash' is distinct from p_contract_hash
    or obj#>>'{reviewed,basis}' is distinct from p_basis then raise exception 'contract_mail_review_changed';end if;
 if public.gridex_confirm_first_mail_v1(p_company,'customer_email',p_id,p_binding,p_basis,p_confirm) is not true
 then raise exception 'contract_mail_confirmation_failed';end if;
 return jsonb_build_object('companyId',p_company,'bindingId',p_binding,'id',p_id,'purpose',p_purpose,'saved',true);
end $$;
revoke all on function public.gridex_confirm_first_contract_mail_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,boolean) from public,anon,authenticated,service_role;
