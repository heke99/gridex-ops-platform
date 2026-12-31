insert into companies(id, operating_environment,live_ediel_enabled) values (@1,'production',true);
insert into customers(id,company_id,customer_type) values (@2,@1,'private');
insert into customer_sites(id,company_id,customer_id) values (@4,@1,@2);
insert into metering_points(id,company_id,customer_id,site_id) values (@5,@1,@2,@4);
insert into contract_offers(id,company_id,status,lifecycle_status,is_active,contract_product_version_id,legal_bundle_version_id,price_plan_version_id,contract_type,energy_direction,name)
 values (@6,@1,'active','published',true,@7,@8,@9,'variable_spot','consumption','Prov');
insert into contract_product_versions(id,pricing_model,locked_at,status,commercial_snapshot) values (@7,'spot',now(),'approved','{}');
insert into legal_bundle_versions(id,rendered_snapshot) values (@8,'{}');
insert into tenant_contract_assignments(id,company_id,contract_product_version_id,status) values (@10,@1,@7,'active');
insert into contract_publications(id,assignment_id,channel,status) values (@11,@10,'internal','published');
insert into contract_publication_versions(id,contract_publication_id,status,locked_at,contract_product_version_id,legal_bundle_version_id,price_plan_version_id,publication_snapshot,offer_reference,customer_type,channel)
 values (@12,@11,'published',now(),@7,@8,@9,jsonb_build_object('source_contract_offer_id',@6::text),'fixture','both','internal');
insert into contract_price_options(id,company_id,contract_product_version_id,price_plan_version_id,option_reference,status,binding_months,notice_months,auto_renew_enabled)
 values (@13,@1,@7,@9,'test-price','active',0,1,false);
