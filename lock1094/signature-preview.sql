-- Private extension of owner905. No application role gets access. Names supplied
-- by the server identify one already selected, still unsigned consumption offer.
-- No new decision. Never use a preview as a delivery permission.
begin;
create function gridex_first_mail.signature_preview_v1(
 p_company uuid, p_actor uuid, p_binding uuid, p_snapshot uuid, p_customer uuid,
 p_contract uuid, p_request uuid, p_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 reviewed jsonb; contract_hash text; signature_hash text;
 draft public.customer_contracts;
 req public.customer_contract_signature_requests;
 log_row public.communication_logs;
 queue_row public.tenant_email_outbox;
 versions jsonb;
begin
 if p_contract is null or p_request is null then return null; end if;
 reviewed:=gridex_first_mail.owner_mail_preview_v1(p_company,p_actor,p_binding,p_snapshot,p_customer,
   'customer_email',p_id,null,null);
 if reviewed->>'purpose' is distinct from 'contract.signature_requested' then return null; end if;
 -- owner905 has locked this row and the customer. Require the precise command
 -- receipt on the service-held signature request, not just a mutable log.
 select * into queue_row from public.tenant_email_outbox o where o.company_id=p_company and o.id=p_id
   and o.customer_id=p_customer and o.communication_log_id is not null
   and o.provider_idempotency_key='tenant-email:'||p_company::text||':'||p_id::text
   and o.email_type='contract.signature_requested' and o.to_email=reviewed->>'address';
 if not found then return null; end if;
 select * into log_row from public.communication_logs l where l.id=queue_row.communication_log_id
   and l.company_id=p_company and l.customer_id=p_customer and l.contract_id=p_contract
   and l.channel='email' and l.event_key=queue_row.email_type and l.template_key=l.event_key
   and l.status='queued' and l.sent_at is null and l.delivered_at is null and l.failed_at is null
   and l.bounced_at is null and l.complained_at is null and l.provider_message_id is null and l.recipient_email=queue_row.to_email
   and btrim(l.subject)=queue_row.subject and nullif(btrim(l.idempotency_key),'') is not null
   and l.metadata @> jsonb_build_object('contract_id',p_contract,'signature_request_id',p_request,
       'idempotency_key',l.idempotency_key) for share nowait;
 if not found then return null; end if;
 select c.* into draft from public.customer_contracts c
 join public.customer_sites s on s.id=coalesce(c.customer_site_id,c.site_id)
    and s.company_id=c.company_id and s.customer_id=c.customer_id
 join public.metering_points p on p.id=c.metering_point_id
    and p.company_id=c.company_id and p.customer_id=c.customer_id and p.site_id=s.id
 where c.company_id=p_company and c.customer_id=p_customer and c.id=p_contract
    and c.status='pending_signature' and c.signed_at is null and c.signed_version is null
    and c.signature_snapshot_sha256 is null and c.signature_snapshot='{}'::jsonb
    and c.contract_publication_version_id is not null and c.price_plan_version_id is not null
    and c.legal_bundle_version_id is not null and c.contract_price_snapshot_id is not null
 for share of c,s,p nowait;
 if not found then return null; end if;
 versions:=jsonb_build_object('contract_publication_version_id',draft.contract_publication_version_id,
    'price_plan_version_id',draft.price_plan_version_id,'legal_bundle_version_id',draft.legal_bundle_version_id,
    'contract_price_snapshot_id',draft.contract_price_snapshot_id);
 select * into req from public.customer_contract_signature_requests r
 where r.company_id=p_company and r.customer_id=p_customer and r.customer_contract_id=p_contract
   and r.id=p_request and r.recipient_email=queue_row.to_email and r.used_at is null and r.revoked_at is null
   and r.created_at<=clock_timestamp() and isfinite(r.expires_at) and r.expires_at>clock_timestamp()
   and r.created_by=log_row.created_by
   and r.metadata @> versions and log_row.metadata @> versions
   and r.metadata @> jsonb_build_object('contract_number',draft.contract_number,'offer_reference',draft.offer_reference,
     'signature_command_log_id',log_row.id,'signature_command_outbox_id',p_id,'signature_command_key',log_row.idempotency_key,
     'signature_command_scope',jsonb_build_object('contractId',p_contract,'customerId',p_customer,'actorId',r.created_by,'channel',r.channel),
     'signature_command_result',versions || jsonb_build_object('ok',true,'company_id',p_company,'customer_id',p_customer,
       'contract_id',p_contract,'request_id',p_request,'contract_name',draft.contract_name,'contract_number',draft.contract_number,
       'offer_reference',draft.offer_reference,'recipient_email',r.recipient_email,'channel',r.channel,'status',draft.status))
   and r.channel=log_row.metadata->>'signature_channel'
   and r.expires_at=(r.metadata#>>'{signature_command_result,expires_at}')::timestamptz
   and r.expires_at=(log_row.metadata->>'signature_expires_at')::timestamptz
 for share nowait;
 if not found then return null; end if;
 -- Current canonical preparation revokes any previous active request. Treat
 -- ambiguous history for this request, or more than one queue row, as a hold.
 if exists(select from public.customer_contract_signature_requests r
       where r.company_id=p_company and r.customer_contract_id=p_contract and r.id<>p_request
       and r.revoked_at is null and r.used_at is null and r.expires_at>clock_timestamp())
    or exists(select from public.communication_logs l where l.company_id=p_company and l.id<>log_row.id
       and l.event_key=log_row.event_key and l.metadata->>'signature_request_id'=p_request::text)
    or exists(select from public.tenant_email_outbox o where o.company_id=p_company
       and o.communication_log_id=log_row.id and o.id<>p_id)
    then return null; end if;
 -- Only compare the stored link digest internally. This is not an origin
 -- allowlist, a renderer, or a replacement for the existing sender checks.
 if position('/sign/contract/' in coalesce(queue_row.html_body,''))=0 or exists(
    select from unnest(string_to_array(concat_ws(' ',queue_row.html_body,queue_row.text_body),
      '/sign/contract/')) with ordinality as part(chunk,i)
    where i>1 and (chunk !~ '^[0-9a-f]{64}($|[[:space:]<>"''])'
      or encode(sha256(convert_to(left(chunk,64),'UTF8')),'hex') is distinct from req.token_hash)
    ) then return null; end if;
 -- The first signature command follows the owner's prior Z03 decision.
 -- A pre-approval only reader cannot run here. Verify the same stable facts
 -- again under locks using the private proof912 model, without writing.
 perform 1 from public.customer_addresses a where a.customer_id=p_customer and a.company_id=p_company
   and a.type='registered' and a.is_active for share nowait;
 perform 1 from gridex_first_z03.decisions d join proof912.chosen x on x.binding=d.binding_id
 where d.binding_id=p_binding and d.actor_user_id=p_actor and d.company_id=p_company
    and d.customer_id=p_customer and d.contract_id=p_contract and d.decided_at<=req.created_at
    and d.decision='first_production_prodat_z03' and d.source_hash=gridex_first_z03.source_v1(draft,p_binding)
    and x.digest=proof912.basis(draft,p_binding)
    and not exists(select from gridex_first_z03.first_messages f where f.binding_id=p_binding)
    and not exists(select from gridex_first_z03.receipts r where r.binding_id=p_binding)
 for share of d,x nowait;
 if not found or gridex_first_z03.allows_v1(draft,null) is not true then return null; end if;
 select encode(sha256(convert_to(jsonb_build_array('first-z03-review/1',p_actor,p_binding,
     encode(gridex_first_z03.source_v1(draft,p_binding),'hex'),to_jsonb(draft),to_jsonb(p),to_jsonb(s))::text,'UTF8')),'hex')
 into contract_hash
 from public.customers u
 join public.customer_sites s on s.company_id=u.company_id and s.customer_id=u.id and s.id=coalesce(draft.customer_site_id,draft.site_id)
 join public.metering_points p on p.company_id=u.company_id and p.customer_id=u.id and p.id=draft.metering_point_id
    and p.site_id=s.id and (p.customer_site_id is null or p.customer_site_id=s.id)
 where u.id=p_customer and u.company_id=p_company and u.merged_into_customer_id is null
    and (draft.site_id is null or draft.site_id=s.id) and draft.energy_direction='consumption'
    and gridex_first_z03.source_v1(draft,p_binding) is not null;
 if not found or contract_hash is null then return null; end if;
 -- Supplement the original mail basis. The server must read again and compare
 -- BOTH proofs against a trusted earlier review whenever the user acts.
 signature_hash:=encode(sha256(convert_to(jsonb_build_array('owner-signature-preview/1',p_company,
     p_actor,p_binding,p_snapshot,p_customer,p_contract,p_request,p_id,contract_hash,reviewed->>'basis',
     to_jsonb(log_row),to_jsonb(req))::text,'UTF8')),'hex');
 if req.expires_at<=clock_timestamp() or public.gridex_is_current_session_allowed() is not true then return null; end if;
 return jsonb_build_object('reviewed',reviewed,'contractHash',contract_hash,'signatureBasis',signature_hash);
exception when lock_not_available or insufficient_privilege or data_exception then return null;
end $$;
revoke all on function gridex_first_mail.signature_preview_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
