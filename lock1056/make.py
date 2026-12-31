from pathlib import Path
from hashlib import sha256
import re, subprocess, difflib, json
def sha(x): return sha256(x.encode()).hexdigest()
def inp(name, digest):
 x=Path(name).read_text()
 assert sha(x)==digest, (name,sha(x))
 return x
def replace(x,a,b):
 assert x.count(a)==1,(x.count(a),a)
 return x.replace(a,b)
schema = subprocess.check_output(['git','--no-lazy-fetch','-C','../issuer973','cat-file','blob','75b659c47d3d8d66a7e65bc20f0a041cb54a0c98:supabase/schema.sql'],encoding='utf8')
def body(n):
 sig='CREATE FUNCTION public.gridex_'+n+'('
 s=schema[schema.index(sig):].split('\n--',1)[0].strip()
 assert 'LANGUAGE plpgsql SECURITY DEFINER' in s
 a=re.search(r' AS (\$[a-zA-Z_]*\$)',s)
 assert s.endswith(a[1]+';')
 return s[a.end():-len(a[1])-1]
def pin(n,expected,b=None):
 if b is None: b=body(n)
 assert sha(b)==expected,(n,sha(b))
 return b
header="""-- Private candidate for a single forward change after 79295. No data backfill.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
"""
offer=inp('../start935/offer_start.sql','0cd2dad6b50cf97ec2854f71476f1a3a5d974aaa4a8ab7ca3bacbb32f1e036e4')
read=inp('../start939/receipt.sql','ec1caa56d8cb538e04e9475189f81b362b96ee67cc51cf685c05066eb867e89a')
sql=header+offer
log=[]
def guard(n,args,b,changes):
 global sql
 forms=''
 old=sha(b)
 for a,v in changes:
  b=replace(b,a,v)
  assert '$old$' not in a and '$new$' not in v
  forms+=f"""  IF cardinality(string_to_array(d,$old${a}$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old${a}$old$,$new${v}$new$);
"""
 sig='public.gridex_'+n+'('+args+')'
 log.append(dict(target=sig,old=old,new=sha(b)))
 sql+=f"""
DO $lock_offer$
DECLARE
 target constant regprocedure:='{sig}'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='{'boolean' if n=='record_early_start_v1' else 'jsonb'}'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='{old}';
{forms}  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='{sha(b)}') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;
"""
n='get_customer_contract_signature_receipt_v1'
orig=pin(n,'fc21f0cac2ba4f51f1d9a14c454505b7350ba6e109e0d0fbda9ce5709803573c')
a=read.split('$old$')[1]
v=read.split('$new$')[1]
pin(n,'caf036d6013e11f2f150085ea3fb49db45dee8a1023765d861c753ce3521e48a',replace(orig,a,v))
close="""    'signature_snapshot_sha256',v_contract.signature_snapshot_sha256
  );"""
tail="""
  IF v_contract.start_date_source='internal_offer_switch' AND v_contract.signed_at IS NULL THEN
    -- The expiration can be extended by a pending actor check. It is still enforced on every read.
    -- No customer details or extra contract identifiers are exposed.
    source_lock:=gridex_contract_source_intake.bound_v1(v_contract,NULL::text);
    IF (v_contract.energy_direction='consumption' AND isfinite(v_contract.starts_at)
      AND v_contract.requested_start_date=v_contract.starts_at AND v_contract.expected_start_at=v_contract.starts_at
      AND ((v_contract.requested_start_mode='specific_date' AND v_contract.calculated_earliest_start_date IS NULL)
        OR (v_contract.requested_start_mode='earliest_possible' AND v_contract.calculated_earliest_start_date=v_contract.starts_at))
      AND num_nonnulls(v_contract.contract_publication_version_id,v_contract.contract_product_version_id,
         v_contract.price_plan_version_id,v_contract.legal_bundle_version_id,v_contract.contract_price_snapshot_id)=5
      AND nullif(btrim(v_contract.contract_version),'') IS NOT NULL AND jsonb_array_length(v_legal_versions)>0
      AND v_customer.id=v_contract.customer_id AND v_customer.archived_at IS NULL AND v_customer.anonymized_at IS NULL
      AND v_customer.merged_into_customer_id IS NULL AND nullif(v_customer.normalized_email,'')=v_request.recipient_email
      AND v_price.contract_id=v_contract.id AND v_price.company_id=v_contract.company_id
      AND v_price.snapshot_hash=encode(sha256(convert_to(v_price.snapshot_json::text,'UTF8')),'hex')
      AND source_lock ?& ARRAY['identity','name','point','network','address','date'] AND NOT (source_lock ? 'gap')
    ) IS NOT TRUE THEN RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='23514'; END IF;
    display:=jsonb_set(display,'{switch_start,review}',to_jsonb(encode(sha256(convert_to(
       jsonb_build_array('internal-offer-display/v1',display-'expires_at',source_lock,
          v_contract.contract_product_version_id,v_contract.contract_price_snapshot_id,
          v_contract.contract_version,v_contract.terms_version,v_contract.contract_offer_id,
          v_contract.customer_site_id,v_contract.site_id,v_contract.metering_point_id,v_contract.customer_contract_reference,
          v_contract.tenant_communication_snapshot_sha256,v_customer.customer_type,v_customer.normalized_email,
          (SELECT site.move_in_date FROM public.customer_sites site
            WHERE site.id=coalesce(v_contract.customer_site_id,v_contract.site_id)
            AND site.company_id=v_contract.company_id AND site.customer_id=v_contract.customer_id))::text,
       'UTF8')),'hex')));
  END IF;
  RETURN display;"""
guard(n,'text',orig,[
 ('  v_legal_versions jsonb;','  v_legal_versions jsonb; display jsonb; source_lock jsonb;'),
 (a,v.replace('  return ','  display:=')),(close,close+tail)])
n='finalize_customer_contract_signature_v4'
orig=pin(n,'bfb65ea9a56894b5ec64dc9215a28e39f60fe5ac6c9cfe674e1be02ea046df1a')
v4="""   IF ct.start_date_source='internal_offer_switch' OR p_order_confirmation ? 'switch_review' THEN
     IF ct.start_date_source IS DISTINCT FROM 'internal_offer_switch' OR ct.signed_at IS NOT NULL
       OR (p_order_confirmation ? 'switch_review') IS NOT TRUE THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
     END IF;
     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;
     current_proof:=public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)#>'{switch_start,review}';
     submitted:=p_order_confirmation->'switch_review';
     IF r.metadata ? 'accepted_order' AND p_requested_method IS DISTINCT FROM
        (r.metadata#>>'{accepted_switch_basis,requestedMethod}') THEN
       RAISE EXCEPTION 'signature_request_scope_changed' USING ERRCODE='40001';
     END IF;
     IF current_proof IS NULL OR submitted IS DISTINCT FROM jsonb_build_object(
        'review',current_proof,'early_version',submitted->'early_version') THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
     END IF;
     IF submitted->'early_version'<>'null'::jsonb AND NOT (r.metadata ? 'accepted_order') THEN
       SELECT public.gridex_early_start_text_v1() INTO wording;
       IF submitted->'early_version' IS DISTINCT FROM wording->'version'
          OR nullif(btrim(wording->>'text'),'') IS NULL OR NOT EXISTS(
           SELECT FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id AND u.customer_type='private'
          ) THEN RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001'; END IF;
     END IF;
   END IF;
"""
# The pre-existing order answer stays exact. Keep bind_order_v1's private / business distinction.
bind='     evidence:=gridex_production_settings.bind_order_v1(ct,p_order_confirmation,clock_timestamp());'
guard(n,'text,text,text,text,boolean,text[],text,text,jsonb',orig,[
 (' evidence jsonb;',' evidence jsonb; current_proof jsonb; submitted jsonb; wording jsonb;'),
 ("   IF r.metadata ? 'accepted_order' THEN",v4+"   IF r.metadata ? 'accepted_order' THEN"),
 (bind,"""     IF submitted IS NOT NULL THEN
       evidence:=gridex_production_settings.bind_order_v1(ct,nullif(p_order_confirmation-'switch_review','{}'::jsonb),clock_timestamp())
         ||jsonb_build_object('switch_review',submitted);
     ELSE
"""+bind+"""
     END IF;""")])
n='finalize_signature_before_new_business_v1'
orig=pin(n,'76a250b4cc5d0ea47017a0600cbb62753c641b4da43081e9674216cd4e515251')
m=next(Path('../renumber1033').glob('*79294_*')).read_text()
orig=pin(n,'adf9526cd16985e938d59ca54fb9b7e3cc561b2c8504d078dbdaf8cdf40da90d',replace(orig,m.split('$old$')[1],m.split('$new$')[1]))
# The request and contract are already locked. Scope the additional locks to the exact chain.
# A FK from documents to the bundle is checked with KEY SHARE; UPDATE excludes phantoms.
pre="""  IF v_contract.start_date_source='internal_offer_switch'
      OR v_request.metadata#>'{order_answer,switch_review}' IS NOT NULL
      OR v_request.metadata#>'{accepted_order,switch_review}' IS NOT NULL THEN
    IF v_contract.start_date_source IS DISTINCT FROM 'internal_offer_switch'
       OR v_request.metadata#>'{order_answer,switch_review}' IS NULL THEN
       RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
    END IF;
    -- The FK to the customer prevents a new address from entering the set.
    -- Lock existing inactive rows as well so none can become active mid-write.
    PERFORM 1 FROM public.customers u WHERE u.company_id=v_contract.company_id AND u.id=v_contract.customer_id FOR UPDATE;
    PERFORM 1 FROM public.customer_addresses a WHERE a.company_id=v_contract.company_id AND a.customer_id=v_contract.customer_id
      ORDER BY a.id FOR SHARE;
    PERFORM 1 FROM public.contract_publication_versions cpv
      JOIN public.contract_publications cp ON cp.id=cpv.contract_publication_id
      JOIN public.tenant_contract_assignments ta ON ta.id=cp.assignment_id AND ta.company_id=v_contract.company_id
      JOIN public.contract_product_versions product ON product.id=cpv.contract_product_version_id
      JOIN public.price_plan_versions plan ON plan.id=cpv.price_plan_version_id
      JOIN public.legal_bundle_versions bundle ON bundle.id=cpv.legal_bundle_version_id
     WHERE cpv.id=v_contract.contract_publication_version_id AND product.id=v_contract.contract_product_version_id
       AND plan.id=v_contract.price_plan_version_id AND bundle.id=v_contract.legal_bundle_version_id
     FOR SHARE OF cpv,cp,ta,product,plan FOR UPDATE OF bundle;
    IF NOT FOUND THEN RAISE EXCEPTION 'signature_exact_locked_chain_invalid' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.legal_bundle_version_documents d
      WHERE d.legal_bundle_version_id=v_contract.legal_bundle_version_id ORDER BY d.id FOR SHARE;
    PERFORM 1 FROM public.contract_price_snapshots p
      WHERE p.id=v_contract.contract_price_snapshot_id AND p.company_id=v_contract.company_id AND p.contract_id=v_contract.id FOR SHARE;
    review_answer:=v_request.metadata->'order_answer';
    review_bound:=review_answer->'switch_review';
    IF v_request.metadata ? 'accepted_switch_basis' AND v_request.metadata->'accepted_switch_basis'
       IS DISTINCT FROM gridex_contract_source_intake.bound_v1(v_contract,v_request.metadata#>>'{accepted_switch_basis,requestedMethod}') THEN
       RAISE EXCEPTION 'signature_request_scope_changed' USING ERRCODE='40001';
    END IF;
    -- The same function is used for a later release of a waiting acceptance.
    -- Revalidate the original evidence with its own acceptance time, never create new consent.
    IF (v_request.metadata->'accepted_order') IS DISTINCT FROM
       (gridex_production_settings.bind_order_v1(v_contract,nullif(review_answer-'switch_review','{}'::jsonb),
          coalesce((v_request.metadata#>>'{accepted_order,payment_obligation,accepted_at}')::timestamptz,clock_timestamp()))
        ||jsonb_build_object('switch_review',review_bound)) THEN
      RAISE EXCEPTION 'receipt_version_changed' USING ERRCODE='40001';
    END IF;
  END IF;
"""
post="""  IF review_bound IS NOT NULL THEN
    current_proof:=public.gridex_get_customer_contract_signature_receipt_v1(p_token_hash)#>'{switch_start,review}';
    IF current_proof IS NULL OR review_bound IS DISTINCT FROM jsonb_build_object(
        'review',current_proof,'early_version',review_bound->'early_version')
       OR (review_bound->'early_version'<>'null'::jsonb AND NOT EXISTS(
           SELECT FROM gridex_contract_notice_receipts.early_start_texts e WHERE to_jsonb(e.version)=review_bound->'early_version'
           AND nullif(btrim(e.body),'') IS NOT NULL))
       OR v_contract.starts_at<(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date THEN
      RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
    END IF;
  END IF;
"""
price='  select * into v_price from public.contract_price_snapshots where id=v_contract.contract_price_snapshot_id and company_id=v_contract.company_id and contract_id=v_contract.id;'
accepted='  -- Capture one actual acceptance instant after all blocking locks and validations.'
guard(n,'text,text,text,text,boolean,text[],text',orig,[
 ('  v_signature_hash text;','  v_signature_hash text; review_answer jsonb; review_bound jsonb; current_proof jsonb;'),
 (price,pre+price),(accepted,post+accepted)])
# v1 is service-only but performs its own write, independent of the shared inner function.
n='finalize_customer_contract_signature_v1'
orig=pin(n,'781d8eaf41dc87ebdc45d07e3c4235c2b0fa2fdb990e63cb65f4773b726a2e42')
anchor="  if v_request.revoked_at is not null then"
guard(n,'text,text,text',orig,[(anchor,"""  IF v_contract.start_date_source='internal_offer_switch'
      OR v_request.metadata#>'{order_answer,switch_review}' IS NOT NULL
      OR v_request.metadata#>'{accepted_order,switch_review}' IS NOT NULL THEN
    RAISE EXCEPTION 'signature_switch_date_unconfirmed' USING ERRCODE='40001';
  END IF;
"""+anchor)])
n='record_early_start_v1'
orig=pin(n,'2064e066ec25262766653cd577abfb79e7d932239e9b1dbac22dcee0a1e8645b')
anchor='      AND s.id::text=p_reference AND s.revoked_at IS NULL;'
guard(n,'uuid,uuid,uuid,text,integer,text,uuid,date',orig,[(anchor,anchor[:-1]+"""
      AND CASE WHEN c.start_date_source='internal_offer_switch'
        OR s.metadata#>'{accepted_order,switch_review}' IS NOT NULL OR c.signature_snapshot ? 'switch_review'
        THEN s.metadata#>'{accepted_order,switch_review,early_version}'=to_jsonb(p_version)
          AND s.metadata#>'{order_answer,switch_review}'=s.metadata#>'{accepted_order,switch_review}'
          AND (s.used_at IS NULL OR c.signature_snapshot->'switch_review'=s.metadata#>'{accepted_order,switch_review}')
        ELSE true END;""")])
sql+='COMMIT;\n'
Path('forward.sql').write_text(sql)
Path('pins.json').write_text(json.dumps(log,indent=2)+'\n')
print(sha(sql),'forward.sql')
