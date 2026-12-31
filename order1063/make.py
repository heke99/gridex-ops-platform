"""Generate two mutually exclusive, hash-locked paths to the same PG17 procedures."""
from pathlib import Path
import re, json, hashlib, difflib
source=Path('../lock1056')
def sha(body):
    return hashlib.sha256(body.encode()).hexdigest()
def pinned(file,want):
    content=(source/file).read_text()
    assert sha(content)==want, file
    return content
def edit(s,a,b):
    if s.count(a)!=1: raise ValueError((s.count(a),a))
    return s.replace(a,b)
base=pinned('forward.sql','082f5151ed1f3eab2e9bfb07c830c5821fd320f2c8da3c2f104d249635747d16')
pre=pinned('pre.sql','bbade1957a04791e4a7ac8a2331bbb0898a1890c0f6f1257008911358a4c320b')
post=pinned('post.sql','e3c2bdb61d2bbb6e074da48b0bb70f55fe5277965e9dc867d45964d611189be1')
schema=Path('../sign1059/work/supabase/schema.sql').read_text()
patch94=next(Path('../renumber1033').glob('*79294_*.sql')).read_text()
assert sha(patch94)=='92bf093eb48131ad54b5c5a5c1e40a742f3bdb53c18be90f4b2edde531ee7bf5'
def body(n):
    part=schema.split('CREATE FUNCTION '+n+'(',1)[1].split('\n--',1)[0].strip()
    tag=re.search(r' AS (\$[a-zA-Z_]*\$)',part)
    assert tag and part.endswith(tag[1]+';')
    return part[tag.end():-len(tag[1])-1]
v3='public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text)'
v4='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'
inner='public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'
locks='PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));'
customer='PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;'
orig_customer='  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;'
customer_read="""  IF v_contract.start_date_source='internal_offer_switch' THEN
    -- Waiting releases and v2 enter here directly. Take the same locks as v4
    -- before reading the customer, without upgrading a previous shared lock.
    PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(v_contract.company_id));
    SELECT * INTO v_customer FROM public.customers
      WHERE id=v_contract.customer_id AND company_id=v_contract.company_id FOR UPDATE;
  ELSE
  """+orig_customer+"""
  END IF;"""
old_update='    PERFORM 1 FROM public.customers u WHERE u.company_id=v_contract.company_id AND u.id=v_contract.customer_id FOR UPDATE;'
preload="""    -- Match v4 and v3 before locking the address set and the document bundle.
    -- The final evidence checks below still re-read the locked source rows.
    PERFORM gridex_contract_source_intake.bound_v1(v_contract,NULL::text);"""
binding='   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);'
changes={
    v4:[('     '+customer,"""     -- All paths acquire the terms lock before the customer and the legal bundle.
     """+locks+'\n     '+customer)],
    v3:[(binding,"""   IF ct.start_date_source='internal_offer_switch' THEN
     -- A standalone v3 call must not take SHARE via bound_v1 before the writer.
     """+locks+'\n     '+customer+"""
   END IF;
"""+binding)],
    inner:[(orig_customer,customer_read),(old_update,preload)],
}
def apply(b,edits):
    for a,v in edits:b=edit(b,a,v)
    return b
def forms(edits):
    return ''.join(f"""  IF cardinality(string_to_array(d,$old${a}$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old${a}$old$,$new${v}$new$);
""" for a,v in edits)
def parse(sql):
    if 'DO $lock_offer$' not in sql:
        return re.findall(r'(?s)definition:=replace\(definition,\$anchor\$(.*?)\$anchor\$,\$patch\$(.*?)\$patch\$\);',sql)
    return re.findall(r'(?s)d:=replace\(d,\$old\$(.*?)\$old\$,\$new\$(.*?)\$new\$\);',sql)
header, *blocks = re.split(r'(?=\nDO \$lock_offer\$)',base.removesuffix('COMMIT;\n'))
assert len(blocks)==5
targets = [dict(target=a,old=b,new=c) for a,b,c in re.findall(r"\('([^']+)'::regprocedure,'(\w{64})','(\w{64})'\)",pre)]
assert len(targets)==6
targets.append(dict(target=v3,old='83d7b04fee46c3f30799bca3ba7fa5062a8587f151164e416f930a48b810aa5b',new='83d7b04fee46c3f30799bca3ba7fa5062a8587f151164e416f930a48b810aa5b'))
template=blocks[1]
def render(sig,old,new,edits):
    text=edit(template,v4,sig)
    text=edit(text,targets[2]['new'],new)
    text=edit(text,targets[2]['old'],old)
    text=edit(text,forms(parse(template)),forms(edits))
    assert parse(text)==edits
    return text
out=[]
delta=[]
manifest=[]
for i,row in enumerate(targets):
    sig=row['target']
    orig=body(sig.split('(')[0])
    if sig==inner:
        orig=edit(orig,patch94.split('$old$')[1],patch94.split('$new$')[1])
    assert sha(orig)==row['old'],(sig,sha(orig))
    block=([header]+blocks+[''])[i]
    edits=parse(block)
    before=apply(orig,edits)
    assert sha(before)==row['new'],(sig,sha(before))
    after=apply(before,changes.get(sig,[]))
    manifest.append(dict(target=sig,old=sha(orig),new=sha(after)))
    if sig in changes:
        dest=sha(after)
        for a,b in changes[sig]:
            matches=[j for j,(anchor,prev) in enumerate(edits) if a in prev]
            if matches:
                assert len(matches)==1
                j=matches[0]
                edits[j]=(edits[j][0],edit(edits[j][1],a,b))
            else:
                edits.append((a,b))
        block=render(sig,sha(orig),dest,edits)
        temp=render(sig,sha(before),dest,changes[sig])
        assert apply(before,parse(temp))==after
        delta.append(temp)
        print(sig,sha(before),'->',dest)
    assert apply(orig,parse(block))==after
    out.append(block)
sql=''.join(out)+'COMMIT;\n'
def make_pre(transition):
    specs=[]
    for src,dst in zip(targets,manifest):
        was=src['new' if transition else 'old']
        specs.append("('%s'::regprocedure,'%s','%s')"%(src['target'],was,dst['new']))
    a=pre.split('FROM (VALUES ')[1].split(') AS spec')[0]
    return edit(pre,a,','.join(specs)).replace('<>6','<>7').replace('lock1056','order1063')
check=post.replace('<>6','<>7').replace('lock1056','order1063')
bridge="""-- Local-only transition for the already installed isolated PG17 candidate.
-- Never apply together with forward.sql or include this transition in migrations.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $local_only$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17
   OR current_setting('listen_addresses')<>'' OR inet_client_addr() IS NOT NULL
   OR current_setting('session_replication_role')<>'origin'
   OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR ediel_production_enabled)
   OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
 THEN RAISE EXCEPTION 'order1063_disposable_pg17_only'; END IF;
END $local_only$;
"""+make_pre(True).replace('PRESERVE ROWS','DROP')+''.join(delta)+check+'COMMIT;\n'
for name,s in [('forward.sql',sql),('transition.sql',bridge),('pre.sql',make_pre(False)),('post.sql',check),('pins.json',json.dumps(manifest,indent=2)+'\n'),('order.patch',''.join(difflib.unified_diff(base.splitlines(keepends=True),sql.splitlines(keepends=True),fromfile='lock1056/forward.sql',tofile='order1063/forward.sql')))]:
    Path(name).write_text(s)
    print(sha(s),name)
