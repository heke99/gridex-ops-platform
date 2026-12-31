-- Created only inside a transaction rolled back after every test group.
do $fixture$
declare
 c customer_contracts;
 v jsonb; sig jsonb;ts timestamptz:=clock_timestamp();
 mailtype text:='contract.confirmation_sent'; addr text:='recipient@example.invalid';
 k text:=@1||':'||mailtype||':'||mailtype||':'||@9||':online_signature_'||@603||'_confirmation';
 data bytea:=convert_to('synthetic contract','UTF8');extra bytea:=convert_to('synthetic mandate','UTF8');
 poa jsonb:='{}'; attachments jsonb;
begin
 select * into strict c from customer_contracts;
 attachments:=jsonb_build_array(jsonb_build_object('content',encode(data,'base64'),'contentType','application/pdf','filename','test.pdf'));
 if current_setting('fixture.poa')='yes' then
   poa:=jsonb_build_object('power_of_attorney_id',@717);
   attachments:=attachments||jsonb_build_object('content',encode(extra,'base64'),'contentType','application/pdf','filename','test-2.pdf');
 end if;
 v:=jsonb_build_object('contract_publication_version_id',c.contract_publication_version_id,
   'price_plan_version_id',c.price_plan_version_id,'legal_bundle_version_id',c.legal_bundle_version_id,
   'pricing_snapshot_sha256',repeat('c',64));
 sig:=v||jsonb_build_object('schema','gridex_online_contract_signature_v2','company_id',@1,'customer_id',@9,
   'contract_id',@601,'signature_request_id',@603,'recipient_email',addr,'channel','internal','accepted_at',ts,
   'contract_product_version_id',@614,'contract_price_snapshot_id',c.contract_price_snapshot_id,
   'power_of_attorney_snapshot',poa,'switch_basis',gridex_contract_source_intake.bound_v1(c,'Z03'));
 update customer_contracts set signed_at=ts,status='signed',signed_version=contract_version,contract_product_version_id=@614,
   signature_snapshot=sig,signature_snapshot_sha256=encode(sha256(convert_to(sig::text,'UTF8')),'hex'),
   document_sha256=encode(sha256(data),'hex'),snapshot_hash=repeat('c',64) returning * into c;
 update customer_contract_signature_requests set used_at=ts;
 insert into proof912.signed values(@4,proof912.signature(c,@4));
 insert into customer_contract_evidence values(@1,@601,'online_acceptance',ts,sig,c.signature_snapshot_sha256);
 insert into customer_contract_documents values(@708,@1,@601,'signed_contract_pdf','customer-contract-documents','local/test.pdf',
   'application/pdf',ts,ts,c.document_sha256,v||jsonb_build_object('schema','gridex_signed_contract_document_v1',
     'signature_request_id',@603,'contract_id',@601,'signed_at',ts,'signature_snapshot_sha256',c.signature_snapshot_sha256));
 if current_setting('fixture.poa')='yes' then
   insert into powers_of_attorney values(@717,@1,@9,@601,'signed','ops_online_signature',null,ts,@718,'local/test-2.pdf',poa,
     jsonb_build_object('signature_request_id',@603,'signature_snapshot_sha256',c.signature_snapshot_sha256,'capture_source','actual_signing_request'),
     jsonb_build_object('online_signature_archive_pending',false,'document_archive',jsonb_build_object('sha256',encode(sha256(extra),'hex'))));
   insert into customer_authorization_documents values(@718,@1,@9,@601,encode(sha256(extra),'hex'),'application/pdf','active','power_of_attorney',
     'customer-documents','local/test-2.pdf',jsonb_build_object('signature_request_id',@603,'signature_snapshot_sha256',c.signature_snapshot_sha256));
 end if;
 insert into communication_logs(id,company_id,customer_id,contract_id,metadata,recipient_email,event_key,template_key,
   subject,status,channel,idempotency_key)
 values(@702,@1,@9,@601,v||jsonb_build_object('idempotency_key',k,'signature_request_id',@603,'source','canonical_online_signature',
   'company_email_revision',@701,'contract_id',@601,'document_sha256',c.document_sha256,
   'signature_snapshot_sha256',c.signature_snapshot_sha256,'rendered_snapshot',jsonb_build_object('subject','Test','html','Test','text','Test')),
   addr,mailtype,mailtype,'Test','queued','email',k);
 insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,provider_idempotency_key,
   subject,html_body,text_body,to_email,attachments,status)
 values(@701,@1,@9,@702,mailtype,'tenant-email:'||@1||':'||@701,'Test','Test','Test',addr,attachments,'queued');
end $fixture$;
