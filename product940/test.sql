set local plpgsql.check_asserts=on;
set local search_path=public,extensions;
insert into companies(id,name,status) values(@1,'Provbolag A','active'),(@2,'Provbolag B','active');
insert into tenant_legal_profiles(company_id,legal_name,completeness_status,review_required,verified_by,verified_at)
values(@1,'Provbolag A','verified',false,@3,now());
insert into platform_go_live_readiness_v values(@1,true,true,true,true,true);

insert into legal_text_versions(company_id,type,version,title,body,status)
 select @1,x,'1','PROV','PROV','published' from unnest(array['terms','privacy_policy','withdrawal','power_of_attorney','price_terms']) x;
insert into legal_bundles(company_id,name,status) values (@1,'Prov 1','published'),(@1,'Prov 2','published');
insert into legal_bundle_items(legal_bundle_id,legal_text_version_id,type)
 select a.id,b.id,b.type from legal_bundles a cross join legal_text_versions b;
insert into legal_templates(module_key,name,status)
select distinct x,x,'active' from legal_requirement_rules r cross join lateral unnest(required_module_keys) x;
insert into legal_template_versions(legal_template_id,version_number,title,body,content_sha256,status,locked_at,published_at)
select id,1,module_key,'test-'||module_key,encode(sha256(convert_to('test-'||module_key,'UTF8')),'hex'),'published',now(),now() from legal_templates;
do $$
declare
 draft jsonb; published jsonb; offer uuid; v uuid; selected_id uuid; data jsonb; cmd jsonb;
 kind text; channels int; expected int; basis text[]; model text; resolution text; control jsonb;

 payload jsonb:='{"name":"Fiktivt timpris","slug":"timpris","lifecycle_status":"draft","contract_type":"variable_hourly","customer_type":"private","pricing_model":"spot","terms_version":"v1","vat_rate":0.25,"spot_markup_ore_per_kwh":0,"monthly_fee_sek":0,"invoice_fee_sek":0,"default_binding_months":0,"default_notice_months":1,"automatic_renewal":false,"power_of_attorney_required":true,"power_of_attorney_mode":"required_when_information_missing","energy_direction":"consumption","channels":{"internal":"paused","website":"paused","api":"paused"}}';
 pricing jsonb:='{"snapshot_schema":"gridex_contract_pricing_v6_selection","schema_version":"gridex_contract_pricing_v6_selection","energy_direction":"consumption","pricing_model":"spot","vat_rate":0.25,"price_areas":["SE3"],"interval_resolution":"hourly","base_components":[{"source_type":"spot","label":"Spotpris","weight_percent":100,"price_area":"SE3"}],"price_components":[],"commercial_components":[],"invoice_delivery_methods":["email"],"price_options":[{"price_option_reference":"test-pris","option_code":"test-pris","contract_type":"variable_hourly","area_prices":[],"binding_months":0,"notice_months":1,"auto_renew_enabled":false,"status":"active","sort_order":1,"customer_name":"Testval"}]}';
begin
 assert (select count(*)=2 from legal_bundles where status='published');
 assert (select count(*)=5 from legal_text_versions where status='published');
 assert (select count(*)=1 from tenant_legal_profiles where completeness_status='verified');
 assert (select count(*)=0 from contract_products);
 assert (select count(*)=0 from price_plans);
 assert (select count(*)=0 from tenant_contract_assignments);
 assert (select count(*)=0 from tenant_legal_overrides);
 assert (select count(*)=6 from legal_requirement_rules where customer_type='private' and status='active');
 -- Negative control. A matching subscription would queue notifications even for a draft.
 begin
   insert into webhook_subscriptions(company_id,name,endpoint_url,status,event_types)
    values(@1,'Local test','https://example.invalid/internal','active',array['contracts.publication.changed']);
   draft:=gridex_upsert_internal_contract_offer_v3(@1,null,payload,pricing,@3);
   assert draft->>'ok'='true';
   select count(*) into channels from webhook_deliveries;
   assert channels>0;
   raise exception 'rollback subscription control' using errcode='ZX940';
 exception when sqlstate 'ZX940' then
   raise notice 'PASS simulated subscriber would queue % notifications on draft, control rolled back',channels;
 end;
 assert not exists(select from webhook_subscriptions) and not exists(select from webhook_deliveries);
 foreach kind in array array['variable_hourly','variable_monthly','variable_quarterly','fixed','mixed','portfolio'] loop
   expected:=case when kind like 'variable_%' then 15 else 16 end;
   basis:=gridex_required_legal_modules('private',kind,'internal',false,true,false);
   assert cardinality(basis)=expected;
   model:=case when kind like 'variable_%' then 'spot' else kind end;
   resolution:=case when kind='mixed' then 'hourly' else replace(kind,'variable_','') end;
   cmd:=payload||jsonb_build_object('name','Fiktivt '||kind,'slug',replace(kind,'_','-'),'contract_type',kind,'pricing_model',model);
   data:=jsonb_set(pricing,'{price_options,0,contract_type}',to_jsonb(kind))||jsonb_build_object('pricing_model',model,'interval_resolution',resolution);
   if kind='fixed' then
     cmd:=cmd||'{"fixed_price_ore_per_kwh":85}'::jsonb;
     data:=jsonb_set(data,'{price_options,0,area_prices}','[{"price_row_reference":"test-pris-se3","price_area":"SE3","amount":85,"unit":"ore_per_kwh"}]')||
       '{"base_components":[{"source_type":"fixed","weight_percent":100,"label":"Provpris","fixed_price_sek_per_kwh":0.85,"price_area":"SE3"}]}'::jsonb;
   elsif kind in ('mixed','portfolio') then
     data:=data||jsonb_build_object('portfolio_method',jsonb_build_object('portfolio_id',@13::text,'mix_shares',jsonb_build_object('fixed_weight_percent',0,
       'spot_weight_percent',case when kind='mixed' then 40 else 0 end,'portfolio_weight_percent',case when kind='mixed' then 60 else 100 end)),
       'base_components',case when kind='mixed' then '[{"source_type":"portfolio","weight_percent":60,"label":"Provportfölj","price_area":"SE3"},{"source_type":"spot","weight_percent":40,"label":"Spotpris","price_area":"SE3"}]'::jsonb
         else '[{"source_type":"portfolio","weight_percent":100,"label":"Provportfölj","price_area":"SE3"}]'::jsonb end);
   end if;
   draft:=gridex_upsert_internal_contract_offer_v3(@1,null,cmd,data,@3);
   assert draft->>'ok'='true',left(draft::text,340);
   offer:=(draft#>>'{offer,id}')::uuid;
   assert not (select currently_sellable from canonical_internal_contract_offers_v where id=offer);
   assert not exists(select from contract_offers where company_id=@2);
   assert gridex_publish_internal_contract_version(@2,offer,@3)->>'code'='contract_offer_not_found';
   if kind='variable_hourly' then
     begin
       update legal_templates set status='archived' where module_key not in (select unnest(basis) limit 5);
       control:=gridex_publish_internal_contract_version(@1,offer,@3);
       assert control->>'ok'='false' and control::text like '%required_legal_module_missing%';
       assert not exists(select from contract_publications);
       raise exception 'rollback missing' using errcode='ZX940';
     exception when sqlstate 'ZX940' then raise notice 'PASS 5/15 legal terms refused';
     end;
   end if;
   if kind='variable_hourly' then
     begin
       update tenant_contract_assignments set internal_sales_allowed=false where company_id=@1;
       begin
         perform pg_temp.first_internal(@1,offer,@3);
         raise exception 'unexpected activation';
       exception when sqlstate 'ZX941' then
         assert (select lifecycle_status='draft' from contract_offers where id=offer);
         assert not exists(select from tenant_contract_assignments where internal_sales_allowed);
       end;
       -- Prove why an unguarded second step must never be attached.
       begin
         control:=gridex_publish_internal_contract_version(@1,offer,@3);
         assert control->>'ok'='true' and not exists(select from tenant_contract_assignments where internal_sales_allowed);
         control:=gridex_publish_contract_channel(@1,offer,'internal',@3);
         assert control->>'ok'='true' and exists(select from tenant_contract_assignments where internal_sales_allowed);
         raise exception 'rollback unguarded' using errcode='ZX940';
       exception when sqlstate 'ZX940' then raise notice 'PASS unguarded call would restore denied flag, rolled back';
       end;
       assert not exists(select from canonical_internal_contract_offers_v where currently_sellable);
       raise exception 'rollback blocked' using errcode='ZX940';
     exception when sqlstate 'ZX940' then raise notice 'PASS explicit denial retained';
     end;
   end if;
   begin
     perform pg_temp.first_internal(@1,offer,@4);
     raise exception 'missing channel permission not detected';
   exception when insufficient_privilege then
     assert (select lifecycle_status='draft' from contract_offers where id=offer);
   end;
   begin
   published:=gridex_publish_internal_contract_version(@1,offer,@3);
   assert published->>'ok'='true',left(published::text,550);
   assert (select internal_sales_allowed and not website_publication_allowed and not api_publication_allowed and assignment_status='active'
             and internal_channel_status='active' and not currently_sellable and not internally_sellable_now and not website_available_now and not api_available_now
             from canonical_internal_contract_offers_v where id=offer);
   assert not exists(select from contract_publication_versions where contract_product_version_id=(draft#>>'{offer,contract_product_version_id}')::uuid);
     raise exception 'rollback original' using errcode='ZX940';
   exception when sqlstate 'ZX940' then null;
   end;
   selected_id:=pg_temp.first_internal(@1,offer,@3);
   assert (select currently_sellable and internally_sellable_now and not website_available_now and not api_available_now
     from canonical_internal_contract_offers_v where id=offer);
   select c.id into strict v from contract_offers o
      join contract_product_versions p on p.id=o.contract_product_version_id and p.locked_at is not null and p.status='approved'
      join price_plan_versions pp on pp.id=o.price_plan_version_id and pp.id=p.price_plan_version_id and pp.company_id=@1 and pp.locked_at is not null and pp.status='published'
      join price_books b on b.id=o.price_book_id and b.price_plan_version_id=pp.id and b.company_id=@1 and b.status='published' and b.locked_at is not null
      join legal_bundle_versions l on l.id=o.legal_bundle_version_id and l.company_id=@1 and l.contract_product_version_id=p.id and l.status='published' and l.locked_at is not null
      join contract_publication_versions c on c.contract_product_version_id=p.id and c.price_plan_version_id=pp.id and c.legal_bundle_version_id=l.id
        and c.price_book_id=b.id and c.channel='internal' and c.status='published' and c.locked_at is not null
      where o.id=offer and o.company_id=@1 and o.lifecycle_status='published' and o.is_active and o.invoice_fee_sek=0 and o.vat_rate=0.25
       and pp.id=(draft#>>'{pricing,price_plan_version_id}')::uuid
       and p.required_legal_modules=basis and cardinality(l.unresolved_variables)=0
       and (select array_agg(doc.module_key order by doc.module_key)
           from legal_bundle_version_documents doc join legal_template_versions tv on tv.id=doc.legal_template_version_id and tv.status='published'
           join legal_templates lt on lt.id=tv.legal_template_id and lt.module_key=doc.module_key
           where tv.locked_at is not null and doc.legal_bundle_version_id=l.id and doc.rendered_body=tv.body)=basis
       and exists(select from contract_price_options q where q.contract_publication_version_id=c.id and q.company_id=@1
         and q.contract_product_version_id=p.id and q.price_plan_version_id=pp.id and q.option_code='test-pris');
   assert selected_id=v and cardinality(gridex_validate_publication_graph_v1(v))=0;
   assert gridex_ensure_internal_contract_publication(@1,offer,@3)=v;
   begin
     perform pg_temp.first_internal(@1,offer,@3);
     raise exception 'unexpected repeated publication';
   exception when no_data_found then null;
   end;
   assert (gridex_publish_internal_contract_version(@1,offer,@3)->>'changed')='false';
   assert (select count(*)=1 from contract_publication_versions c join contract_offers o on c.contract_product_version_id=o.contract_product_version_id
      where o.id=offer and c.id=v);
   assert not exists(select from public_contract_offers);
   assert not exists(select from customer_contracts);
   assert not exists(select from integration_api_clients);
   assert not exists(select from tenant_contract_assignments where website_publication_allowed or api_publication_allowed);
   assert not exists(select from contract_publication_versions where channel<>'internal');
   assert not exists(select from tenant_contract_channels where channel<>'internal');
   assert not exists(select from contract_publications where channel<>'internal');
   assert not exists(select from webhook_deliveries);
   raise notice 'PASS % locked % modules, only internal currently_sellable after second command, same version reused',kind,expected;
 end loop;
 assert (select count(*)=6 from contract_publication_versions);
 raise notice 'PASS no customer, no website or API publication, no outbound deliveries. % revision events with no subscribers',(select count(*) from domain_events);
end $$;
