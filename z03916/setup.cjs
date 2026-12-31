const tags=['contract_version','signed_version','terms_version','terms_signed_version','status','signed_at','signature_snapshot','signature_snapshot_sha256','starts_at','ends_at','requested_start_date','requested_start_mode','withdrawal_requested_at','ended_at','contract_product_version_id','contract_publication_version_id','price_plan_version_id','legal_bundle_version_id','contract_price_snapshot_id','tenant_communication_snapshot_sha256','contract_number','offer_reference','customer_number','document_sha256']
const cols=declarations("CREATE TABLE public.customer_contracts (","\n);").split('\n')
const extra=tags.map(k=>{
 const f=cols.find(l=>l.startsWith("    "+k+" "))
 assert.ok(f,k)
 return f.trim().replace(/,$/,'')
})
assert.ok(extra.includes("contract_version text DEFAULT 'v1'::text NOT NULL"))
assert.ok(extra.includes("signature_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL"))
assert.ok(extra.includes("signed_version text"))
const activeSrc=extract("public.gridex_finalize_signature_before_new_business_v1")
const webSrc=extract("public.gridex_finalize_website_before_new_business_v1")
const onlineExpr=activeSrc.slice(activeSrc.indexOf("v_signature:=jsonb_build_object(\n    'schema','gridex_online_contract_signature_v2'"),activeSrc.indexOf('v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'))
assert.ok(onlineExpr.startsWith("v_signature:=jsonb_build_object(")&&onlineExpr.includes('accepted_order'))
const appVersion=activeSrc.match(/signed_version=(coalesce\(terms_version,contract_version,'v1'\))/)[1]
const webVersion=webSrc.match(/,signed_version=(contract_version),/)[1]
assert.ok(activeSrc.includes("v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'UTF8'),'sha256'),'hex')"))
assert.ok(webSrc.includes("extensions.digest(convert_to(p_signature_snapshot::text,'UTF8'),'sha256')"))
assert.ok(schema.includes("ct.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(sig::text,'UTF8')),'hex')"))
const appFixture=`
create function fixture916(v_contract public.customer_contracts,v_accepted_at timestamptz) returns jsonb language plpgsql as $$
declare v_customer record;v_request record;v_price record;v_signature jsonb;
v_legal_versions jsonb:='[]';v_poa_snapshot jsonb:=null;
p_signed_ip_hash text:=null;p_signed_user_agent text:='Syntetisk provmiljö';
begin
select c.*,null::text customer_number into v_customer from customers c where c.id=v_contract.customer_id and c.company_id=v_contract.company_id;
select '00000000-0000-4000-8000-000000000910'::uuid as id,'email'::text channel,'offline@example.invalid'::text recipient_email,
jsonb_build_object('accepted_switch_basis',gridex_contract_source_intake.bound_v1(v_contract,'Z03'),
 'accepted_order',jsonb_build_object('payment_obligation',jsonb_build_object('fixture',true))) as metadata into v_request;
select repeat('a',64) snapshot_hash into v_price;
${onlineExpr}
return v_signature;
end $$;
`
const install916=async()=>{
 const b=fs.readFileSync('base.sql','utf8')
 const patch=b.replace('contract_version integer,','').replace("status text default 'draft',signed_at timestamptz,signed_version integer,signature_snapshot_sha256 text,signature_snapshot jsonb",extra.join(',\n'))
 assert.ok(!patch.includes("version integer"))
 await exec(patch)
}
