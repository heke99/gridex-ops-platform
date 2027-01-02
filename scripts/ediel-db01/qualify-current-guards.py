# Private bounded observation by this workflow's sole producer; no canonical schema/types/fingerprint writes and no claim of whole ROOT database parity.
import gzip,hashlib,json,os,pathlib,re,subprocess,sys,urllib.request,urllib.error,time
root=pathlib.Path(os.environ['CURRENT_ROOT']); receipt_path=pathlib.Path(os.environ['GRIDEX_DB01_NATIVE_RECEIPT'])
receipt=json.loads(receipt_path.read_text()); private=receipt_path.parent.parent
url='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
sha=lambda value:hashlib.sha256(value.encode()).hexdigest()
def sql(query):
    return subprocess.check_output(['psql',url,'-X','-At','-v','ON_ERROR_STOP=1','-c',query],text=True).strip()
def fail(reason): raise RuntimeError(reason)
def blocks(source):
    source=source.split('\n--\n-- PostgreSQL database dump complete\n--',1)[0]
    pattern=re.compile(r'^-- Name: (.*?); Type: (.*?); Schema: (.*?); Owner: (.*?)\n--\n',re.M)
    headers=list(pattern.finditer(source)); result={}
    for index,header in enumerate(headers):
        body=source[header.end():headers[index+1].start() if index+1<len(headers) else len(source)]
        # Dump framing is not an object definition. Function bodies, policies, ACL statements and every constraint/trigger byte remain significant.
        body=re.sub(r'^SET default_(?:tablespace|table_access_method) = .*?;\n','',body,flags=re.M)
        body=re.sub(r'^\\(?:un)?restrict \S+\n','',body,flags=re.M)
        body=re.sub(r'^-- PostgreSQL database dump complete\n','',body,flags=re.M)
        body=body.strip().removesuffix('--').strip()
        key=(header[3],header[2],header[1])
        if key in result:
            if key[1]!='DEFAULT ACL':fail('duplicate object identity: '+repr(key))
            result[key]+='\n-- distinct default ACL issuer --\n'+body
        else:result[key]=body
    if not result:fail('empty catalog object source')
    return result
# Byte for byte: require_contrl_v1 has a literal carriage return since 20270120540500, and text mode would drop it.
schema_source=(root/'supabase/schema.sql').read_bytes().decode('utf-8')
if sha(schema_source)!=receipt['root_source']['blobs']['supabase/schema.sql']['sha256']:fail('current schema source differs from frozen Git input')
expected=blocks(schema_source)
def functions(catalog):
    result={}
    for key,body in catalog.items():
        if key[1]!='FUNCTION':continue
        # pg_dump deparses this bound SQL function as RETURN, without an AS string.
        # Match its catalog identity and full declaration before parsing the body.
        manual='public.gridex_read_manual_mail_v1'
        if key==('public','FUNCTION','gridex_read_manual_mail_v1(uuid, uuid, integer)') or body.startswith('CREATE FUNCTION '+manual+'('):
            bound=re.fullmatch(
                r'CREATE FUNCTION (public[.]gridex_read_manual_mail_v1)\((p_message_id uuid, p_company_id uuid, p_part integer)\) RETURNS jsonb\n'
                r"    LANGUAGE sql\n    SET search_path TO 'pg_catalog'\n    SET row_security TO 'on'\n"
                r'    (RETURN [^;\n]+);',body)
            if key!=('public','FUNCTION','gridex_read_manual_mail_v1(uuid, uuid, integer)') or not bound or bound[3]!=(
                'RETURN (SELECT gridex_manual_mail_read.open_v1(m.id, gridex_read_manual_mail_v1.p_company_id, '
                'gridex_read_manual_mail_v1.p_part) AS open_v1 FROM public.manual_inbound_messages m '
                'WHERE (m.id = gridex_read_manual_mail_v1.p_message_id))'):
                fail('unparsed current function: '+repr(key))
            result.setdefault(bound[1],[]).append((key,bound[2],bound[3]))
            continue
        m=re.search(r'CREATE FUNCTION ([\w.]+)\((.*?)\)\s*RETURNS .*?\bAS (\$[\w]*\$)(.*?)\3;',body,re.S)
        if not m:fail('unparsed current function: '+repr(key))
        result.setdefault(m[1],[]).append((key,m[2],m[4]))
    return result
source_functions=functions(expected)
def observe_current_write_api(*, publish=True):
    # Prospective write dependencies are NOT reader forwards or native authority. Observe only this producer's existing local catalog.
    entry='public.gridex_enqueue_normal_supplier_switch_v1'
    if not source_functions.get(entry):fail('db01_current_write_api_source_missing')
    names=set();pending=[entry];relations=set();unresolved=set()
    while pending:
        name=pending.pop()
        if name in names or name=='auth.uid':continue
        if name not in source_functions:
            namespace,relation=name.split('.',1)
            if (namespace,'TABLE',relation) in expected:relations.add(name)
            else:unresolved.add(name)
            continue
        names.add(name)
        for key,signature,body in source_functions[name]:
            pending.extend(re.findall(r'\b((?:public|gridex_[a-z0-9_]+|auth)\.[a-z0-9_]+)\s*\(',body))
    if any(not re.fullmatch(r'[a-z0-9_]+\.[a-z0-9_]+',name) for name in names):fail('db01_current_write_api_source_name')
    literals=','.join("'"+name+"'" for name in sorted(names))
    rows=json.loads(sql("""select coalesce(jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'name',p.proname,'identity_arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
      'input_argument_types',pg_catalog.oidvectortypes(p.proargtypes),'return_type',pg_catalog.pg_get_function_result(p.oid),
      'owner',pg_catalog.pg_get_userbyid(p.proowner),'language',l.lanname,'security_definer',p.prosecdef,
      'strict',p.proisstrict,'volatility',p.provolatile,'parallel',p.proparallel,'kind',p.prokind,
      'default_count',p.pronargdefaults,
      'body_sha256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),
      'acl_sha256',encode(sha256(convert_to(coalesce(p.proacl::text,'NULL'),'UTF8')),'hex'),
      'config_sha256',encode(sha256(convert_to(coalesce(p.proconfig::text,'NULL'),'UTF8')),'hex'),
      'defaults_sha256',encode(sha256(convert_to(coalesce(pg_catalog.pg_get_expr(p.proargdefaults,0),'NULL'),'UTF8')),'hex')
      ) order by n.nspname,p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb)
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      join pg_catalog.pg_language l on l.oid=p.prolang
      where n.nspname||'.'||p.proname=any(array["""+literals+"]::text[])"))
    if not isinstance(rows,list) or any(not isinstance(row,dict) for row in rows):fail('db01_current_write_api_observation_shape')
    if any(str(row.get('schema'))+'.'+str(row.get('name')) not in names for row in rows):fail('db01_current_write_api_observation_scope')
    allowed={'schema','name','identity_arguments','input_argument_types','return_type','owner','language',
        'security_definer','strict','volatility','parallel','kind','default_count','body_sha256',
        'acl_sha256','config_sha256','defaults_sha256'}
    observed=[{key:value for key,value in row.items() if key in allowed} for row in rows]
    present={row['schema']+'.'+row['name'] for row in observed}
    result={'schema':'db01_current_write_api_observation_v1','status':'OBSERVED_ONLY','native_or_approval_credit':False,
        'source_sha':receipt['checkout_sha'],'source_schema_sha256':receipt['root_source']['blobs']['supabase/schema.sql']['sha256'],
        'entry_name_present':entry in present,'planned_function_names':sorted(names),
        'canonical_function_definitions':[{'identity':key,'body_sha256':sha(body)} for name in sorted(names) for key,signature,body in source_functions[name]],
        'observed_functions':observed,'missing_function_names':sorted(names-present),
        'relation_tokens':sorted(relations),'unresolved_source_names':sorted(unresolved),
        'limits':'Conservative all-overload source inventory and actual local catalog metadata only; no installation, API visibility, behavioral or native qualification'}
    if publish:
        receipt['current_write_api_observation']=result
        (receipt_path.parent/'current-write-api-observation.json').write_text(json.dumps(result,indent=2)+'\n')
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    return result

def current_write_api_schema_profile(schema):
    # Writer closure history for these captures is in __tests__/ediel-db01-native-source-basis.test.ts.
    profile={'function_count':253,
        'canonical_definitions_sha256':'b9a3e3ddf44f4bbf596928b5bd280ae6b483490d5933117c96e9c1017281577f',
        'baseline_observed_rows_sha256':'96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
        'before_catalog_sha256':'5cce4d76375c81a8a8b38ee40c323e1aeb0b8b39b0aaae5d06924d88ecd76e0a'}
    if schema in ('549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f','6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2'):
        profile.update(function_count=254,
            canonical_definitions_sha256='9ed2595034990063895cb4af2126c090ab34276e56d5336633758f03f21b27ea',
            before_catalog_sha256='94a5886d0e004ad87a21b0519e8a14fdd18b28906c840b0572a9b188ba29794e')
    # 025b4f3c (step-1 schema batch PR #1336 head 3f6bb1a84) takes S1-E (PR #1331) into the writer closure, approved under the DB01 ownership mandate: the Z03 power-of-attorney send gate (20261208550000) and the
    # normalised Swedish identity (20261208560000). Four writer definitions change (gridex_bilateral_prodat.outbound_capability_v1, gridex_regulated_supply.scope_v1,
    # gridex_supply_rescission.scope_v1, public.gridex_assert_supplier_switch_ready) and four functions join (public.gridex_supplier_switch_power_of_attorney_v1, public.gridex_normalize_swedish_identity,
    # public.gridex_swedish_legal_identity_v1, public.gridex_swedish_legal_identity_unusable_v1): 258/51e34e3d. The four new functions are absent from BASE, so the same-replay BASE rows stay 96e5dbbc (239 rows). The
    # post-forward writer preimage a5499dc0 (257 rows, entry absent only) is the actual receipt of DB01 run 47907598638, job 146936174930 (head 4f773ec21, artifact 16105400751), after the S1-E dependencies
    # 20261208550000/20261208560000 and a PASS guard qualification (239/389/22/881). bdd7df35 (step-2 train PR #1349 head 63c05731c: TR-09 20261208580000, EU 2026/855 20261208590000,
    # Z04L/Z14 20261208600000, rule editions 20261208610000/20261208610100) is reviewed and approved under the DB01 ownership mandate. Its source writer closure is byte-identical to 025b4f3c (258/51e34e3d): the
    # changed functions (gridex_transport_exception.stage_v1, the Z04L/Z14 overdue functions, the EU 2026/855 manual reply/hold functions and the removed supplier start floor) lie outside the closed writer closure.
    # 81fd49fe (step-3 train PR #1354 head 0e3d14ee5: 20261208700000-20261208729000) is likewise outside the closure: writer names, definitions, ACLs and CONTRL equal bdd7df35; it shares the 258/51e34e3d profile.
    # 0f7807d3 (PR #1354 head 860716066) only corrects 20261208700000/20261208710000 outside the closure; same profile. 7c99ca55 (PR #1354 head d9e7d1005) adds only F-6 guards/keys on those tables, outside the closure; same profile.
    if schema in ('025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa'):
        profile.update(function_count=258,
            canonical_definitions_sha256='51e34e3d301da8d19a981db10cdd0ae11883528c449f421d675e9eec584624fa',
            before_catalog_sha256='a5499dc0ddee37b261d3f5305fb3e0cab9797458d9606713c3ee72cf6186cc4e')
    # 0d15cf19 (train PR #1362 head 85614098f, capture run 48651222062) changes the writer closure, approved under the DB01 ownership mandate: four writer definitions change (gridex_business_expectations.mutate_v1 by
    # 20261212300100, gridex_ediel_duplicate_responses.require_wire_v1 by 5139c5d38, gridex_method_expectations.mutate_before_requested_method_original_v1 and require_binding_v1 by
    # 20261212300300, TF-15) and gridex_business_expectations.shift_due_to_business_day_v1 joins (20261212300100): 259/2ae0dd78. The post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run
    # 48693814840, job 149675717094 (head ca37c785f, artifact 16478414167), after the writer and guard dependencies 20261212200100/20261212300100/20261212300300/20261213100000/20261213100300 and a PASS guard
    # qualification (239/389/22/881). BASE rows stay 96e5dbbc (239).
    if schema=='0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    # Same 259/2ae0dd78 closure and 5e2330fe preimage (258 rows, entry absent), guard PASS 239/389/22/881.
    # Schema, PR, head, capture, DB01 run, job, head, artifact and change. Guard catalog 5a4b73a7.
    # 8bbba44e #1362 2824d7af9 48705760444 48717165765 149754431374 9566ae212 16488850751 identity policy 20261213104100, legal records 20261212510000.
    # 1292d63f #1383 5d3dc23ac 48769013683 48777192011 149956034711 6bbc15014 16520915642 20261213104000/200100/290000/310000, split RPC 20261213200100.
    # ec8a1562 #1383 6bbc15014 48777192123 48789058525 149996947594 935e1d64f 16526085563 withdrawal 20261213200000/20261213200150.
    # 89d6e0ea #1383 77387ff9e 48826975619 48832491988 150150526677 bf2ad0b88 16549942625 per-company inbound split 20261213200100.
    # fc324c3d #1392 d49880a2a 48871632946 48878652208 150314024043 9be3a1f27 16571526072 Z14/Z13 20261213410000, DGI hold 20261213420000, projection PASS 20261213510000, receipt 20261213600000.
    if schema=='8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    # These six captures retain the 259 writer functions (2ae0dd78), guard catalog 5a4b73a7 and preimage 5e2330fe (258 rows, entry absent only).
    # Each DB01 receipt follows guard PASS 239/389/22/881. Columns: schema, PR, head, capture, DB01 run, job, head, artifact, delta.
    # 08bc56d5 #1436 8027a273c 49007412403 49012174895 150753890507 e196d4e4b 16633745807 CRL source proposals, RPCs and triggers (20261213900000).
    # 8a69196c #1441 e4245813d 49042376663 49047077741 150866967144 d8739bd60 16648921944 held_dgi_e66_sweep alarm (20261214010000).
    # 88f2eaa0 #1446 01f5558c1 49087266092 49092826549 151013007792 b36f40dec 16666759985 revoke TRUNCATE from anon/authenticated (20261214100000).
    # 92e5d186 #1455 922744da3 49125151394 49129862991 151130179900 ba471922f 16684587222 export and change scope, CRL superadmin (20261214200000, 20261214600000).
    # 4871ff7a #1456 cb0c0d8c9 49151239265 49153562094 151205785197 559027a7c 16692178851 service-only gridex_avtalslank_preparation_v1 and ACL (20261215000000).
    # d5758588 #1462 e8497ab11 49173510716 49181145480 151294093470 47b3e6ba9 16706255551 purge RPC and first termination notice (20261214800000, 20261215200000).
    # Calendar capture 49390570238 retains the same strict profile.
    if schema=='08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    if schema=='4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd':
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    # Workspace capture 49343838520 must reproduce the same 259 functions, ACLs and preimage as d5758588. The only job-list change is outside that closure.
    if schema in ('d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd',):
        profile.update(function_count=259,
            canonical_definitions_sha256='2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
            before_catalog_sha256='5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e')
    # Capture 50310534061 changes only the ACK route selector body. Projected from DB01 17235379155 and 17236610771. Both exact digests must match the new run before the writer can be installed.
    if schema in ('de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(canonical_definitions_sha256='2b8d023e8137a35c58c7ffaa9aa6a84b7624396a3150144a414a7a033ecd53e7',
            before_catalog_sha256='2bcc1d0a576aa5a32adefc7c81e26a65b334b154ba3e206b98216d6e2b16add5')
    # Z04 changes only the UTC config of supply_period_source_basis_v1.
    if schema in ('98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(before_catalog_sha256='ef24920866ef80ac9837ba53d257a4d78a4c49c7205658689b60ef8d918e0042')
    # c34f39df (20261222050000) keeps the same 259 names and ACLs. One writer definition changes: public.ediel_project_accepted_source_state_v1 treats a received or rejected CONTRL as answered.
    # The writer preimage stays ef249208: this replay still holds the pre-donor projection body, and no other row of the closure changes. The installer then applies the reviewed successor body.
    if schema=='c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa':
        profile.update(canonical_definitions_sha256='e1536396c325c00516755e50770285425d8087a986afbf27e575f75768d1fea0',
            projection_successor_body='410c86cf697b244b26dafa38e4a886a06b3916f51c992ab83c3af545b9e30032')
    # 3f59de29 (20261222100000 to 20261223920100, capture run 51127144195) keeps the same 259 names and ACLs and the projection successor above. One writer definition changes: gridex_unattributed_intake.
    # selection_v1 (20261223340000). It is also a guard body, so the guard donor phase installs it before this preimage is read. The preimage is the 258 actual rows of DB01 run 50943050474 (artifact
    # 17497818932, digest ef249208) with only that body digest replaced, b8b113b8 to 09f56988.
    if schema in ('3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(canonical_definitions_sha256='582096a984908cc8914f3eacf0dc0bca428b6932ba89338a9f03f781bf714ac8',
            projection_successor_body='410c86cf697b244b26dafa38e4a886a06b3916f51c992ab83c3af545b9e30032',
            before_catalog_sha256='26a9882667da320ae1f4f6d4f7b1d11305a929a02ab55c92d66a75cc05d5db18')
    # efefef38 (20261226300000, capture run 51534254639) lets the readers of a received Z02 skip blanks last in three segments. One function joins the closure, gridex_received_sources.z02_readable_wire_v1(text): 260 names.
    # Seven writer bodies change by wrapping their source text in it, six of them also guard bodies: gridex_ack_authority.wire_v1, gridex_ediel_ack_guide.prodat_outcomes_v1, validate_before_registered_responses_v1 and validate_prodat_planned_v1,
    # gridex_ediel_duplicate_responses.require_wire_v1, gridex_received_sources.validate_prodat_responses_v1 and, outside the guards, z02_core_wire_v1. The guard donor phase installs them before this preimage is
    # read. The preimage is the 258 actual rows of DB01 run 51314022373 (artifact 17655003176, digest 26a98826) with those seven body digests replaced and the row of the new function added from its
    # definition; the replay must reproduce it exactly before the writer can be installed.
    if schema in ('efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=260,
            canonical_definitions_sha256='779602c09d1c583c0293530afbcca5fbbf165135056d095c845e0b94caf4acc4',
            before_catalog_sha256='58f1fb7d971817c32481252afb5d9d9088c6a054b304940d59b8e970ac4f5fbc')
    # 1dffd96a (capture run 51547749540) adds the reception receipt of a received Z04A/Z04D (20261227000000). One function joins the closure, gridex_received_sources.committed_supply_receptions_v1(uuid,uuid): 261 names. Two writer
    # bodies change, both also guard bodies: gridex_ediel_ack_guide.require_before_prodat_scope_v1 and gridex_received_sources.prodat_structural_response_v1. The preimage is the 259 actual rows of DB01 run
    # 51539573336 (artifact 17748813166, digest 58f1fb7d) with those two body digests replaced and the row of the new function added from its definition; the replay must reproduce it exactly.
    if schema in ('1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=261,
            canonical_definitions_sha256='221d1a00c8e7fb7ace7e106e4f08432dec76a6a115c54357da2beb8aa85165df',
            before_catalog_sha256='331cf2be4bd728602dad4317901216416e77f7bbbb5fb52219935c2de8268dc6')
    # 86d9716a (capture run 51556392815) lets a registered and separately approved basis replace the signed receipt for Z03 and Z08H (20261226700000) and binds Z08H to the registered rescission (20261227100000). Fifteen functions join
    # the closure: 276 names. Nine writer bodies change. The preimage is the 260 rows confirmed by DB01 run 51551455961 (digest 331cf2be) with those nine body digests replaced and the rows of the fifteen new functions
    # added from their definitions; the replay must reproduce it exactly.
    if schema in ('86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=276,
            canonical_definitions_sha256='bc0b5f1a71ec36581f28542cd7ca43563100555db6f95925f5b1cc58fcc39643',
            before_catalog_sha256='e6f151b9d55b381fb6ffbdce09ee238441c97fa17e6d1518f99d42bca866f64a')
    # 2c968466 (capture run 51578143885) answers a PRODAT to a wrong recipient (20261227200000) and lets that original be emptied once the answer is sent (20261227300000). Four functions join the closure: 280 names. Three writer
    # bodies change. The preimage is the 275 actual rows of DB01 run 51563979924 (artifact 17760150510, digest e6f151b9) with those three body digests replaced and the rows of the four functions added from their
    # definitions; the replay must reproduce it exactly. gridex_normalize_org_number already exists in BASE56, so the baseline has 240 rows instead of 239: the same 239
    # rows (96e5dbbc) and its row. DB01 run 51586533465 observed exactly that digest (artifact 17767209679).
    if schema in ('2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=280,
            canonical_definitions_sha256='8e89b8e0591b2c380a5c6a1aac6e4a7d9b604d56b06e3304999e272d3f37ff3a',
            baseline_observed_rows_sha256='bfaa31e0ad543884ee2ca58d6c97ee5282dd2edcd97bef906e0aa670e8b1bb6d',
            before_catalog_sha256='21ade5a927806121f3dbce9668a57aa1904702894b1d348806b6108b57794d48')
    # 1017ed72 (capture run 51586895434, collection 7) keeps the 280 names. Three writer bodies change: supply_network_v1 (20261230000000), claims_valid_v1 (20261230500000) and committed_permission_effects_v1 (20261230800000). The
    # preimage is the one above with those three body digests replaced. The baseline rows are the same.
    if schema in ('1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(canonical_definitions_sha256='e8e23129e7bdbae73d6860d5ce527fa944051fd512361c7f0ee1ed9c8f9d01d2',
            before_catalog_sha256='f74600ddc73f7f7e56f5a477f2bb70d5f688b5a693f92d6f842aff60d9ee1b32')
    # e21ac3ce (capture run 51641992666, collection 9) brings the three helpers of select_configured_reply_route_v2 into the closure (20270102213000): 283 names. That selector is the only writer body that changes. The preimage is the 279
    # rows above with its body digest replaced and the three new rows added from their definitions; the replay must reproduce it exactly. The baseline rows are the same.
    if schema in ('e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=283,
            canonical_definitions_sha256='3b2d8e0116202f3c3233caea6ea4f40678e22bf2a5d55802b505d637f9215f1f',
            before_catalog_sha256='1b72818b9514f4380d2a58fc4d0973054f7fa1a0467e31a16422f430b2aa59b4')
    # ec059ee5 (capture run 51711458254, collections 10 and 11, 20261229000000 to 20270120540091): 305 names. Nothing leaves. Joining the closure:
    # - param, current_edition and prodat_edition_received_v1: the received PRODAT edition by day (20270103200000),
    #   prodat_send_edition_v1: the edition to send (20270103210000).
    # - guide_applies_v1, start_h_source_v1, start_h_approved_v1, start_h_recorded_v1: Z03H under a bilateral
    #   agreement which a superadmin has approved (20270103400000). Off for every company until then.
    # - own_z05lk_v1: the end of a Z05LK (20270120250000). received_object_hash_v1, received_ground_current_v1:
    #   the network company's own Z04D as ground (20261229500000), now read by scope_v1 (20270110175000).
    # - is_repeated_v1, claim_key_v1: a file received again gets its own negative CONTRL (20270103150000).
    # - test_system_reply_route_v1: the reply route to the test system (20270103140000).
    # - agent_at_receipt_v1: an agent that applied when the file came (20270103120000).
    # - application_process_v1, application_actor_role_v1: the expected application (20270103220000).
    # - z01_object_refusal_v1, close_rejected_z01_request_v1 and their callees prodat_physical_source_objects_v1 and
    #   prodat_physical_scope_key_v1: a negative APERAK ends the wait for a Z02 (20270110168000).
    # - gridex_normalize_metering_point_id: the comparison of two metering point ids, unchanged since BASE56. 19 existing writer bodies change. The preimage is the 282 rows above with those bodies replaced and the 22 new rows
    # added from their definitions; the replay must reproduce it exactly. Three of the 22 already exist in BASE56 (the two prodat_physical functions and gridex_normalize_metering_point_id), so the baseline has 243 rows: the same 240 rows and those three.
    if schema in ('ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=305,
            canonical_definitions_sha256='ccee7bdb1f5e9f5d4f2f170efd06d5edd0277aed8a691a39da30348139d9e4b9',
            baseline_observed_rows_sha256='4f1b1d1d69184e78d4fe7154e21823ff22c85bc4605e416587ae93deef87d67a',
            before_catalog_sha256='953b022a4bced4643da237a433f151ae32517f8bd1e2e18c24b6298874b6ddb5')
    # 3ebb69f0 (capture run 51717850457, collection 12, 20270120500000 to 20270120596000): 311 names. Joining the closure:
    # - prodat_envelope_edition_v1, prodat_original_edition_v1: which PRODAT edition an original has (20270120500000).
    # - reply_profile_v1: a negative reply uses the edition of its send day (20270120519000).
    # - same_decision_v1: a renewed envelope carries the same decision as the original (20270120566001).
    # - received_prodat_spacing_v1 (20270120563001) and technical_prodat_spacing_v1 (20270120573001): blank last fields
    #   in a received Z04 or Z14 are read as empty. An identifier or a partly blank value is left as it came.
    # - lock_period_switch_v1: the lock order of a supply period and its switch (20270120576001). Leaving: guide_applies_v1. scope_v1 compares with prodat_send_edition_v1 instead (20270120500000).
    # 20 existing writer bodies change. The preimage is the 304 rows above without that function, with those bodies replaced and with the seven new rows. None of the seven exists in BASE56, so the baseline rows are the same 243.
    if schema in ('3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=311,
            canonical_definitions_sha256='77293cc378769e58631fac7a66c94322b895b3c7db4cb787c2e8ed9772abb673',
            before_catalog_sha256='23c40ea654a7b8c9b7842168365c3ba5479c7f2b006f275b499da98969d939c1')
    # 256f9fae (capture run 51791206983, collection 13, 20270120593001 to 20270120631001): 323 names. Joining the closure:
    # - prepared_reading_v1, readings_key_v1, wire_tokens_by_split_v1, envelope_segments_v1, answer_groups_v1, object_names_v1,
    #   objects_by_v1, supply_wire_from_segments_v1, supply_wires_for_scopes_v1: a large message is read once per transaction, and
    #   by its own text. Every check still runs under the locks (20270120602000).
    # - first_subtype_group_v1: a negative reply on the subtype names exactly its own installations (20270120602000).
    # - start_h_replacement_v1, unsent_start_h_v1: a Z03H that provably never left may be replaced (20270120600200). 24 existing writer bodies change. The preimage is the 310 rows above with those bodies replaced and with the twelve new
    # rows. None of the twelve exists in BASE56, so the baseline rows are the same 243.
    if schema in ('256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=323,
            canonical_definitions_sha256='43a630a08cd232bce9a91ebaefad2ff4eb5bb76aa01c9a1e785d6ccb8da560db',
            before_catalog_sha256='e4adb1522b74bbd09d732b78014c8ab04b209bfff4bb01a64ee6d75323ba3ef8')
    # 46c086d9 (capture run 51807160921, collection 14, 20270120632001 to 20270120640001): 324 names. Joining the closure: imported_pdf_record_v1, which maps an imported agreement to its verified archive copy (20270120633001).
    # The three scope_v1 bodies change: a shared grid owner counts beside the company's own (20270120640001) and an imported agreement is read through that map. The preimage is the 322 rows above with those bodies replaced and with the new row,
    # which does not exist in BASE56, so the baseline rows are the same 243.
    if schema in ('46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=324,
            canonical_definitions_sha256='6dd6c08a5f663b173529b48aaf6fece18ebca5e47e07d6017cab45d5c5994b95',
            before_catalog_sha256='925b1b88935c2dec2f53ec7a2e4887cfba2d4774bcfb77e330666c559230fbd9')
    # 2e273fc7 (capture run 52036754023, collection 15, 20270120641001 to 20270120679071): 338 names. Joining the closure: reanchor_after_resend_v1, decided_rejection_facet_v1, original_parties_v1,
    # answering_mailbox_v1, contrl_route_without_reference_v1, file_mail_v1, confirmed_missing_at_v1, current_receipts_v1, resend_pending_v1, reanchor_after_resend_v1, repeats_file_v1, reader_version_v1, remember_reading_v1, source_hash_v1.
    # Existing writer bodies that change: ack_authority.prodat_original_edition_v1, business_expectations.mutate_v1, ediel_ack_guide.validate_before_registered_responses_v1, ediel_outbound_owner.require_utilts_err_source_v1,
    # ediel_source_rules.require_v1, ediel_technical_ack.select_configured_reply_route_v2, ediel_transport.accepted_source_projection_current_v1, method_expectations.mutate_before_requested_method_original_v1, method_expectations.reconcile_v1,
    # unattributed_intake.selection_v1, utilts_binding.prepared_reading_v1, utilts_binding.readings_key_v1, public.gridex_ediel_accepted_transport_projection_v1.
    # The preimage is the 323 rows above with those bodies replaced and with the 14 new rows. None of them exists in BASE56, so the baseline rows are the same 243.
    if schema in ('2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=338,
            canonical_definitions_sha256='b504129935a68964f95af2a049f4a68643e06f24cd8ac99f806790bc63c46529',
            before_catalog_sha256='9ab38c23004cf8c24be81c5e510278b4e77151d4d8a5711a4c8f2af6493e9446')
    # 2cc69f70 (capture run 53028084590, collection 16, 20270120679278 to 20270120680052): 350 names. The preimage is the 337 rows above with the changed bodies replaced and 12 new rows.
    # Joining the closure: match_national_source_v1, national_ground_v1, registered_market_actor_v1, supply_registry_basis_v1, bound_v1, check_v1, facts_v1, single_gap_v1, network_content_v1,
    # is_protected_v1, person_v1, gridex_luhn_valid.
    # Existing writer bodies that change: registered_brp_v1, registered_ground_v1, supply_network_v1, scope_v1, candidate_v1, registry_basis_v1, require_source_v1, current_v1,
    # classify_utilts_missing_bgm_v1, is_bound_v1, claims_v1.
    # gridex_luhn_valid already exists in BASE56, so the baseline has 244 rows: the same 243 and its row. DB01 run 53022765336
    # observed exactly that digest (artifact 18353109998), and the names missing in BASE56 are exactly the expected ones.
    if schema in ('2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=350,
            canonical_definitions_sha256='bd4a99f7a296ba65651a90743fc4cad56a5e0b0358221da9dfd1f8e680877ddd',
            baseline_observed_rows_sha256='661f2a8fa789b69f6fd6c5d0a9da07417bf7c1bb714b545de5b51da764ff4c47',
            before_catalog_sha256='74e8d049c8e0547f67ca02fd9e38aa71075793023dc57d6044a9089533170ada')
    # cc63930d (capture run 53133552161, collection 17, 20270120680220 to 20270120680627): 352 names. The preimage is the 349 rows above with the changed bodies replaced and 2 new rows.
    # Joining the closure: ordinary_ended_supply_v1, mirror_prodat_subaddress_v1.
    # Existing writer bodies that change: select_configured_reply_route_v2, supply_period_source_basis_v1.
    if schema in ('cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=352,
            canonical_definitions_sha256='8ede47411aac77ef1b52a7c455aa1efb3173f4fe2d211feafa4720628e6afb34',
            before_catalog_sha256='8666f320e00783079efc44d3f33fe999e380fff2730180f209ccbcaab35447ce')
    # 7df06dd5 (capture run 53154401389, collection 18, 20270120680640 to 20270120680643): the same 352 names. remember_reading_v1 changes body, from SQL to PL/pgSQL, and nothing else.
    if schema in ('7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(canonical_definitions_sha256='88b0ff4e52969437d6c9346f01d8823785cd2d93c9f0b58eabbfc7c41ac21c73',
            before_catalog_sha256='e6e6824668f255cb593743bbf0e6861c83839ada6a88fbcbcd16def7c9420c92')
    # a27054a2 (capture run 53161064758, collection 19, 20270120680628 to 20270120680646): chosen_ground_v1 is new and only reads. Five balance responsibility bodies change, and nothing else in them.
    if schema in ('a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=353,canonical_definitions_sha256='26ec3b24db0fb9286de04404a701336f3dc1f71bae8406f9f4a924eb654d9342',
            before_catalog_sha256='8a25d85021088e75304a11f7e62f98a92ba14f369419fdccff437d5973bbf417')
    # 539369de (capture run 53235856522, collection 20, 20270120680650 to 20270120680694): 355 names. requested_end_before_z05_v1 and initial_meter_receipt_v1 are new and only read. Three bodies change: ordinary_ended_supply_v1, bound_prodat_response_before_domain_effects_v1 and prodat_structural_response_v1.
    if schema in ('539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        profile.update(function_count=355,canonical_definitions_sha256='25c44dfc703c7848f9cbef1cf325df6a8cbb251cad0d5221c0dbea5f498ec294',
            before_catalog_sha256='f9d8a4c5c1f54b73601b3946572e191b7d1e714d9b84569932c645229d2b307e')
    return profile

def write_writer_preimage_fingerprint(stage):
    evidence=receipt_path.parent
    reader_stage='before' if stage=='baseline' else 'after'
    reader=json.loads((evidence/('current-reader-catalog-'+reader_stage+'.json')).read_text())
    if reader['checkout_sha']!=receipt['checkout_sha'] or reader['source_schema_sha256']!=sha(schema_source) \
      or reader['status']!='OBSERVED_ONLY' or reader['native_or_approval_credit'] is not False:
        fail('db01_writer_fingerprint_reader_provenance')
    phases=['baseline_clean','snapshot_repair_prebirth','historical','smime_forward','legacy_address_forward']
    if stage=='post_forwards':
        phases+=['current_guard_preparation','current_read_forwards']
    if any(receipt['phases'][phase]!={'status':'PASS','exit_code':0} for phase in phases):
        fail('db01_writer_fingerprint_phase_provenance')
    database=json.loads(sql("""SELECT jsonb_build_object('oid',oid,'name',datname,'system_identifier',
        (pg_control_system()).system_identifier::text) FROM pg_database WHERE datname=current_database()"""))
    if database!=reader['database']:
        fail('db01_writer_fingerprint_database_provenance')
    def digest(value):
        return sha(json.dumps(value,sort_keys=True,separators=(',',':')))
    database_digest=digest([database,reader['container']])
    if stage=='post_forwards':
        baseline=json.loads((evidence/'current-write-api-baseline-fingerprint.json').read_text())
        if baseline['checkout_sha']!=receipt['checkout_sha'] or baseline['database_sha256']!=database_digest \
          or baseline['status']!='OBSERVED_ONLY' or baseline['native_or_approval_credit'] is not False:
            fail('db01_writer_fingerprint_same_replay_required')
    current=observe_current_write_api(publish=False)
    canonical_sha=digest(current['canonical_function_definitions'])
    # The captured ROOT closure includes the planned move-out supply basis.
    if canonical_sha!=current_write_api_schema_profile(current['source_schema_sha256'])['canonical_definitions_sha256']:
        fail('db01_writer_fingerprint_unqualified_source_scope')
    result={'status':'OBSERVED_ONLY','native_or_approval_credit':False,'stage':stage,
        'checkout_sha':receipt['checkout_sha'],'checkout_tree':receipt['checkout_tree'],
        'source_schema_sha256':current['source_schema_sha256'],'database_sha256':database_digest,
        'canonical_definitions_sha256':canonical_sha,'observed_rows_sha256':digest(current['observed_functions']),
        'observed_rows_count':len(current['observed_functions']),
        'missing_function_names_sha256':digest(current['missing_function_names']),
        'unresolved_source_names_sha256':digest(current['unresolved_source_names']),
        'expected_entry_absence_only':current['missing_function_names']==['public.gridex_enqueue_normal_supplier_switch_v1'],
        'unresolved_source_names_empty':current['unresolved_source_names']==[],
        'observed_reader_mismatches':bool(reader['mismatches']),'completed_phase_names':phases}
    (evidence/('current-write-api-'+stage.replace('_','-')+'-fingerprint.json')).write_text(
        json.dumps(result,indent=2,sort_keys=True)+'\n')

if len(sys.argv)==2 and sys.argv[1] in ('writer-baseline-fingerprint','writer-post-forwards-fingerprint'):
    write_writer_preimage_fingerprint('baseline' if sys.argv[1]=='writer-baseline-fingerprint' else 'post_forwards')
    sys.exit(0)

def current_write_api_install_spec(schema=None):
    profile=current_write_api_schema_profile(schema)
    return {'before_catalog_sha256':profile['before_catalog_sha256'],
        'preimage_artifact_id':15261795613,'preimage_source':'17e6b984cebc1534df68ba5f8478e07ce35327e4',
        # The reviewed invoice and customer sync captures change objects outside this exact closure.
        'reviewed_schema_hashes':('0962ddd7da411ffedb981175ed52c906d4acfefe53c792b2eda48e0b83a71204',
          '7be173f82eb8797daeeeb144e843f11142952dad9acbabd1e5bba1347fdc2bd2',
          '28b4c52af08c366f6ff9e87b11aa031e1cd447568f8f90ae53e51be74dde37ed',
          '7fff9a74934e350bb84fbdddcb293e4a57b2846fd320f025871ab04dc288b4f2',
          'cc9a8508b6dc80287b1028a09447c0a756cedf3242fca2ce79305975a97859c0',
          'c89520f508234ac39ee145346daf5f50152d2ad6dc48af43c777871f49383217',
          '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac',
          '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae',
          '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a',
          'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2',
          '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f',
          '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'),'function_count':profile['function_count'],
        # Actual post-forward catalog from the same owned replay after current guard qualification. Only the two donor body updates and missing coordinator differ from ROOT.
        'canonical_definitions_sha256':profile['canonical_definitions_sha256'],
        'projection_old_body':'01a18718d1d55c93238f2f9a8cfcb44da7cd5b35dbee96af964066a1848b7379',
        'projection_new_body':'66d86e98130ca6f5e64ae966d710f35bce86204452febe714684025943a81f17',
        # Set only for captures whose ROOT projection body succeeds the donor postimage.
        'projection_successor_body':profile.get('projection_successor_body'),
        'actor_old_body':'48696b52c449df7b7d76b7d6ed5c71ecf0544621f9f2c3de82f51ba200ff0b60',
        'actor_new_body':'06dc571efe2101ab7991f60817d087451739115392a8bd14fe2cd73454a66d8a',
        'coordinator_body':'e3f2d2775dfd229e7f46486930fac3c4901b8ea6c71a94b771fc722ddd264e4f',
        'donors':[
          {'path':'supabase/migrations/20261009215000_ediel_source_bound_ack_projection.sql','mode':'100644','git_blob_oid':'654eaa97b717214eeb9f671c25b3fb5858ce482c','sha256':'b6b6daa1aa74c7314b71f7c6cc068e53301808a55386fcf95831f9ad28feacfc'},
          {'path':'supabase/migrations/20261012193000_db05_retention_clock_after_lock.sql','mode':'100644','git_blob_oid':'b0fd7e30b4fb7e256f303476295220fa959b6c6a','sha256':'5d6f26fc300e3a8adee8103669f09174f396875741feda3d1be5a1b868db28d3'},
          {'path':'supabase/migrations/20261022120000_normal_supplier_switch_atomic_enqueue.sql','mode':'100644','git_blob_oid':'62eef1dae468bf9aaed99ab510e2ebd3b1057144','sha256':'6ea49035a321e27228f1cf6b6cc1055913a43374c1346dfcb85aef1d36a77d9f'}]}

def build_current_write_api_sql(spec):
    sources=[]
    for donor in spec['donors']:
        actual=receipt['root_source']['blobs'].get(donor['path'])
        data=(root/donor['path']).read_bytes()
        if actual!={k:donor[k] for k in ['mode','git_blob_oid','sha256']} or hashlib.sha256(data).hexdigest()!=donor['sha256']:
            fail('db01_current_write_api_donor_changed')
        sources.append(data.decode('utf-8'))
    # Only the canonical donor's outer transaction framing is removed. Its complete closed DO, including both metadata checks, stays byte-identical.
    match=re.search(r'^BEGIN;\n(.*)\nCOMMIT;\s*$',sources[0],re.M|re.S)
    actor=re.search(r'^CREATE OR REPLACE FUNCTION public\.ediel_retention_lock_auth_actor_v1\(p_actor_user_id uuid\).*?^END\$\$;',sources[1],re.M|re.S)
    if not match or not actor:fail('db01_current_write_api_donor_changed')
    actor_sql=actor[0]
    successor_sql=''
    if spec.get('projection_successor_body'):
        # The definition is the frozen ROOT catalog object. The donor postimage, the unchanged metadata and the successor body are all verified around the replacement.
        successor=expected.get(('public','FUNCTION','ediel_project_accepted_source_state_v1(uuid, text, uuid, uuid, text)'),'')
        if not successor.startswith('CREATE FUNCTION public.ediel_project_accepted_source_state_v1('):
            fail('db01_current_write_api_successor_missing')
        successor_sql="""
DO $db01_write_projection$
DECLARE target regprocedure:=to_regprocedure('public.ediel_project_accepted_source_state_v1(uuid,text,uuid,uuid,text)');before_metadata jsonb;after_metadata jsonb;before_source text;after_source text;
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.prosrc INTO before_metadata,before_source FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF before_metadata IS NULL OR encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM '"""+spec['projection_new_body']+"""' THEN RAISE EXCEPTION 'db01_write_projection_unreviewed_preimage';END IF;
 EXECUTE $db01_projection_definition$"""+successor.replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)+"""$db01_projection_definition$;
 SELECT to_jsonb(p)-'prosrc',p.prosrc INTO after_metadata,after_source FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF after_metadata IS DISTINCT FROM before_metadata OR encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM '"""+spec['projection_successor_body']+"""' THEN RAISE EXCEPTION 'db01_write_projection_metadata_changed';END IF;
END $db01_write_projection$;"""
    sql_text="""BEGIN;
SET LOCAL search_path=pg_catalog;
DO $db01_writer_preflight$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' THEN RAISE EXCEPTION 'db01_write_install_actor';END IF;
 IF EXISTS(SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='gridex_enqueue_normal_supplier_switch_v1') THEN RAISE EXCEPTION 'db01_write_coordinator_not_absent';END IF;
END $db01_writer_preflight$;
DO $db01_write_actor$
DECLARE before_metadata jsonb;after_metadata jsonb;before_source text;after_source text;
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.prosrc INTO before_metadata,before_source FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.ediel_retention_lock_auth_actor_v1(uuid)');
 IF before_metadata IS NULL OR encode(sha256(convert_to(before_source,'UTF8')),'hex') IS DISTINCT FROM '"""+spec['actor_old_body']+"""' THEN RAISE EXCEPTION 'db01_write_actor_unreviewed_preimage';END IF;
 EXECUTE $db01_actor_definition$"""+actor_sql+"""$db01_actor_definition$;
 SELECT to_jsonb(p)-'prosrc',p.prosrc INTO after_metadata,after_source FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.ediel_retention_lock_auth_actor_v1(uuid)');
 IF after_metadata IS DISTINCT FROM before_metadata OR encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM '"""+spec['actor_new_body']+"""' THEN RAISE EXCEPTION 'db01_write_actor_metadata_changed';END IF;
END $db01_write_actor$;
"""+match[1]+successor_sql+'\n'+sources[2]+"""
DO $db01_write_coordinator$
DECLARE p pg_catalog.pg_proc;actual_acl text[];
BEGIN
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.gridex_enqueue_normal_supplier_switch_v1(uuid,uuid,uuid,uuid,uuid,uuid,text)');
 SELECT array_agg(a::text ORDER BY a::text) INTO actual_acl FROM unnest(p.proacl)a;
 IF (SELECT count(*) FROM pg_catalog.pg_proc x JOIN pg_catalog.pg_namespace n ON n.oid=x.pronamespace WHERE n.nspname='public' AND x.proname=p.proname)<>1
 OR pg_get_userbyid(p.proowner)<>'postgres' OR p.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset OR NOT p.prosecdef OR p.proisstrict OR p.proleakproof OR p.provolatile<>'v' OR p.proparallel<>'u' OR p.prokind<>'f'
 OR p.pronargs<>7 OR p.pronargdefaults<>0 OR p.proargdefaults IS NOT NULL OR p.proallargtypes IS NOT NULL OR p.proargmodes IS NOT NULL OR p.provariadic<>0
 OR p.proargnames IS DISTINCT FROM ARRAY['p_company_id','p_switch_id','p_intent_id','p_message_id','p_outbound_request_id','p_actor_user_id','p_expected_payload_hash']::text[]
 OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR actual_acl IS DISTINCT FROM ARRAY['postgres=X/postgres','service_role=X/postgres']::text[]
 OR NOT has_function_privilege('service_role',p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') IS DISTINCT FROM '"""+spec['coordinator_body']+"""'
 THEN RAISE EXCEPTION 'db01_write_coordinator_postimage';END IF;
END $db01_write_coordinator$;
COMMIT;
"""
    return sql_text,spec['donors']

# The historical-upgrade replay never executes 20261203050200, so the writer closure ACL of ediel_retention_session_actor_v1() lacks exactly the reviewed GRANT to the NOLOGIN gridex_price_series_inspection_reader (migration line 109).
# Accepted only for schemas 836f2d95/800b91b2/4a4a4050, only for this key, only when the actual block equals the ROOT block minus that single line, and only at these pinned expected/actual digests (actual equals the 9bf7c287 ROOT block).
def reviewed_writer_price_series_reader_absence(schema,key,expected_block,actual_block):
    pin={('public','ACL','FUNCTION ediel_retention_session_actor_v1()'):(
      '11161ff21648087c2142232a547809d72a1b9f819d84812a80a7b981cb3bada0',
      'a6b605c6b7b2375724fdbabb669026687d8d3b9f7c90dacaeabcf2f407e56685',
      'GRANT ALL ON FUNCTION public.ediel_retention_session_actor_v1() TO gridex_price_series_inspection_reader;')}.get(key)
    if schema not in ('836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd') \
      or pin is None or not isinstance(expected_block,str) or not isinstance(actual_block,str):return False
    lines=expected_block.split('\n')
    return (sha(expected_block)==pin[0] and sha(actual_block)==pin[1] and lines.count(pin[2])==1
      and actual_block=='\n'.join(line for line in lines if line!=pin[2]))
def install_current_write_api_projection():
    schema=receipt['root_source']['blobs']['supabase/schema.sql']['sha256']
    spec=current_write_api_install_spec(schema);before=receipt.get('current_write_api_observation',{})
    entry='public.gridex_enqueue_normal_supplier_switch_v1'
    rows=before.get('observed_functions',[]);names=before.get('planned_function_names',[])
    if before.get('schema')!='db01_current_write_api_observation_v1' or before.get('status')!='OBSERVED_ONLY' or before.get('native_or_approval_credit') is not False \
      or before.get('source_sha')!=receipt['checkout_sha'] or before.get('source_schema_sha256')!=schema \
      or schema not in spec['reviewed_schema_hashes'] \
      or before.get('entry_name_present') is not False or before.get('missing_function_names')!=[entry] or before.get('unresolved_source_names')!=[] \
      or len(names)!=spec['function_count'] or len(set(names))!=len(names) or len(rows)!=spec['function_count']-1 \
      or len(before.get('canonical_function_definitions',[]))!=spec['function_count'] \
      or sha(json.dumps(before.get('canonical_function_definitions',[]),sort_keys=True,separators=(',',':')))!=spec['canonical_definitions_sha256'] \
      or sha(json.dumps(rows,sort_keys=True,separators=(',',':')))!=spec['before_catalog_sha256']:
        fail('db01_current_write_api_unqualified_preimage')
    sql_text,donors=build_current_write_api_sql(spec)
    (receipt_path.parent/'current-write-api-before.json').write_text(json.dumps(before,indent=2)+'\n')
    result={'status':'NOT_EXECUTED','native_or_approval_credit':False,'source_sha':receipt['checkout_sha'],
      'source_schema_sha256':schema,'preimage_artifact_id':spec['preimage_artifact_id'],
      'before_catalog_sha256':spec['before_catalog_sha256'],'donors':donors,'sql_sha256':sha(sql_text)}
    receipt['current_write_api_projection']=result
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    original_schemas=set(schemas)
    try:
        schemas.update(name.split('.')[0] for name in names)
        before_catalog,before_database=observe();before_owners=catalog_owners();before_roles=role_graph();before_auth=auth_uid()
        before_frame={'database':before_database,'objects':[{'identity':key,'sha256':sha(value)} for key,value in sorted(before_catalog.items())],
          'authority_sha256':sha(json.dumps([before_owners,before_roles,before_auth],sort_keys=True,separators=(',',':')))}
        (receipt_path.parent/'current-write-api-catalog-before.json').write_text(json.dumps(before_frame,indent=2)+'\n')
        result['status']='EXECUTION_INTENT_RECORDED';receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
        try:
            with (private/'current-write-api-install.private.log').open('wb') as log:
                execution=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],input=sql_text.encode(),stdout=log,stderr=log,timeout=120)
        except Exception:
            result['status']='OUTCOME_UNKNOWN';receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
            fail('db01_current_write_api_install_outcome_unknown')
        result['exit_code']=execution.returncode;result['status']='EXECUTED_UNQUALIFIED'
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
        if execution.returncode!=0:fail('db01_current_write_api_install_failed')
        observe_current_write_api();after=receipt['current_write_api_observation'];after_rows=after['observed_functions']
        coordinators=[row for row in after_rows if row['schema']+'.'+row['name']==entry]
        if len(coordinators)!=1 or coordinators[0].get('body_sha256')!=spec['coordinator_body'] or after.get('missing_function_names')!=[]:
            fail('db01_current_write_api_coordinator_scope')
        wanted=[]
        changes={'public.ediel_project_accepted_source_state_v1':spec.get('projection_successor_body') or spec['projection_new_body'],'public.ediel_retention_lock_auth_actor_v1':spec['actor_new_body']}
        for row in rows:
            changed=dict(row);name=row['schema']+'.'+row['name']
            if name in changes:changed['body_sha256']=changes[name]
            wanted.append(changed)
        actual=[row for row in after_rows if row['schema']+'.'+row['name']!=entry]
        if actual!=wanted or after.get('source_sha')!=before['source_sha'] or after.get('source_schema_sha256')!=before['source_schema_sha256'] \
          or after.get('planned_function_names')!=names or after.get('canonical_function_definitions')!=before['canonical_function_definitions'] or after.get('unresolved_source_names')!=[]:
            fail('db01_current_write_api_metadata_changed')
        after_catalog,after_database=observe()
        after_frame={'database':after_database,'objects':[{'identity':key,'sha256':sha(value)} for key,value in sorted(after_catalog.items())]}
        (receipt_path.parent/'current-write-api-catalog-after.json').write_text(json.dumps(after_frame,indent=2)+'\n')
        keys={tuple(item['identity']) for item in before['canonical_function_definitions']}
        def writer_acl(key):
            return key[1]=='ACL' and any(key[0]==name.split('.')[0] and key[2].startswith('FUNCTION '+name.split('.')[1]+'(') for name in names)
        canonical_keys=keys|{key for key in expected if writer_acl(key)}
        allowed={key for key in keys if key[0]+'.'+key[2].split('(')[0] in {entry,*changes}}|{key for key in canonical_keys if writer_acl(key) and key[2].startswith('FUNCTION gridex_enqueue_normal_supplier_switch_v1(')}
        surrounding=[key for key in set(before_catalog)|set(after_catalog) if key not in allowed and before_catalog.get(key)!=after_catalog.get(key)]
        if before_database!=after_database or surrounding:fail('db01_current_write_api_surroundings_changed')
        mismatches=[key for key in canonical_keys|{key for key in after_catalog if writer_acl(key)} if expected.get(key)!=after_catalog.get(key)
          and not reviewed_writer_price_series_reader_absence(schema,key,expected.get(key),after_catalog.get(key))]
        if mismatches:fail('db01_current_write_api_catalog_mismatch')
        all_after_owners=catalog_owners();after_roles=role_graph();after_auth=auth_uid()
        after_frame['authority_sha256']=sha(json.dumps([all_after_owners,after_roles,after_auth],sort_keys=True,separators=(',',':')))
        (receipt_path.parent/'current-write-api-catalog-after.json').write_text(json.dumps(after_frame,indent=2)+'\n')
        after_owners=[row for row in all_after_owners if not(row['kind']=='FUNCTION' and row['schema']=='public' and row['identity'].startswith('gridex_enqueue_normal_supplier_switch_v1('))]
        if before_owners!=after_owners or before_roles!=after_roles or before_auth!=after_auth:fail('db01_current_write_api_authority_changed')
        result.update(status='PASS',function_count=len(keys),mismatches=[],database=after_database,
          retained_surroundings='all_dump_objects_except_exact_three_functions_and_new_coordinator_acl',
          limits='closed_current_writer_source_catalog_projection_only_NOT_native_approval_or_whole_ROOT_database_parity')
        (receipt_path.parent/'current-write-api-projection.json').write_text(json.dumps(result,indent=2)+'\n')
    finally:
        schemas.clear();schemas.update(original_schemas)
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
def current_contrl_source_spec():
    return {'donor':{'path':'supabase/migrations/20261030130400_ediel_contrl_retained_source_linear.sql',
      'mode':'100644','git_blob_oid':'5855a585e4fedfbd13122471e77baff118224a7d',
      'sha256':'118237935cf39160870272f9a8fc384a435218613309994294793bfe416c2f75'},
      'reviewed_schema_hashes':('3838f1fd17e8a72a7086868747071106147bc37615626ebf1107c1640b07383c',
        '0962ddd7da411ffedb981175ed52c906d4acfefe53c792b2eda48e0b83a71204',
        '7be173f82eb8797daeeeb144e843f11142952dad9acbabd1e5bba1347fdc2bd2',
        '28b4c52af08c366f6ff9e87b11aa031e1cd447568f8f90ae53e51be74dde37ed',
        '7fff9a74934e350bb84fbdddcb293e4a57b2846fd320f025871ab04dc288b4f2',
        'cc9a8508b6dc80287b1028a09447c0a756cedf3242fca2ce79305975a97859c0',
        'c89520f508234ac39ee145346daf5f50152d2ad6dc48af43c777871f49383217',
        '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac',
        '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae',
        '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a',
        'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2',
        '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f',
        '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'),
      'preimage':'142f25b2cfdb260e7183a2ceb5fcb309498bd0bc9b86ce297738743f9434707e',
      'postimage':'e1ce86e1838a96ecb8b17b70c32c1b21e662ca37d173627a9722f6b76ca00ffa',
      'definition_sha256':'3a30784f46f6f86905f19f5e8e0a8719b1485bdba39f1cecd331df7c66cd5be6' if receipt['root_source']['blobs']['supabase/schema.sql']['sha256'] in ('2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd') else '72f56c36a939142fd80ea0630a90c002fcec206437238010634530e46f34927d'}

def current_contrl_catalog():
    return json.loads(sql("""SELECT jsonb_build_object('oid',p.oid::text,
      'metadata_sha256',encode(sha256(convert_to((to_jsonb(p)-'prosrc')::text,'UTF8')),'hex'),
      'body_sha256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'))
      FROM pg_catalog.pg_proc p
      WHERE p.oid=to_regprocedure('gridex_ack_authority.read_outbound_originals_v1(uuid,text)');"""))

def apply_current_contrl_source():
    spec=current_contrl_source_spec();donor=spec['donor'];path=root/donor['path']
    schema=receipt['root_source']['blobs']['supabase/schema.sql']['sha256']
    if receipt['root_source']['blobs'].get(donor['path'])!={k:donor[k] for k in ['mode','git_blob_oid','sha256']} \
      or schema not in spec['reviewed_schema_hashes'] \
      or hashlib.sha256(path.read_bytes()).hexdigest()!=donor['sha256'] \
      or hashlib.sha256((root/'supabase/schema.sql').read_bytes()).hexdigest()!=schema \
      or sha(expected[('gridex_ack_authority','FUNCTION','read_outbound_originals_v1(uuid, text)')])!=spec['definition_sha256']:
        fail('db01_current_contrl_source_unqualified')
    before=current_contrl_catalog()
    if not isinstance(before,dict) or set(before)!={'oid','metadata_sha256','body_sha256'} \
      or not isinstance(before['oid'],str) or not before['oid'].isdigit() or int(before['oid'])<=0 \
      or not isinstance(before['metadata_sha256'],str) or not re.fullmatch('[0-9a-f]{64}',before['metadata_sha256']) \
      or before['body_sha256']!=spec['preimage']:
        fail('db01_current_contrl_preimage_unqualified')
    result={'schema':'db01_current_contrl_source_v1','status':'EXECUTION_INTENT_RECORDED',
      'source_sha':receipt['checkout_sha'],'source_schema_sha256':schema,
      'donor':donor,'preimage_sha256':spec['preimage'],'postimage_sha256':spec['postimage'],
      'expected_definition_sha256':spec['definition_sha256'],'catalog_before':before,
      'native_or_approval_credit':False}
    receipt['current_contrl_source_install']=result;receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    try:
        with (private/'current-contrl-source-install.private.log').open('xb') as log:
            execution=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-f',str(path)],
              stdout=log,stderr=log,timeout=120)
    except Exception:
        result['status']='OUTCOME_UNKNOWN';receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
        fail('db01_current_contrl_install_outcome_unknown')
    result.update(status='EXECUTED_UNQUALIFIED',exit_code=execution.returncode)
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if execution.returncode!=0:fail('db01_current_contrl_install_failed')
    try:
        after=current_contrl_catalog();result['catalog_after']=after
        if not isinstance(after,dict) or set(after)!=set(before) or after['body_sha256']!=spec['postimage'] \
          or {k:v for k,v in after.items() if k!='body_sha256'}!={k:v for k,v in before.items() if k!='body_sha256'}:
            fail('db01_current_contrl_catalog_changed')
        result['status']='PASS'
    finally:receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')

declaration_guard_capture=(
  '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac',
  '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae',
  '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a',
  'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2',
  '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f',
  '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8','9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3','836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd','800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28','4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365','a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef','52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff','74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6','f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55','c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add','57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f','d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9','bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# Each profile is the exact suffix of the ordered, reviewed capture list. Pin both ends so a later capture does not implicitly extend older approvals.
def reviewed_captures(first):
    last='6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'
    return declaration_guard_capture[declaration_guard_capture.index(first):declaration_guard_capture.index(last)+1]
declaration_guard_schema=sha(schema_source) in declaration_guard_capture
# The genuine CI capture 549c77d5 adds the reviewed UTILTS missing-BGM reader (20261202030001) and envelope precedence fix (20261201100400) to the closure.
utilts_missing_bgm_schema=sha(schema_source) in reviewed_captures('549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f')
# 025b4f3c (step-1 schema batch PR #1336, S1-E PR #1331: 20261208550000/20261208560000) adds the normalised Swedish identity functions to the reader closure and changes customer_masterdata.basis_v1,
# regulated_supply.scope_v1 and supply_rescission.scope_v1: its own reader/guard profile.
s1_identity_schema=sha(schema_source) in reviewed_captures('025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9')
# 836f2d95 (d19d45037) keeps every guard identity, definition and function ACL of 9bf7c287. Only two schema USAGE ACLs gain the NOLOGIN NOINHERIT NOBYPASSRLS CONNECTION LIMIT 0 role
# gridex_price_series_inspection_reader: SCHEMA public and SCHEMA gridex_ediel_retention (20261203050200_ediel_price_series_invoice_inspection_rpc.sql:102,124). 800b91b2 (928fc621f) has the identical guard scope as 836f2d95 (digest fc32ad74); its only
# catalog delta is 20261203120000, outside every guard identity. 4a4a4050 (P9, 1bfd1119a) keeps that guard scope byte-for-byte; 20261204100000 only narrows 18 non-guard table ACLs.
# a6782105 (e9800e044, P11) keeps that guard scope; it only adds ten fresh-install legacy tables (20261204163000), outside every guard identity. 52401c3f (P11 merge bb341dfbe) is 4a4a4050 plus those tables; same guard scope.
# efefef38 (20261226300000) adds z02_readable_wire_v1 to the reader and guard closures: its own profile.
z02_readable_schema=sha(schema_source) in reviewed_captures('efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278')
# 1dffd96a (20261227000000, 20261227800000) adds five guard functions, one of them a reader: its own profile.
supply_reception_schema=sha(schema_source) in reviewed_captures('1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c')
# 86d9716a (20261226700000, 20261227100000) brings fifteen functions into the guard scope and releases one.
registered_basis_schema=sha(schema_source) in reviewed_captures('86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608')
# 2c968466 (20261227200000, 20261227300000) brings five functions into the guard scope, four of them readers.
wrong_recipient_schema=sha(schema_source) in reviewed_captures('2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02')
# 1017ed72 (20261230000000, 20261231000000) brings six functions into the guard scope, three of them readers.
corrected_sources_schema=sha(schema_source) in ('1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# e21ac3ce (20270102213000) brings three functions into the guard scope, all of them readers.
reply_routes_schema=sha(schema_source) in ('e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# ec059ee5 (20261229000000 to 20270120540091) brings 55 functions into the guard scope, seventeen of them readers, and releases two.
collection11_schema=sha(schema_source) in ('ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 3ebb69f0 (20270120500000 to 20270120596000) brings sixteen functions into the guard scope, seven of them readers, and releases one.
collection12_schema=sha(schema_source) in ('3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 256f9fae (20270120593001 to 20270120631001) brings twenty-four functions into the guard scope, eleven of them readers.
collection13_schema=sha(schema_source) in ('256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 46c086d9 (20270120632001 to 20270120640001) brings two functions and one schema into the guard scope, one function a reader.
collection14_schema=sha(schema_source) in ('46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 2e273fc7 (20270120641001 to 20270120679071) brings 35 functions into the guard scope, 11 of them readers.
collection15_schema=sha(schema_source) in ('2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 2cc69f70 (20270120679278 to 20270120680052) brings 11 functions into the guard scope, 11 of them readers. Nothing leaves it.
collection16_schema=sha(schema_source) in ('2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# cc63930d (20270120680220 to 20270120680627) brings 3 functions into the guard scope, 2 of them readers. Nothing leaves it.
collection17_schema=sha(schema_source) in ('cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 7df06dd5 (20270120680640 to 20270120680643) has the scope of collection 17. Two guard bodies change from SQL to PL/pgSQL.
collection18_schema=sha(schema_source) in ('7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# a27054a2 (20270120680628 to 20270120680646) has the scope of collection 18. Three guard bodies change.
collection19_schema=sha(schema_source) in ('a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
# 539369de (20270120680650 to 20270120680694) brings three functions into the guard scope, two of them readers. Five guard bodies change, and nothing leaves the scope.
collection20_schema=sha(schema_source) in ('539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
price_series_inspection_schema=sha(schema_source) in reviewed_captures('836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd')
declaration_guard_donor={
    'path':'supabase/migrations/20261129215100_reject_overlapping_ediel_customer_declarations.sql',
    'mode':'100644','git_blob_oid':'f2b6e40612fddcd4ec6ed684d78c95335b48ef2d',
    'sha256':'8840ebac0380b37528d6757592849cf2293f89dec655284d8b4dd1cc6d3cbe56'}
reader_roots=['public.ediel_read_prodat_h_accepted_original_v1','public.ediel_read_prodat_customer_masterdata_original_v1']
reader_names=set(); pending=list(reader_roots)
false_calls={'gridex_ediel_ack_guide.outbound_prodat_scopes','gridex_received_sources.object_selection_snapshots'}
while pending:
    name=pending.pop()
    if name in reader_names:continue
    if name=='auth.uid':continue # actual platform helper identity checked before/after below
    # INSERT INTO table(columns) is not a function call. Require the exact table and reject name collisions.
    if name in false_calls or (collection15_schema and name not in source_functions and
      name in ('gridex_utilts_binding.prepared_readings','gridex_utilts_binding.kept_readings')):
        schema,table=name.split('.');
        if (schema,'TABLE',table) not in expected:fail('false-call relation missing: '+name)
        continue
    if name not in source_functions:fail('unqualified current dependency: '+name)
    reader_names.add(name)
    for key,signature,body in source_functions[name]:
        # The real reader calls the actor-bearing three-argument overload.
        if name=='public.ediel_read_bilateral_prodat_outbound_original_v1' and signature.count(',')==1:continue
        pending.extend(re.findall(r'\b((?:public|gridex_[a-z0-9_]+|auth)\.[a-z0-9_]+)\s*\(',body))
if sha('\n'.join(sorted(reader_names)))!=('88e3af47fc989c43934021df967dbe181e5c93b436a90821a79ac0a7cd72cf43' if collection20_schema else
    '7616d23303e715026aff1e6fa9c616063dd0aca77979595c769a4d1468836f57' if collection17_schema else
    '850a51d57f27ce95d9e9b43f23a713b919c8420e98876f592cde682a1d4628da' if collection16_schema else
    'cd5ba6849bdc08927c168b31539ed19bc999126aebac738c38da67e237213809' if collection15_schema else
    '4f6944c517a2c5192d0e9e34011b5052cbe044f3ca6e7023a01e7cff01c2c670' if collection14_schema else
    'affa37701f00d4e90ec7eb7581b77fcafb2591fddd5a78242e62c269338d4b7d' if collection13_schema else
    'b3d764f2d5c75eef7d525cd57a8f8860e7652813d562e196788ff9dbe243482b' if collection12_schema else
    'ad121d3713e5ecae04f561ba6693ec240522e57451d4065a9fc80324888ee2c6' if collection11_schema else
    'eb64154fa2aa705662df86e6f239adb13e21434664a02374f40ee885a71ab016' if reply_routes_schema else
    'c475837ac6caaeeb388c11a8fde8cf231a7bf3bb42d89bdecb3eaadaa998757a' if corrected_sources_schema else
    '73dff59589d6e11663d1493c0e44b806e84a404ef709c5450fa2ee18fc315f73' if wrong_recipient_schema else
    '7be086c283e2512eec076455ad0da1348d10d272d391c5c7eac091294ff46281' if registered_basis_schema else
    '93ab0e4279e1e05ee6b7543a85568a2078860436d341fb6e6182b6c3a981a6fe' if supply_reception_schema else
    '20d514114beb88896266ce8b8144b87a1a6a074bc77b04ede0d0f2907ed301e5' if z02_readable_schema else
    '90906223fe1a8792b2a5c7d40e6dbbd94d4b7c8af4630347884e1c0042f1b474' if s1_identity_schema else
    '7053adef723cd26162be6dd99874b5268785cae92f34e136ed33bcf552293c13' if utilts_missing_bgm_schema else
    '2eedd18c05fa336433f439e51224942b0e0b2e8fae659a33b83e8043415bc076'):
    fail('current reader call-closure identity changed')
relation_keys=[('gridex_customer_masterdata', 'CONSTRAINT', 'preparations customer_masterdata_preparation_actor_operation_key'), ('gridex_customer_masterdata', 'FK CONSTRAINT', 'preparations preparations_cancellation_origin_id_fkey'), ('gridex_customer_masterdata', 'TABLE', 'preparations'), ('gridex_ediel_header_negative_birth', 'CONSTRAINT', 'guide_extensions guide_extensions_pkey'), ('gridex_ediel_header_negative_birth', 'CONSTRAINT', 'receipts receipts_inbound_email_message_id_key'), ('gridex_ediel_header_negative_birth', 'CONSTRAINT', 'receipts receipts_parse_result_id_key'), ('gridex_ediel_header_negative_birth', 'CONSTRAINT', 'receipts receipts_pkey'), ('gridex_ediel_header_negative_birth', 'FK CONSTRAINT', 'receipts receipts_inbound_email_message_id_fkey'), ('gridex_ediel_header_negative_birth', 'FK CONSTRAINT', 'receipts receipts_parse_result_id_fkey'), ('gridex_ediel_header_negative_birth', 'FK CONSTRAINT', 'receipts receipts_source_message_id_fkey'), ('gridex_ediel_header_negative_birth', 'ROW SECURITY', 'guide_extensions'), ('gridex_ediel_header_negative_birth', 'ROW SECURITY', 'receipts'), ('gridex_ediel_header_negative_birth', 'TABLE', 'guide_extensions'), ('gridex_ediel_header_negative_birth', 'TABLE', 'receipts'), ('gridex_ediel_header_negative_birth', 'TRIGGER', 'guide_extensions immutable_guide'), ('gridex_ediel_header_negative_birth', 'TRIGGER', 'receipts complete_birth'), ('gridex_ediel_header_negative_birth', 'TRIGGER', 'receipts immutable_receipt'), ('public', 'TRIGGER', 'ediel_messages assigned_prodat_negative_original_immutable')]
declaration_guard_relations=[
    ('gridex_customer_masterdata','TABLE','declaration_write_scopes'),
    ('gridex_customer_masterdata','CONSTRAINT','declaration_write_scopes declaration_write_scopes_pkey'),
    ('gridex_customer_masterdata','ROW SECURITY','declaration_write_scopes'),
    ('gridex_customer_masterdata','TRIGGER','signed_declarations customer_masterdata_overlap_guard')]
if declaration_guard_schema:
    relation_keys += declaration_guard_relations
if any(key not in expected for key in relation_keys):fail('delivered relation source object missing')
delivered_patch_targets=['gridex_ack_authority.read_outbound_originals_v1', 'gridex_customer_life_events.wire_partition_v1', 'gridex_customer_masterdata.bind_original_v1', 'gridex_customer_masterdata.prelock_new_v1', 'gridex_customer_masterdata.require_current_v1', 'gridex_ediel_ack_guide.bound_prodat_response_before_domain_effects_v1', 'gridex_ediel_ack_guide.prodat_original_outcomes_v1', 'gridex_ediel_ack_guide.require_registered_basis_v1', 'gridex_ediel_ack_guide.validate_response_for_message_v1', 'gridex_ediel_ack_replay.create_scope_v2', 'gridex_ediel_ack_replay.read_exact_v2', 'gridex_ediel_ack_replay.read_scope_v2', 'gridex_ediel_ack_replay.require_common_guide_v2', 'gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2', 'gridex_ediel_common_header.assert_ack_v1', 'gridex_ediel_common_header.capture_source', 'gridex_ediel_common_header.require_current_scope_v1', 'gridex_ediel_header_negative_birth.assert_ack_v1', 'gridex_ediel_outbound_owner.prepare_before_fresh_ack_envelope_v1', 'gridex_ediel_technical_ack.select_configured_reply_route_v2', 'gridex_received_sources.confirmed_death_response_v1', 'gridex_received_sources.prodat_structural_response_v1', 'gridex_received_sources.require_domain_response_at_birth_v1', 'gridex_switch_cancellations.bind_message_v1', 'gridex_switch_cancellations.context_v1', 'public.ediel_prepare_customer_masterdata_recovery_v1', 'public.ediel_prepare_customer_masterdata_v1', 'public.ediel_require_switch_cancellation_source_current_v1', 'public.ediel_switch_cancellation_source_v1', 'public.gridex_bind_inbound_ediel_rule_pack_evidence']
names={'gridex_ediel_technical_ack.require_contrl_v1'}|set(delivered_patch_targets)|reader_names|{name for name in source_functions if name.split('.')[0] in {'gridex_customer_masterdata','gridex_ediel_header_negative_birth'}}
for key in relation_keys:
    if key[1]=='TRIGGER':
        m=re.search(r'EXECUTE FUNCTION ([\w.]+)\(',expected[key]);
        if not m:fail('unparsed delivered trigger callback')
        names.add(m[1])
# The reader's 235 names alone do not qualify patched ACK/replay/birth guards. Expand every delivered patch target and new guard callback transitively.
pending=list(names)
while pending:
    name=pending.pop()
    for key,signature,body in source_functions[name]:
        if name=='public.ediel_read_bilateral_prodat_outbound_original_v1' and signature.count(',')==1:continue
        for dependency in re.findall(r'\b((?:public|gridex_[a-z0-9_]+|auth)\.[a-z0-9_]+)\s*\(',body):
            if dependency=='auth.uid':continue
            schema,table=dependency.split('.')
            if dependency not in source_functions and (schema,'TABLE',table) in expected:continue
            if dependency not in source_functions:fail('unqualified delivered guard dependency: '+dependency)
            if dependency not in names:names.add(dependency);pending.append(dependency)
function_keys={key for name in names for key,sig,body in source_functions[name]
    if not(name=='public.ediel_read_bilateral_prodat_outbound_original_v1' and sig.count(',')==1)}
# Exact source-qualified expansion from the reviewed S01 stored-contract owner. The reviewed reader and guard identities remain independently pinned.
s01_dependency_extensions = [
  {'name': 'gridex_utilts_binding.esco_local_time_v1', 'identity': ['gridex_utilts_binding', 'FUNCTION', 'esco_local_time_v1(text, text)'], 'body_sha256': '45b07776f975f4285e0691642071da7c722862577f9dd2872f13e8bc80350ed1'},
  {'name': 'gridex_utilts_binding.require_s01_l359_basis_v1', 'identity': ['gridex_utilts_binding', 'FUNCTION', 'require_s01_l359_basis_v1(uuid, uuid)'], 'body_sha256': '7e0f5b2674a1c6a9b23eac66f3e16873e76f00eb2057617458e5ecc954377269'},
  {'name': 'gridex_utilts_binding.s01_l359_area_identity_v1', 'identity': ['gridex_utilts_binding', 'FUNCTION', 's01_l359_area_identity_v1(jsonb, text)'], 'body_sha256': '2a435fae6a521b93e327c2931af685a1527b6f2e360d75d1b92472665e702651'},
  {'name': 'gridex_utilts_binding.s01_l359_item_matches_v1', 'identity': ['gridex_utilts_binding', 'FUNCTION', 's01_l359_item_matches_v1(jsonb, jsonb)'], 'body_sha256': '0c16b7b82ae38b73eed6c81f9249d1ec485bab4401885e2f00f1c632769f55c8'},
]
for dependency in s01_dependency_extensions:
    variants=source_functions.get(dependency['name'],[])
    if dependency['name'] not in names or len(variants)!=1 or list(variants[0][0])!=dependency['identity'] or sha(variants[0][2])!=dependency['body_sha256']:
        fail('unqualified S01 stored-contract dependency: '+dependency['name'])
extension_names={item['name'] for item in s01_dependency_extensions}
extension_keys={tuple(item['identity']) for item in s01_dependency_extensions}
# One name has two reviewed definitions in 3ebb69f0: the one without argument and the one which takes the original. Any other overload is refused as before.
overloads={('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_projection_version_v1()'),
    ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_projection_version_v1(text)')} if collection12_schema else set()
if collection15_schema:
    # A source can be read with one ACK selected. A contract can be read with or without its tokens. Both issuer readers and both versions of each wrapper must match their pinned definitions and ACLs.
    overloads.update({
        ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text)'),
        ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text, uuid)'),
        ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)'),
        ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text, boolean)'),
        ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid)'),
        ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid, text)'),
    })
if not overloads<=function_keys or len(names)!=len(function_keys)-len(overloads)//2 or not extension_names<=names or not extension_keys<=function_keys:
    fail('current delivered guard call-closure identity changed')
# FUNCTION dump definitions include volatility, security mode, language, result and SET configuration. Explicit ACLs are selected by exact function identity; absent ACLs retain PostgreSQL defaults, verified through the live catalog.
def selected_function_acl(key):
    return key[1]=='ACL' and key[2].startswith('FUNCTION ') and key[0]+'.'+key[2][9:].split('(')[0] in names
function_acl_keys={key for key in expected if selected_function_acl(key)}
schemas={key[0] for key in function_keys}|{'gridex_customer_masterdata','gridex_ediel_header_negative_birth'}
schema_keys={('-',kind,('SCHEMA '+schema) if kind=='ACL' else schema) for schema in schemas for kind in ['SCHEMA','ACL']}
guard_relation_acl_keys={(schema,'ACL','TABLE '+table) for schema,kind,table in relation_keys if kind=='TABLE'}
selected=function_keys|set(relation_keys)|function_acl_keys|schema_keys|guard_relation_acl_keys


canonical_selection=[{'identity':list(key),'definition_sha256':sha(expected[key]) if key in expected else None}
  for key in sorted(selected)]
guard_catalog_sha256=(
    # Captures 52190356851 and 52193116194 keep 1223 identities. Only the body of gridex_ediel_readiness.attestation_state_v1 changes (20270120679085, form v2). Capture 52201621635 through 20270120679143 retains the same 1223 guard objects byte for byte.
    # Capture 52358759823 through 20270120679162 keeps all 1223 DB01 guard identities unchanged.
    '3e304cd23af852157fb448a813a3daee12925e98c1a2e4f002835d236494fa8e' if collection20_schema else
    'a69544283b5d8bea8e5c8aa1a520700b4d64ff4eda86ff223c5e06501ee9e93d' if collection19_schema else
    'fb2f9c7d454768ca582497b1ae7af9c555a6447d2ed2518a46ec04a59c6a1b57' if collection18_schema else
    '260c05017fe6d325a842519412b22a7d69ab57b93a725f42cf2be8ee2bdf23a6' if collection17_schema else
    'cdeb4d8fa25661edcdd3287d5d52b6a82699de9a15ac91cf0bbec9a1f0edb9fc' if collection16_schema else
    'bca50bcbf478230ac3d52738d680ca4c5ffdf1ab34519e7e9d9455b81b24f652' if sha(schema_source) in ('4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd') else
    # Historical guard notes for 2e273fc7, 46c086d9 and 256f9fae are in ediel-db01-native-source-basis.test.ts.
    '189b4206c09a5392aba8707f26f8cf271861a2f254de4d7699e96a8095990100' if collection15_schema else
    '3a6f43b1ff9dc01bdceea89144c6ddae392a84a00108fef7021ea256ad9b9d8d' if collection14_schema else
    'fd9657f652b369aebcdea866356c1d08f97311f394f6b34e4158d055c847d14d' if collection13_schema else
    # 3ebb69f0 guard history preserved in __tests__/ediel-db01-native-source-basis.test.ts.
    '70c4d9207bd333871f1d1cbd4ac102298ed77b54c514b92aa1f9dbd2238654c9' if collection12_schema else
    # ec059ee5 guard history preserved in __tests__/ediel-db01-native-source-basis.test.ts.
    '4d3b17cd3298b8e2a3db4e7a00dc642ed98a2725b6c712c3fef2398166abcf4e' if collection11_schema else
    # e21ac3ce has 423 functions and 953 identities. Nothing leaves the scope. New with their ACLs: reply_family_v1, reply_route_current_v1, reply_reference_matches_v1.
    # Changed: select_configured_reply_route_v2, create_scope_v2. A route which is not of the family EDIEL_ACK is still compared with exactly the condition both had before.
    'e82bfa15d3ef731261af14a9d320641705f17d621afed0fa827a09abc52cd051' if reply_routes_schema else
    # 1017ed72 has 420 functions and 947 identities. Nothing leaves the scope. New with their ACLs: declaration_at_v1, replaced_from_v1, stopped_from_v1, sent_basis_v1,
    # contract_copy_preparation_intact_v1 (owned by the retention owner), history_closed_locally_v1. Changed: thirteen bodies, listed in current_guard_replacements.
    '4916ead243cd85c89225181b2dbb2a38a26e367c4a2b7a1b4769c36c0089586b' if corrected_sources_schema else
    # 2c968466 has 414 functions and 935 identities. New with their ACLs: same_org_number_v1, own_party_v1, encoded_wire_view_v1, is_wrong_recipient_erasure_v1. Now in the scope: gridex_normalize_org_number (unchanged) with its ACL.
    # Changed: assert_ack_v1, require_current_scope_v1, selection_v1, ediel_is_qualified_retention_transition_v1. The retention owner, which owns and runs the last one, gets USAGE on schema gridex_unattributed_intake.
    '9674cc02c96216c7391efbf3ce23bb2bd599acbd3f0b8f925ad05353e2038790' if wrong_recipient_schema else
    # 86d9716a has 409 functions and 925 identities. New: registered_ground_v1, registered_point_direction_v1, original_may_be_sent_v1, registered_brp_v1, gridex_rescission_bars_v1, termination_blocks_v1, registered_source_v1,
    # source_basis_v1, header_tenant_basis_v1, supply_network_v1, registered_v1, other_original_v1, send_day_block_v1. Now in the scope: registry_snapshot_v1 (unchanged) and registry_basis_v1
    # with their ACLs, schemas gridex_brp_changes and gridex_brp_sources and the ACL of the latter. Changed: calendar_cutoff_v1, registry_basis_v1, receipt_v1, scope_v1, mandate_current_v1.
    # header_company_basis_v1 is no longer called by a guard; it stays pinned in the writer closure.
    '686fae22bf909eb12cec1045927d184ba8b794957d839b419dc2daefcc198071' if registered_basis_schema else
    # 1dffd96a adds five functions with their ACLs (893 identities) and changes six guard bodies. 20261227000000: committed_supply_receptions_v1; require_before_prodat_scope_v1, prodat_structural_response_v1,
    # ediel_require_prodat_bilateral_positive_source_v1, ediel_require_recorded_prodat_bilateral_ack_source_v1. 20261227800000: message_may_have_left_v1, termination_refused_v1, z13_covering_v1, z13_sites_covered_v1;
    # context_source_base_v1, require_original_source_current_v1.
    '2cd469d7b023f563abcf731dc4f38933fcb28951159059bd64c4e280b2d8ba47' if supply_reception_schema else
    # efefef38 adds one function and its ACL (883 identities) and changes seven guard bodies, each only by reading the source through z02_readable_wire_v1: gridex_ack_authority.wire_v1, prodat_outcomes_v1,
    # validate_before_registered_responses_v1, validate_prodat_planned_v1, duplicate_responses.require_wire_v1, inbound_context.derive_before_received_err_response_v1 and validate_prodat_responses_v1.
    'f0d0d169dc70769309489be152d3dc1e71c5c356d2dfcedc504814a2aba978b3' if z02_readable_schema else
    # ACK profile validity changes one selector body among the same 881 identities. Z04 pins UTC on one existing guard. Keep all 881 identities.
    '11e53c32ffbe53680c7c89caa19728c021bb706e3617825e2779429c53ca96a8' if sha(schema_source) in ('98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546') else
    # 3f59de29 changes one more guard body: selection_v1 selects a complete multi-message exchange only after the recorded decision for exactly those bytes (20261223340000).
    '1ad4e5b1cfc991a46a4f961d8cddfaace1c2c466bed6d367d802bc44d8de7662' if sha(schema_source) in ('3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb') else
    # c34f39df changes one guard body: assess_recovery_source_v1 holds a resend on every received CONTRL or APERAK answer.
    '122693569db59612d576da5694158fa8bf148dd6c6a5f342abd98ae521ef5bf5' if sha(schema_source)=='c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa' else
    'db0f575273e501c839e4374c1c5377d5dafb1bb511c056bc78bedfaf8ae5bee7' if sha(schema_source) in ('de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c') else
    # DB176 keeps the same 881 identities. Only the two guard bodies below change.
    'e8a5b51d921975af45376ee23b2570f8c57777b267af204f240d06b9cb2ed153' if sha(schema_source)=='9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78' else
    # 0d15cf19 (train #1362 head 85614098f) keeps the 881 guard identities and ACLs of 4e30d381; only three reviewed guard bodies change: duplicate_responses.require_wire_v1 (5139c5d38, SG3 per object),
    # switch_cancellations.context_v1 (20261213100000, Z03C) and evaluate_request_period_v1 (20261213100300, Z13). 8bbba44e (train #1362 head 2824d7af9) only drops one customer_protected_identities policy: same guard catalog.
    '5a4b73a78f660cb61d2c7b62b76ba6a4e9a9f2c8d9c44e1e23d4f297927f3636' if sha(schema_source) in ('0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f') else
    '553df54cc58260611c58ff1e7199adafa05aa71cd614f3965c97ea1541378007' if s1_identity_schema else
    'fc32ad745395d616c35e47c4d37abbac1abe2c46c65d59fae536bd2a6bf89c07' if price_series_inspection_schema else
    'd2274beac33b2aac06422cebd586966e8f6bef2913c6a68445784452ece8cd50' if utilts_missing_bgm_schema else
    'ba32059f081c2461c988d6c3c5d30451ffa29baa665bcb0b69b41fb631f412b8' if declaration_guard_schema else
    '0714eb147c780d42def94a9d2b9cea7de1d80e5009091e7a7c727f81e0c1c430')
if sha(json.dumps(canonical_selection,sort_keys=True,separators=(',',':')))!=guard_catalog_sha256:
    fail('current delivered guard identities, definitions or ACLs differ from the reviewed scope')

e66_dependency_keys=[('-', 'ACL', 'SCHEMA gridex_e66_intake'),
 ('-', 'ACL', 'SCHEMA gridex_e66_metering_stage'),
 ('-', 'ACL', 'SCHEMA gridex_e66_request_retry'),
 ('-', 'ACL', 'SCHEMA gridex_utilts_binding'),
 ('-', 'SCHEMA', 'gridex_e66_intake'),
 ('-', 'SCHEMA', 'gridex_e66_metering_stage'),
 ('-', 'SCHEMA', 'gridex_e66_request_retry'),
 ('-', 'SCHEMA', 'gridex_utilts_binding'),
 ('gridex_e66_intake', 'ACL', 'TABLE billing_calendar_receipts'),
 ('gridex_e66_intake', 'ACL', 'TABLE completions'),
 ('gridex_e66_intake', 'ACL', 'TABLE matched_request_basis'),
 ('gridex_e66_intake', 'ACL', 'TABLE qualified'),
 ('gridex_e66_intake', 'ACL', 'TABLE registration_rejections'),
 ('gridex_e66_intake', 'ACL', 'TABLE work'),
 ('gridex_e66_intake', 'ROW SECURITY', 'billing_calendar_receipts'),
 ('gridex_e66_intake', 'ROW SECURITY', 'completions'),
 ('gridex_e66_intake', 'ROW SECURITY', 'matched_request_basis'),
 ('gridex_e66_intake', 'ROW SECURITY', 'qualified'),
 ('gridex_e66_intake', 'ROW SECURITY', 'registration_rejections'),
 ('gridex_e66_intake', 'ROW SECURITY', 'work'),
 ('gridex_e66_intake', 'TABLE', 'billing_calendar_receipts'),
 ('gridex_e66_intake', 'TABLE', 'completions'),
 ('gridex_e66_intake', 'TABLE', 'matched_request_basis'),
 ('gridex_e66_intake', 'TABLE', 'qualified'),
 ('gridex_e66_intake', 'TABLE', 'registration_rejections'),
 ('gridex_e66_intake', 'TABLE', 'work'),
 ('gridex_e66_metering_stage', 'ACL', 'TABLE jobs'),
 ('gridex_e66_metering_stage', 'ROW SECURITY', 'jobs'),
 ('gridex_e66_metering_stage', 'TABLE', 'jobs'),
 ('gridex_e66_request_retry', 'ACL', 'TABLE commands'),
 ('gridex_e66_request_retry', 'ROW SECURITY', 'commands'),
 ('gridex_e66_request_retry', 'TABLE', 'commands'),
 ('gridex_utilts_binding', 'ACL', 'TABLE metering_application_receipts'),
 ('gridex_utilts_binding', 'ROW SECURITY', 'metering_application_receipts'),
 ('gridex_utilts_binding', 'TABLE', 'metering_application_receipts')]
def dependency_catalog_fingerprint(catalog):
    objects=[{'identity':list(key),'definition_sha256':sha(catalog[key]) if key in catalog else None}
      for key in e66_dependency_keys]
    return sha(json.dumps(objects,sort_keys=True,separators=(',',':')))
if dependency_catalog_fingerprint(expected)!=(
    # 46c086d9: the two reasons for a message or transaction number that the same sender has already used. 256f9fae: the new reason UTILTS_E66_UNKNOWN_METERING_POINT, and USAGE on gridex_utilts_binding for the retention owner.
    # Three additional reasons for an installation, product or period outside the assignment.
    # 2cc69f70: a rejected single series keeps its decision (rejection) and has its own reason.
    'ea1522b58d7b72c9b7ab36e23cfbd3e952854d64eacf6dd7128d89a1c18a52c4' if collection16_schema else
    'c3330bc7511214f1e6e56e9d41d58a5581cdd680705c0236fe839f36020a0d41' if collection15_schema else
    '03e58bab8ebc81626bacd12b8a5f6d05df0f0a791e83f21634e658951000b2c3' if collection14_schema else
    '9d45a84c1e6a2ddf653e3131670a22f3f425a512d89be3fb9886d31506a40360' if collection13_schema else
    'd361e2abad5336de57313ae7d082b48ace6501483598d10d9deccf0bef0378fc'):
    fail('current E66 target relation definitions or ACLs changed')
# The historical-upgrade replay never executes 20261203050200, so its two schema USAGE ACLs lack exactly the reviewed gridex_price_series_inspection_reader line.
# Accepted only for schemas 836f2d95, 800b91b2 and 4a4a4050 (identical guard blocks), only when the actual block equals the ROOT block minus that single line, and only at these pinned expected/actual digests.
price_series_reader_grant_absence={
    ('-','ACL','SCHEMA public'):('ff8ecdf3e60932bc672c7b55efcbdd62a17c60d40e66c64ebc8ebcade2974404',
      '1716959549342451bda2749a738c5c06ca8712709db623a81c0c74e9e27786b7','GRANT USAGE ON SCHEMA public TO gridex_price_series_inspection_reader;'),
    ('-','ACL','SCHEMA gridex_ediel_retention'):('7b6a97182c2b82536ce6f10e5175f8f27fe86fddcc0cd701b0914312d21b40fd',
      '4ee4fe5fb820df4a0c7f783bc8caf4f214635d4a1d287bef0748078f0ec84894','GRANT USAGE ON SCHEMA gridex_ediel_retention TO gridex_price_series_inspection_reader;')}
if collection17_schema:
    # One guard now lives in gridex_billing_source. The same migration (line 102) grants the same reader USAGE there, and the replay lacks exactly that line.
    price_series_reader_grant_absence[('-', 'ACL', 'SCHEMA gridex_billing_source')]=('7936f55b1c46fe9a11030d99043cd0ff2a60990293f56073ffbea9ac83dbfa2d',
      '459597542b9ec3d149a6d1e9825eb5b979dc21791fae8106b315c982ecc9d6c7','GRANT USAGE ON SCHEMA gridex_billing_source TO gridex_price_series_inspection_reader;')
def reviewed_price_series_reader_absence(key,actual):
    pin=price_series_reader_grant_absence.get(key)
    if not price_series_inspection_schema or pin is None or key not in expected or key not in actual:return False
    lines=expected[key].split('\n')
    return (sha(expected[key])==pin[0] and sha(actual[key])==pin[1] and lines.count(pin[2])==1
      and actual[key]=='\n'.join(line for line in lines if line!=pin[2]))
def logical_mismatches(actual):
    selected_with_actual=selected|{key for key in actual if selected_function_acl(key)}
    return [{'identity':key,'expected_sha256':sha(expected[key]) if key in expected else None,
      'actual_sha256':sha(actual[key]) if key in actual else None} for key in sorted(selected_with_actual)
      if actual.get(key)!=expected.get(key) and not reviewed_price_series_reader_absence(key,actual)]

def catalog_owners():
    query="""SELECT coalesce(json_agg(x ORDER BY x.kind,x.schema,x.identity),'[]'::json) FROM (
      SELECT 'FUNCTION' kind,n.nspname schema,p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' identity,
        r.rolname owner,p.proacl::text acl,p.prosecdef security_definer,p.proconfig settings
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
      WHERE n.nspname='public' OR n.nspname LIKE 'gridex\\_%' ESCAPE '\\' OR n.nspname='auth'
      UNION ALL SELECT 'RELATION',n.nspname,c.relname,r.rolname,c.relacl::text,NULL,NULL
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner
      WHERE n.nspname IN ('gridex_customer_masterdata','gridex_ediel_header_negative_birth') AND c.relkind IN ('r','p','v','m')
      UNION ALL SELECT 'SCHEMA',n.nspname,n.nspname,r.rolname,n.nspacl::text,NULL,NULL
      FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner
      WHERE n.nspname='public' OR n.nspname LIKE 'gridex\\_%' ESCAPE '\\'
    )x"""
    return json.loads(sql(query))
def role_graph():
    return json.loads(sql("""SELECT json_build_object('roles',(SELECT json_agg(x ORDER BY x.rolname) FROM
      (SELECT rolname,rolsuper,rolinherit,rolbypassrls FROM pg_roles)x),
      'memberships',(SELECT coalesce(json_agg(x ORDER BY x.role,x.member),'[]'::json) FROM
      (SELECT r.rolname role,m.rolname member,a.admin_option,a.inherit_option,a.set_option
       FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member)x))"""))
def auth_uid():
    return json.loads(sql("""SELECT json_build_object('definition',pg_get_functiondef(p.oid),'owner',r.rolname,
      'acl',p.proacl::text,'settings',p.proconfig,'security_definer',p.prosecdef)
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
      WHERE n.nspname='auth' AND p.proname='uid' AND p.pronargs=0"""))

def observe():
    # Execute the already-running sole BASE stack's own pg_dump binary so its server/client major matches. Authenticate the same database system ID; this starts no stack, capture workflow or shared artifact producer.
    config=(pathlib.Path(receipt['base_path'])/'supabase/config.toml').read_text()
    project=re.search(r'^project_id\s*=\s*"([\w-]+)"',config,re.M)
    if not project:fail('owned BASE project identity unavailable')
    container='supabase_db_'+project[1]
    info=json.loads(subprocess.check_output(['docker','inspect',container],text=True))[0]
    if not info['State']['Running']:fail('owned BASE database container not running')
    same=subprocess.check_output(['docker','exec',container,'psql','-U','postgres','-d','postgres','-X','-At','-c',
      'SELECT (pg_control_system()).system_identifier::text'],text=True).strip()
    if same!=sql('SELECT (pg_control_system()).system_identifier::text'):fail('bounded observer differs from native database')
    dump=subprocess.check_output(['docker','exec',container,'pg_dump','-U','postgres','-d','postgres','--schema-only','--no-owner','--no-tablespaces',
      *[arg for schema in sorted(schemas) for arg in ['--schema',schema]]]).decode('utf-8')
    return blocks(dump),{'container_id':info['Id'],'image_id':info['Image'],'system_identifier':same}

def apply_current_api_projection():
    # Closed canonical-source projection, not a copy of expected GEN catalog. Donors are already frozen in the complete ROOT Git inventory above.
    projection_source = {'installer_sha256': '3538078db307487258474914cb896a38ef75108f5d843daaffb08c5061d19e77', 'canonical_payload_sha256': 'd62aedb1be9327f0620405988ca4eb9ad4935e8190b5e968c893f02360f86c29', 'sealed_atomic_sha256': 'bb0bd0cedeabc3ba40872eae8cead8b6a8a9ff298c567baa324a1b4044045b04', 'namespace_operation_sha256': '050ab4b256c520184ee173bc8f208c52591ed0946eb2fa5f1490cca807c34825', 'donors': [{'path': 'supabase/migrations/20261014100221_ops_api_atomic_bb0b_source_part_01.sql', 'sha256': '7d8540a0b4fae2dab41cc294e68eeeb6f0734257b5141cbe503faa4e3227c82b'}, {'path': 'supabase/migrations/20261014100309_ops_api_atomic_bb0b_source_part_02.sql', 'sha256': '6f1873b8c02fbf1413ae31c60cd1b9227410ee2920e2ce3885bc4586334a7ca7'}, {'path': 'supabase/migrations/20261014103422_ops_api_atomic_bb0b_source_part_03.sql', 'sha256': '590688b3b9fb2840c67463c0c248f87bcdda040b7c05857c70628dfb50dbcc3e'}, {'path': 'supabase/migrations/20261014103511_ops_api_atomic_bb0b_source_part_04.sql', 'sha256': '8d404758eff1abed55cdc27ac0f6a00e9f23683f97168012c8e4d5e2e130ff6d'}, {'path': 'supabase/migrations/20261014103528_ops_api_atomic_bb0b_source_part_05.sql', 'sha256': 'da49e0772712f74944416f0df85ad1e7022c0afe8dc0875ae06868c90ab2e371'}, {'path': 'supabase/migrations/20261014103547_ops_api_atomic_bb0b_source_part_06.sql', 'sha256': '2c73e3cac05c7d647476d268ff776057daec2f814cd5fcb32e92f416ded90b6e'}, {'path': 'supabase/migrations/20261014103601_ops_api_atomic_bb0b_source_part_07.sql', 'sha256': '592cd947137f96e2f4fefba636dd0e021db246c5b4cad461577afd5c5048de80'}, {'path': 'supabase/migrations/20261014103617_ops_api_atomic_bb0b_source_part_08.sql', 'sha256': 'cc100a72907b38c308427caadba7961c947a59b248858e7ca363e1fda0ec52c6'}, {'path': 'supabase/migrations/20261014103636_ops_api_atomic_bb0b_source_part_09.sql', 'sha256': 'e920041cf6952f7add52108527d934efdc1ee17fecc6090aede8c22011bd920f'}, {'path': 'supabase/migrations/20261014103653_ops_api_atomic_bb0b_source_part_10.sql', 'sha256': '6f2801920a825ffc4d214e8cb507761e477cbe5b17227c98ab085035a45b585a'}, {'path': 'supabase/migrations/20261014103707_ops_api_atomic_bb0b_source_part_11.sql', 'sha256': '37cc15e5dfb1490c022d31585f9f07dea2fbe0dd6bfeee6339e91f83b0d8947f'}, {'path': 'supabase/migrations/20261014103745_ops_api_atomic_bb0b_source_part_12.sql', 'sha256': '76d5bcfa6a2ef3957b5cf7d2b0fef7c75992f03f7ee97f304fe2227b1fdd444f'}, {'path': 'supabase/migrations/20261013095628_ops_api_current_context_permission_denies.sql', 'sha256': 'c0b42937d124b8a50e77e2d773a4a9ce03062a24eff3abb6d93eb49b0affc418'}, {'path': 'supabase/migrations/20260924003724_company_direct_permission_scope_repair.sql', 'sha256': '12f64cbba929a88e2d0b057c2e75c8a945faf4830d13b87844de2a1cf21c8a2e'}, {'path': 'supabase/bootstrap/20261015_ops_atomic_bb0b_preflight_diagnostic_replay_adapter.sql', 'sha256': '6c139e8f94e86de4409e0097078f56d839cdd824fc3f6f7858549699ed7d87e8'}], 'source_effects': 'five published canonical function bodies (resolver STABLE→VOLATILE) and five exact private postgres grants', 'scope': 'closed existing current-reader projection; not full atomic installation or ROOT database parity'}
    for donor in projection_source['donors']:
        actual = receipt['root_source']['blobs'].get(donor['path'])
        if not actual or actual['mode'] != '100644' or actual['sha256'] != donor['sha256']:
            fail('closed API projection canonical donor differs from frozen ROOT: '+donor['path'])
    projection_sql = r"""BEGIN;
SET LOCAL search_path=pg_catalog;
DO $db01_api_projection$
DECLARE
 specs constant jsonb := $db01_specs$[{"signature":"gridex_ediel_common_header.assert_ack_v1(public.ediel_messages,jsonb)","metadata":{"namespace":"gridex_ediel_common_header","owner":"postgres","language":"plpgsql","argtypes":["public.ediel_messages","jsonb"],"return_type":"void","proargnames":["m","e"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"2b993fc9d97e6075ad702b6cc7054b65","sha256":"3a7f87953d6979c8c8aafbbdeec6a070ce9f73780e18f11e1c0f01f24bfa19a3","bytes":4710,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after":{"md5":"9839bf48ebaac650a60f83d947e5d9fd","sha256":"3011d6305e64d9cdcca3086a3f0df7279693b1f7246b72976faaf7c1ed7a0fd5","bytes":5902,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after_body":"\nDECLARE tokens jsonb;wire jsonb;source public.ediel_messages%rowtype;u jsonb;g jsonb;ftx jsonb;unb jsonb;unh jsonb;bgm jsonb;\nBEGIN\n IF e->>'assignedNegativeBirthReceiptId' IS NOT NULL THEN SELECT parent.* INTO STRICT source FROM public.ediel_messages parent WHERE parent.id=m.related_message_id AND parent.direction='inbound' AND parent.environment=m.environment AND (parent.company_id=m.company_id OR parent.company_id IS NULL) AND EXISTS(\n   SELECT FROM gridex_ediel_technical_ack.sources receipt WHERE receipt.source_message_id=parent.id AND receipt.company_id=m.company_id\n    AND receipt.environment=parent.environment AND receipt.status='ready' AND receipt.source_received_at IS NOT DISTINCT FROM parent.message_received_at\n    AND receipt.payload_sha256=encode(sha256(convert_to(parent.raw_payload,'UTF8')),'hex')) FOR SHARE; PERFORM gridex_ediel_header_negative_birth.assert_ack_v1(m,e);RETURN;END IF;\n IF m.company_id::text IS DISTINCT FROM e->>'companyId' OR m.environment IS DISTINCT FROM e->>'environment' OR m.related_message_id::text IS DISTINCT FROM e->>'sourceMessageId' OR m.direction IS DISTINCT FROM 'outbound' OR m.message_family IS DISTINCT FROM 'APERAK' OR m.message_code IS DISTINCT FROM 'APERAK'\n  OR m.canonical_rule_pack_id IS NOT NULL OR m.rule_profile_version_id IS NOT NULL OR m.rule_profile_key IS NOT NULL OR m.rule_profile_version IS NOT NULL OR m.rule_pack_checksum IS NOT NULL OR coalesce(m.rule_pack_snapshot,'{}')<>'{}' THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);wire:=gridex_ack_authority.wire_v1(m.raw_payload);\n IF wire IS NULL OR wire->>'family'<>'APERAK' OR wire->>'function' IS DISTINCT FROM '27' OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='ERC')<>1 OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='FTX')<>1 THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n SELECT t->'elements' INTO unb FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNB';SELECT t->'elements' INTO unh FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH';SELECT t->'elements' INTO bgm FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM';\n SELECT t->'elements' INTO g FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='ERC';SELECT t->'elements' INTO ftx FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='FTX';\n SELECT parent.* INTO STRICT source FROM public.ediel_messages parent WHERE parent.id=m.related_message_id AND parent.direction='inbound' AND parent.environment=m.environment AND (parent.company_id=m.company_id OR parent.company_id IS NULL) AND EXISTS(\n   SELECT FROM gridex_ediel_technical_ack.sources receipt WHERE receipt.source_message_id=parent.id AND receipt.company_id=m.company_id\n    AND receipt.environment=parent.environment AND receipt.status='ready' AND receipt.source_received_at IS NOT DISTINCT FROM parent.message_received_at\n    AND receipt.payload_sha256=encode(sha256(convert_to(parent.raw_payload,'UTF8')),'hex')) FOR SHARE;u:=gridex_ediel_technical_ack.envelope(source.raw_payload);\n IF unh->2 IS DISTINCT FROM e#>'{familyEdition,sourceProjection,catalog,ackConstraints,technicalProfile}' OR unb->2 IS DISTINCT FROM u->'receiver' OR unb->3 IS DISTINCT FROM u->'sender' OR coalesce(unb#>>'{7,0}','') IS DISTINCT FROM u->>'applicationReference' OR coalesce(unb#>>'{11,0}','') IS DISTINCT FROM u->>'testIndicator'\n  OR g->1 IS DISTINCT FROM jsonb_build_array(e#>>'{field202,ercCode}','','260') OR ftx->1 IS DISTINCT FROM '[\"AAO\"]'::jsonb OR ftx->3 IS DISTINCT FROM '[\"202\",\"\",\"260\"]'::jsonb OR ftx->4 IS DISTINCT FROM jsonb_build_array(e#>>'{field202,text}') OR length(ftx#>>'{4,0}')>(e#>>'{familyEdition,sourceProjection,catalog,ackConstraints,textMax}')::integer\n  OR wire->>'legalSender' IS DISTINCT FROM e#>>'{identities,legalReceiver,id}' OR wire->>'legalReceiver' IS DISTINCT FROM e#>>'{identities,legalSender,id}' THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n -- Full legal qualifiers/country and known original document reference stay\n -- tied to the actual physical own header, not merely matching public IDs.\n IF EXISTS(SELECT FROM unnest(ARRAY['FR','DO'])role WHERE (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'=role)<>1) THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n IF NOT EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='FR' AND t#>'{elements,2}'=e#>'{identities,legalReceiver,identityComponents}' AND t#>>'{elements,9,0}'=e#>>'{identities,legalReceiver,country}')\n  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='NAD' AND t#>>'{elements,1,0}'='DO' AND t#>'{elements,2}'=e#>'{identities,legalSender,identityComponents}' AND t#>>'{elements,9,0}'=e#>>'{identities,legalSender,country}') THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n IF jsonb_array_length(ftx)>5 OR coalesce(ftx->2,'[]') NOT IN('[]'::jsonb,'[\"\"]'::jsonb) OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='DTM' AND t#>>'{elements,1,0}'=e#>>'{familyEdition,sourceProjection,catalog,commonAckConstraints,documentDate,qualifier}' AND t#>>'{elements,1,2}'=e#>>'{familyEdition,sourceProjection,catalog,commonAckConstraints,documentDate,format}' AND t#>>'{elements,1,1}'~'^[0-9]{12}$')<>1\n  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag' IN('IDE','LIN','UCI','UCM'))\n  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}' NOT IN('ACW')) THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\n IF NOT coalesce(gridex_ack_authority.source_match_v1(wire,gridex_ack_authority.wire_v1(source.raw_payload)),false) THEN RAISE EXCEPTION 'ediel_common_header_negative_scope_invalid';END IF;\nEND","allowed_changes":["prosrc"],"origin":"published sealed atomic component5 exact spec"},{"signature":"gridex_ediel_common_header.witness_before_route_v1(public.ediel_messages)","metadata":{"namespace":"gridex_ediel_common_header","owner":"postgres","language":"plpgsql","argtypes":["public.ediel_messages"],"return_type":"gridex_ediel_common_header.negative_witnesses","proargnames":["m"],"pronargs":1,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"4e72a7e098314cfe1f99ae4df1a2929f","sha256":"91d920e8c89ff84bad5825fbebe855b8353484cf444e02cbd8b98b68992d4814","bytes":653,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after":{"md5":"7e78d461d26b8bf73cb5adb36c1136af","sha256":"1322d4eaeb882e179161aa2d8ac059f8b25ad4f74d725d7c56130624d4c1fbbe","bytes":828,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after_body":"\nDECLARE w gridex_ediel_common_header.negative_witnesses%rowtype;BEGIN\n SELECT * INTO w FROM gridex_ediel_common_header.negative_witnesses WHERE id=(m.execution_context_snapshot->>'prodatCommonHeaderNegativeWitnessId')::uuid AND company_id=m.company_id AND environment=m.environment AND source_message_id=m.related_message_id AND payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') FOR SHARE;\n IF w.id IS NULL OR w.company_id IS DISTINCT FROM m.company_id OR w.environment IS DISTINCT FROM m.environment OR w.source_message_id IS DISTINCT FROM m.related_message_id OR w.payload_sha256 IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'ediel_common_header_negative_witness_required';END IF;\n PERFORM gridex_ediel_common_header.assert_ack_v1(m,w.evidence);RETURN w;END","allowed_changes":["prosrc"],"origin":"published sealed atomic component5 exact spec"},{"signature":"gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)","metadata":{"namespace":"gridex_ediel_technical_ack","owner":"postgres","language":"plpgsql","argtypes":["public.ediel_messages"],"return_type":"jsonb","proargnames":["m"],"pronargs":1,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"b313d8f1bfac2b9cc5d88c7005401cb1","sha256":"464abc12a297a8c6e6cd682499e1750f36f993b50abd1a97e311de5fb027551f","bytes":5381,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after":{"md5":"ead3811c6130b4f08cee04e9dd69ffad","sha256":"93708f9ab5dccc2d798717fe0654bfedbcf62d602516cb17a91f0f01c2478ed1","bytes":5905,"volatility":"v","raw_acl":"{postgres=X/postgres}"},"after_body":"\nDECLARE source public.ediel_messages%rowtype;evidence jsonb;u jsonb;uci jsonb;tokens jsonb;expected text;header jsonb;trailer jsonb;interchange_trailer jsonb;message_count integer;\nBEGIN\n IF EXISTS(SELECT FROM public.ediel_messages own WHERE own.id=m.id AND own.company_id=m.company_id AND own.environment=m.environment AND own.direction='outbound' AND own.message_family='CONTRL' AND own.raw_payload=m.raw_payload) THEN\n  m.related_message_id:=gridex_ediel_technical_ack.retained_source_v1(m,true);\n  IF m.related_message_id IS NULL THEN RAISE EXCEPTION 'ediel_historical_technical_ack_private_chain_unavailable';END IF;\n END IF;\n IF m.direction IS DISTINCT FROM 'outbound' OR m.message_family IS DISTINCT FROM 'CONTRL' OR m.related_message_id IS NULL THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n SELECT parent.* INTO source FROM public.ediel_messages parent WHERE parent.id=m.related_message_id AND parent.direction='inbound' AND parent.environment=m.environment AND (parent.company_id=m.company_id OR parent.company_id IS NULL) AND EXISTS(\n   SELECT FROM gridex_ediel_technical_ack.sources receipt WHERE receipt.source_message_id=parent.id AND receipt.company_id=m.company_id\n    AND receipt.environment=parent.environment AND receipt.status='ready' AND receipt.source_received_at IS NOT DISTINCT FROM parent.message_received_at\n    AND receipt.payload_sha256=encode(sha256(convert_to(parent.raw_payload,'UTF8')),'hex')) FOR SHARE;\n evidence:=gridex_ediel_technical_ack.require_source_v1(m.company_id,source.id);\n PERFORM gridex_ediel_technical_ack.require_current_endpoint_v1(evidence);\n IF m.environment IS DISTINCT FROM evidence->>'environment' THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);\n IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNB')<>1 OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI')<>1\n  OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH' AND x#>>'{elements,2,0}'='CONTRL' AND x#>>'{elements,2,1}'='2' AND x#>>'{elements,2,2}'='2' AND x#>>'{elements,2,3}'='UN')<>1 THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n IF (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH')<>1 OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNT')<>1 OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNZ')<>1 THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n SELECT x->'elements' INTO header FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';\n SELECT x->'elements' INTO trailer FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNT';\n SELECT x->'elements' INTO interchange_trailer FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNZ';\n SELECT count(*) INTO message_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag' NOT IN('UNA','UNB','UNZ');\n SELECT x->'elements' INTO u FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNB';\n SELECT x->'elements' INTO uci FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI';\n IF nullif(header#>>'{1,0}','') IS NULL OR trailer#>>'{2,0}' IS DISTINCT FROM header#>>'{1,0}' OR trailer#>>'{1,0}' IS DISTINCT FROM message_count::text\n  OR interchange_trailer#>>'{1,0}' IS DISTINCT FROM '1' OR interchange_trailer#>>'{2,0}' IS DISTINCT FROM u#>>'{5,0}' THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n expected:=CASE WHEN evidence->>'syntaxDecision'='accepted' THEN '1' ELSE '4' END;\n IF u->2 IS DISTINCT FROM evidence#>'{originalUNB,receiver}' OR u->3 IS DISTINCT FROM evidence#>'{originalUNB,sender}'\n  OR coalesce(u#>>'{7,0}','') IS DISTINCT FROM evidence#>>'{originalUNB,applicationReference}' OR coalesce(u#>>'{11,0}','') IS DISTINCT FROM evidence#>>'{originalUNB,testIndicator}'\n  OR uci#>>'{1,0}' IS DISTINCT FROM evidence#>>'{originalUNB,uciReference}' OR uci->2 IS DISTINCT FROM evidence#>'{originalUNB,sender}' OR uci->3 IS DISTINCT FROM evidence#>'{originalUNB,receiver}' OR uci#>>'{4,0}' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n -- Source-prescribed first14 projection must still identify one original wire\n -- globally, including preserved rows predating this prospective ledger.\n IF (SELECT count(*) FROM (SELECT o.* FROM public.ediel_messages o WHERE o.direction='inbound'\n   AND (coalesce(evidence#>>'{originalUNB,uciReference}','') !~ '^[A-Za-z0-9]+$'\n   OR (left(o.raw_payload,3)='UNA' AND (substring(o.raw_payload,5,1)<>'+' OR substring(o.raw_payload,7,1)<>'?' OR substring(o.raw_payload,9,1)<>''''))\n   OR CASE WHEN char_length(evidence#>>'{originalUNB,uciReference}')=14\n    THEN strpos(translate(o.raw_payload,E'?\\r\\n',''),'+'||(evidence#>>'{originalUNB,uciReference}'))>0\n    ELSE strpos(translate(o.raw_payload,E'?\\r\\n',''),'+'||(evidence#>>'{originalUNB,uciReference}')||'+')>0\n     OR strpos(translate(o.raw_payload,E'?\\r\\n',''),'+'||(evidence#>>'{originalUNB,uciReference}')||'''')>0 END) OFFSET 0) old\n  CROSS JOIN LATERAL(SELECT gridex_ediel_technical_ack.envelope(old.raw_payload)e)p\n  WHERE old.direction='inbound' AND p.e IS NOT NULL AND p.e->>'environment'=m.environment AND p.e->'sender'=evidence#>'{originalUNB,sender}' AND p.e->'receiver'=evidence#>'{originalUNB,receiver}' AND p.e->>'applicationReference'=evidence#>>'{originalUNB,applicationReference}' AND p.e->>'uciReference'=evidence#>>'{originalUNB,uciReference}')<>1 THEN RAISE EXCEPTION 'ediel_technical_ack_original_ambiguous';END IF;\n IF EXISTS(SELECT FROM jsonb_array_elements(tokens)cm WHERE cm->>'tag'='UCM' AND NOT EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(source.raw_payload))h WHERE h->>'tag'='UNH' AND h#>>'{elements,1,0}'=cm#>>'{elements,1,0}')) THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n RETURN evidence;\nEND ","allowed_changes":["prosrc"],"origin":"published sealed atomic component5 exact spec"},{"signature":"gridex_ediel_technical_ack.require_source_v1(uuid,uuid)","metadata":{"namespace":"gridex_ediel_technical_ack","owner":"postgres","language":"plpgsql","argtypes":["uuid","uuid"],"return_type":"jsonb","proargnames":["p_company_id","p_message_id"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"443b01f2ef477d51b1e2d32e0dbd9700","sha256":"464fe808bf9c5d3e651c00f4734f26fb4a5f748733d0e29dadd40b63a9c27147","bytes":1066,"volatility":"v","raw_acl":"{postgres=X/postgres,service_role=X/postgres}"},"after":{"md5":"4ccde8d88b210640bccf40815b3babf9","sha256":"c9f3c176f38e9c02c3e8a66ba25f08edb621c6ec1eedb50af9ee0f64216babc4","bytes":1553,"volatility":"v","raw_acl":"{postgres=X/postgres,service_role=X/postgres}"},"after_body":"\nDECLARE m public.ediel_messages%rowtype;b gridex_ediel_technical_ack.sources%rowtype;r gridex_ediel_technical_ack.replies%rowtype;\nBEGIN\n SELECT parent.* INTO m FROM public.ediel_messages parent WHERE parent.id=p_message_id AND parent.direction='inbound' AND (parent.company_id=p_company_id OR parent.company_id IS NULL) AND EXISTS(\n   SELECT FROM gridex_ediel_technical_ack.sources receipt WHERE receipt.source_message_id=parent.id AND receipt.company_id=p_company_id\n    AND receipt.environment=parent.environment AND receipt.status='ready' AND receipt.source_received_at IS NOT DISTINCT FROM parent.message_received_at\n    AND receipt.payload_sha256=encode(sha256(convert_to(parent.raw_payload,'UTF8')),'hex')) FOR SHARE;\n SELECT * INTO b FROM gridex_ediel_technical_ack.sources WHERE source_message_id=m.id;\n SELECT * INTO r FROM gridex_ediel_technical_ack.replies WHERE source_message_id=m.id;\n IF m.id IS NULL OR b.source_message_id IS NULL OR r.source_message_id IS NULL THEN RAISE EXCEPTION 'ediel_historical_technical_ack_basis_unavailable';END IF;\n IF b.status<>'ready' OR b.company_id IS DISTINCT FROM p_company_id OR (m.company_id IS NOT NULL AND m.company_id IS DISTINCT FROM b.company_id) OR b.environment IS DISTINCT FROM m.environment\n  OR b.source_received_at IS DISTINCT FROM m.message_received_at OR b.payload_sha256 IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') OR r.payload_sha256 IS DISTINCT FROM b.payload_sha256 THEN RAISE EXCEPTION 'ediel_technical_ack_basis_required';END IF;\n RETURN r.evidence;\nEND ","allowed_changes":["prosrc"],"origin":"published sealed atomic component5 exact spec"},{"signature":"public.gridex_get_user_permissions_in_company(uuid,uuid)","metadata":{"namespace":"public","owner":"postgres","language":"sql","argtypes":["uuid","uuid"],"return_type":"text[]","proargnames":["p_user_id","p_company_id"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=public, auth, pg_temp"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"cbd5976b0516a7aef697f297d0bd0e49","sha256":"85b3e4cb05dcc64ae992805a2cd3037fc9fe5e64ad14c13cdaf18cd9c33c662f","bytes":2849,"volatility":"s","raw_acl":"{postgres=X/postgres,service_role=X/postgres}"},"after":{"md5":"cd48d5a1fc77db9fc4cfb62b58e5ad5c","sha256":"be9b78fbf84873d921ece29a866a47189f72a7e0852e4a3ed09e51e5db9d3476","bytes":4041,"volatility":"v","raw_acl":"{postgres=X/postgres,service_role=X/postgres}"},"after_body":"\n  with role_based as (\n    select distinct coalesce(p.key, p.name) as permission_name\n    from public.user_roles ur\n    join public.roles r on r.id = ur.role_id and coalesce(r.is_active, true)\n    join public.role_permissions rp on rp.role_id = r.id and coalesce(rp.effect, 'allow') = 'allow'\n    join public.permissions p on p.id = rp.permission_id\n    where ur.user_id = p_user_id\n      and coalesce(ur.is_active, true)\n      and coalesce(ur.status, 'active') = 'active'\n      and (\n        -- platform roles apply everywhere; company roles only in their own company,\n        -- and only while the membership backing them is active\n        (\n          ur.company_id is null\n          and public.gridex_normalize_platform_role(coalesce(r.key, r.name))\n            in ('super_admin', 'platform_admin')\n        )\n        or (\n          p_company_id is not null\n          and ur.company_id = p_company_id\n          and exists (\n            select 1 from public.company_memberships m\n            where m.user_id = p_user_id\n              and m.company_id = ur.company_id\n              and m.status = 'active'\n              and coalesce(m.is_active, true)\n          )\n        )\n      )\n      and coalesce(p.key, p.name) is not null\n  ),\n  direct_permissions as (\n    select distinct coalesce(p.key, p.name) as permission_name\n    from public.user_permissions up\n    join public.permissions p on p.id = up.permission_id\n    where up.user_id = p_user_id and coalesce(p.key, p.name) is not null\n      and coalesce(up.status, 'active') = 'active'\n      and coalesce(up.is_active, true)\n      and coalesce(up.effect, 'allow') = 'allow'\n      and (\n        -- Preserve legacy global direct grants. Company-bound grants need the\n        -- same selected-company membership as the unchanged role branch.\n        up.company_id is null\n        or (\n          p_company_id is not null\n          and up.company_id = p_company_id\n          and exists (\n            select 1 from public.company_memberships m\n            where m.user_id = p_user_id\n              and m.company_id = up.company_id\n              and m.status = 'active'\n              and coalesce(m.is_active, true)\n          )\n        )\n      )\n  ),\n  explicit_platform_admin_fallback as (\n    select 'admin.access'::text as permission_name\n    where exists (\n      select 1 from public.admin_users au\n      where au.user_id = p_user_id\n        and coalesce(au.is_active, true)\n        and public.gridex_normalize_platform_role(au.role) in ('super_admin', 'platform_admin')\n    )\n  )\n  select coalesce(array_agg(distinct permission_name order by permission_name), '{}'::text[])\n  from (\n    select permission_name from role_based\n    union select permission_name from direct_permissions\n    union select permission_name from explicit_platform_admin_fallback\n  ) q\n  where permission_name is not null\n    and exists(\n      select 1 from auth.users u join public.user_profiles profile on profile.id=u.id\n      where u.id=p_user_id and u.deleted_at is null\n        and (u.banned_until is null or u.banned_until<=clock_timestamp())\n        and u.email_confirmed_at is not null and profile.user_status='active'\n    )\n    and exists(select 1 from public.permissions catalog where catalog.key=permission_name and catalog.is_active)\n    and not exists(\n      select 1 from public.user_permissions d left join public.permissions deny_catalog on deny_catalog.id=d.permission_id\n      where d.user_id=p_user_id and (d.company_id is null or d.company_id=p_company_id)\n        and d.is_active and d.status='active' and d.effect='deny'\n        and coalesce(nullif(d.permission_key,''),deny_catalog.key)=permission_name\n    ) and not exists(\n      select 1 from public.user_permission_overrides d\n      where d.user_id=p_user_id and (d.company_id is null or d.company_id=p_company_id)\n        and d.is_active and d.effect='deny' and d.permission_key=permission_name\n        and (d.valid_from is null or d.valid_from<=clock_timestamp())\n        and (d.valid_to is null or clock_timestamp()<d.valid_to)\n    );\n","allowed_changes":["prosrc","provolatile"],"origin":"published20261013095628 config target and deliberate volatility transition"},{"signature":"gridex_ediel_retention.classification_copy_source_current_v1(uuid,uuid)","metadata":{"namespace":"gridex_ediel_retention","owner":"gridex_ediel_retention_owner","language":"plpgsql","argtypes":["uuid","uuid"],"return_type":"boolean","proargnames":["c","mid"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"f1feb7367a6440ed93a354f11bc80e3f","sha256":"1a261b438d35f88b8f84119e0224788efe796bf0a13cf9aa99e590ce9bedde81","bytes":553,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner}"},"after":{"md5":"f1feb7367a6440ed93a354f11bc80e3f","sha256":"1a261b438d35f88b8f84119e0224788efe796bf0a13cf9aa99e590ce9bedde81","bytes":553,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner,postgres=X/gridex_ediel_retention_owner}"},"allowed_changes":["proacl"],"origin":"published adapter source23 before/after exact EXECUTE4 projection"},{"signature":"gridex_ediel_retention.contract_copy_preparation_current_v1(uuid,uuid)","metadata":{"namespace":"gridex_ediel_retention","owner":"gridex_ediel_retention_owner","language":"plpgsql","argtypes":["uuid","uuid"],"return_type":"boolean","proargnames":["c","target"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"5d9d19764921de8004ec7d6e95aaf616","sha256":"9c3b8a8199c62fe95ae6cff6b1f40ff8f872b0317cdae62f8f22729a0e2c4b5e","bytes":1116,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner}"},"after":{"md5":"5d9d19764921de8004ec7d6e95aaf616","sha256":"9c3b8a8199c62fe95ae6cff6b1f40ff8f872b0317cdae62f8f22729a0e2c4b5e","bytes":1116,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner,postgres=X/gridex_ediel_retention_owner}"},"allowed_changes":["proacl"],"origin":"published adapter source23 before/after exact EXECUTE4 projection"},{"signature":"gridex_ediel_retention.contract_copy_source_current_v1(uuid,text,text,uuid)","metadata":{"namespace":"gridex_ediel_retention","owner":"gridex_ediel_retention_owner","language":"plpgsql","argtypes":["uuid","text","text","uuid"],"return_type":"boolean","proargnames":["c","ns","tab","target"],"pronargs":4,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"c8d1f5f6f05d4bd3a4f5bff85c7789b8","sha256":"8861714d97719b1fb99e1b263ffc6ded8bb42ef3f496e0beb71b26c1a981acd2","bytes":598,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner}"},"after":{"md5":"c8d1f5f6f05d4bd3a4f5bff85c7789b8","sha256":"8861714d97719b1fb99e1b263ffc6ded8bb42ef3f496e0beb71b26c1a981acd2","bytes":598,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner,postgres=X/gridex_ediel_retention_owner}"},"allowed_changes":["proacl"],"origin":"published adapter source23 before/after exact EXECUTE4 projection"},{"signature":"gridex_ediel_retention.protected_copy_current_v1(uuid,uuid)","metadata":{"namespace":"gridex_ediel_retention","owner":"gridex_ediel_retention_owner","language":"plpgsql","argtypes":["uuid","uuid"],"return_type":"boolean","proargnames":["c","target"],"pronargs":2,"proallargtypes":null,"proargmodes":null,"pronargdefaults":0,"defaults":null,"prosecdef":true,"proisstrict":false,"proleakproof":false,"proparallel":"u","prokind":"f","proretset":false,"proconfig":["search_path=pg_catalog"],"procost":100,"prorows":0,"provariadic":0,"prosupport":0,"protrftypes":null,"probin":null,"prosqlbody":null},"before":{"md5":"d260458b47e305c827f1b2ac5905dd48","sha256":"8c55d895425d3c0371f91038f2c7b86df82fe3425289a10d94c817eff7a4e1a5","bytes":190,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner}"},"after":{"md5":"d260458b47e305c827f1b2ac5905dd48","sha256":"8c55d895425d3c0371f91038f2c7b86df82fe3425289a10d94c817eff7a4e1a5","bytes":190,"volatility":"v","raw_acl":"{gridex_ediel_retention_owner=X/gridex_ediel_retention_owner,postgres=X/gridex_ediel_retention_owner}"},"allowed_changes":["proacl"],"origin":"published adapter source23 before/after exact EXECUTE4 projection"}]$db01_specs$::jsonb;
 item jsonb; p pg_proc%rowtype; live jsonb; target oid; before_ok boolean:=true; after_ok boolean:=true;
 mode text; ns pg_namespace%rowtype; owner_role oid:=to_regrole('gridex_ediel_retention_owner');
 roles_before jsonb; members_before jsonb; namespaces_before jsonb; functions_before jsonb:='{}'::jsonb;
 definition text; suffix text; actual_acl text; expected_namespace_acl aclitem[];
BEGIN
 IF current_user IS DISTINCT FROM 'postgres' OR session_user IS DISTINCT FROM 'postgres' OR owner_role IS NULL
  OR NOT EXISTS(SELECT FROM pg_roles WHERE oid=owner_role AND NOT rolcanlogin AND NOT rolsuper AND NOT rolinherit AND rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication)
  OR EXISTS(SELECT FROM pg_roles app WHERE app.rolname IN('anon','authenticated','service_role','authenticator') AND pg_has_role(app.oid,owner_role,'MEMBER')) THEN
  RAISE EXCEPTION 'db01_api_projection_actor_or_owner_required';END IF;
 SELECT * INTO STRICT ns FROM pg_namespace WHERE nspname='gridex_ediel_retention';
 IF ns.nspowner IS DISTINCT FROM owner_role THEN RAISE EXCEPTION 'db01_api_projection_namespace_owner_unknown';END IF;
 -- Source-default raw ACL is not claimed as observed by the historical artifact.
 -- Only NULL/default-owner UC or the exact canonical postgres-USAGE target qualify.
 before_ok:=coalesce(ns.nspacl,acldefault('n',owner_role))=ARRAY['gridex_ediel_retention_owner=UC/gridex_ediel_retention_owner']::aclitem[];
 expected_namespace_acl:=ARRAY['gridex_ediel_retention_owner=UC/gridex_ediel_retention_owner','postgres=U/gridex_ediel_retention_owner']::aclitem[];
 after_ok:=ns.nspacl=expected_namespace_acl;
 SELECT jsonb_agg(to_jsonb(r) ORDER BY r.oid) INTO roles_before FROM pg_roles r;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.oid),'[]'::jsonb) INTO members_before FROM pg_auth_members r;
 SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) INTO namespaces_before FROM pg_namespace n;
 FOR item IN SELECT value FROM jsonb_array_elements(specs) LOOP
  target:=to_regprocedure(item->>'signature');
  IF target IS NULL THEN RAISE EXCEPTION 'db01_api_projection_function_missing: %',item->>'signature';END IF;
  SELECT * INTO STRICT p FROM pg_proc WHERE oid=target;
  SELECT jsonb_build_object('namespace',n.nspname,'owner',pg_get_userbyid(p.proowner),'language',l.lanname,
   'argtypes',(SELECT jsonb_agg(t::regtype::text ORDER BY ordinal) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY a(t,ordinal)),
   'return_type',p.prorettype::regtype::text,'proargnames',p.proargnames,'pronargs',p.pronargs,'proallargtypes',p.proallargtypes,
   'proargmodes',p.proargmodes,'pronargdefaults',p.pronargdefaults,'defaults',pg_get_expr(p.proargdefaults,0),
   'prosecdef',p.prosecdef,'proisstrict',p.proisstrict,'proleakproof',p.proleakproof,'proparallel',p.proparallel,
   'prokind',p.prokind,'proretset',p.proretset,'proconfig',p.proconfig,'procost',p.procost,'prorows',p.prorows,
   'provariadic',p.provariadic::integer,'prosupport',p.prosupport::oid::integer,'protrftypes',p.protrftypes,'probin',p.probin,'prosqlbody',p.prosqlbody)
   INTO live FROM pg_namespace n,pg_language l WHERE n.oid=p.pronamespace AND l.oid=p.prolang;
  IF live IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'db01_api_projection_full_metadata_unknown: %',item->>'signature';END IF;
  live:=jsonb_build_object('md5',md5(p.prosrc),'sha256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),
   'bytes',octet_length(convert_to(p.prosrc,'UTF8')),'volatility',p.provolatile,'raw_acl',p.proacl::text);
  before_ok:=before_ok AND live=item->'before';after_ok:=after_ok AND live=item->'after';
  functions_before:=functions_before||jsonb_build_object(item->>'signature',to_jsonb(p));
 END LOOP;
 IF before_ok IS TRUE THEN mode:='before';ELSIF after_ok IS TRUE THEN mode:='after';
 ELSE RAISE EXCEPTION 'db01_api_projection_complete_source_profile_required';END IF;
 IF mode='before' THEN
  FOR item IN SELECT value FROM jsonb_array_elements(specs) WHERE value ? 'after_body' LOOP
   target:=to_regprocedure(item->>'signature');SELECT * INTO STRICT p FROM pg_proc WHERE oid=target;
   definition:=pg_get_functiondef(target);
   IF (length(definition)-length(replace(definition,p.prosrc,'')))/length(p.prosrc)<>1
    OR md5(item->>'after_body') IS DISTINCT FROM item#>>'{after,md5}'
    OR encode(sha256(convert_to(item->>'after_body','UTF8')),'hex') IS DISTINCT FROM item#>>'{after,sha256}'
    OR octet_length(convert_to(item->>'after_body','UTF8')) IS DISTINCT FROM (item#>>'{after,bytes}')::integer
    THEN RAISE EXCEPTION 'db01_api_projection_canonical_body_shape_unknown';END IF;
   EXECUTE replace(definition,p.prosrc,item->>'after_body');
   IF item#>>'{before,volatility}' IS DISTINCT FROM item#>>'{after,volatility}' THEN
    EXECUTE format('ALTER FUNCTION %s VOLATILE',item->>'signature');
   END IF;
  END LOOP;
  -- Only the five published private-owner grant operations; no new role edge.
  SET LOCAL ROLE gridex_ediel_retention_owner;
  GRANT USAGE ON SCHEMA gridex_ediel_retention TO postgres;
  FOR item IN SELECT value FROM jsonb_array_elements(specs) WHERE NOT(value ? 'after_body') LOOP
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO postgres',item->>'signature');
  END LOOP;
  RESET ROLE;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(specs) LOOP
  target:=to_regprocedure(item->>'signature');SELECT * INTO STRICT p FROM pg_proc WHERE oid=target;
  live:=jsonb_build_object('md5',md5(p.prosrc),'sha256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),
   'bytes',octet_length(convert_to(p.prosrc,'UTF8')),'volatility',p.provolatile,'raw_acl',p.proacl::text);
  IF live IS DISTINCT FROM item->'after'
   OR (to_jsonb(p)-ARRAY(SELECT jsonb_array_elements_text(item->'allowed_changes')))
     IS DISTINCT FROM ((functions_before->(item->>'signature'))-ARRAY(SELECT jsonb_array_elements_text(item->'allowed_changes')))
   THEN RAISE EXCEPTION 'db01_api_projection_exact_row_effect_unknown: %',item->>'signature';END IF;
 END LOOP;
 IF(SELECT nspacl FROM pg_namespace WHERE oid=ns.oid) IS DISTINCT FROM expected_namespace_acl
  OR roles_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.oid) FROM pg_roles r)
  OR members_before IS DISTINCT FROM (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.oid),'[]'::jsonb) FROM pg_auth_members r)
  OR namespaces_before IS DISTINCT FROM (SELECT jsonb_agg(CASE WHEN n.oid=ns.oid THEN jsonb_set(to_jsonb(n),'{nspacl}',coalesce(to_jsonb(ns.nspacl),'null'::jsonb)) ELSE to_jsonb(n) END ORDER BY n.oid) FROM pg_namespace n)
  THEN RAISE EXCEPTION 'db01_api_projection_roles_or_namespace_effect_unknown';END IF;
 RAISE NOTICE 'db01_api_projection: profile=%, functions=9, canonicalBodyTargets=5, privateACLTargets=5; current catalog equality remains mandatory',mode;
END
$db01_api_projection$;
COMMIT;
"""
    if sha(projection_sql) != projection_source['installer_sha256']:
        fail('closed API projection literal differs from canonical frozen source')
    logfile = private/'current-api-projection.log'
    with logfile.open('ab') as log:
        code = subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
            input=projection_sql.encode(),stdout=log,stderr=log).returncode
    result = {'status':'PASS' if code == 0 else 'FAIL','exit_code':code,
        'source_sha':receipt['checkout_sha'],'source':projection_source,
        'verification':'actual SQL exit; the independent reviewed 864-object current comparison still follows'}
    receipt['current_api_projection'] = result
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if code:sys.exit(code)

def s01_current_source_sql():
    captured='__tests__/fixtures/db05-schema-pr1266-20261122.sql.gz'
    packed=(root/captured).read_bytes()
    digest=hashlib.sha256(packed).hexdigest()
    if digest!='1e0a1ce0798a12770a257f86e52a0dca7cba63da4485e3351667a83f679493b5' \
      or receipt['root_source']['blobs'][captured]['sha256']!=digest:
        fail('S01 original schema capture bytes changed')
    historical=gzip.decompress(packed).decode()
    if sha(historical)!='e8d9514b24f6ce755af567d44ec0af07f4ca5cf6e39e42a45d2dbc72d9dba17c':
        fail('S01 original schema capture changed')
    expected=blocks(historical)
    # BASE56 + the sixteen declared forwards predate this reader dependency. Install only its captured read-side closure after those forwards; do not replay the S01 persistence writer or its unrelated effects.
    donor='supabase/migrations/20261023201053_ediel_s01_area_aggregate_identity.sql'
    donor_hash='ae647d1d240a2e3cfa202906766eed3b13f6d5d15a0afd14885fe36b63da4a5d'
    if receipt['root_source']['blobs'][donor]['sha256']!=donor_hash:fail('S01 committed source identity differs')
    text=(root/donor).read_text()
    if sha(text)!=donor_hash:fail('S01 committed source bytes changed')
    specs=[{'identity': ['gridex_utilts_binding', 'FUNCTION', 'require_s01_l359_basis_v1(uuid, uuid)'], 'sha256': '756c2184e515cfb2efc0201a4d01d947501f0b6dd4a5c7ce3b76423bff2b2b7f'}, {'identity': ['gridex_utilts_binding', 'FUNCTION', 's01_l359_area_identity_v1(jsonb, text)'], 'sha256': '52bd8c0239577b75f87506265fb5bc4761d4c9bb5a4f93ab229c952cdc10dcf1'}, {'identity': ['gridex_utilts_binding', 'FUNCTION', 's01_l359_item_matches_v1(jsonb, jsonb)'], 'sha256': '26cd5f8e845341c63f38d120ac033d092b60bd3f6aea84c2fc1928f69eeedf05'}, {'identity': ['gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'], 'sha256': 'fa8fa4ebce573824387d63174f0fa8452572bda16a70dff3ec204bac4faed51f'}, {'identity': ['gridex_utilts_binding', 'ACL', 'FUNCTION require_s01_l359_basis_v1(company uuid, source uuid)'], 'sha256': '2e18096846aa2788c7f5e0defd444ac4faebafada82a918b9b28b5a1bacac358'}, {'identity': ['gridex_utilts_binding', 'ACL', 'FUNCTION s01_l359_area_identity_v1(tokens jsonb, transaction_id text)'], 'sha256': '7c9bdcd4e0285550e3ce64bc3f53db8a73d9cd05b9ef6585a6c74d32ad168eee'}, {'identity': ['gridex_utilts_binding', 'ACL', 'FUNCTION s01_l359_item_matches_v1(tokens jsonb, item jsonb)'], 'sha256': '9f7dfed55a9f6d041386506f95d10bee853aaa2c2da5d98b5b3468b66c4aa15f'}, {'identity': ['gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_v1(p_company uuid, p_source uuid, p_transaction text)'], 'sha256': '1a30a8358593cac23115f59ecd31fc1fe781a4d3254aa3257eccfa5e1d71a455'}]
    for item in specs:
        key=tuple(item['identity'])
        if key not in expected or sha(expected[key])!=item['sha256']:fail('S01 captured object differs: '+repr(key))
    stored=('gridex_utilts_binding','FUNCTION','stored_contract_v1(uuid, uuid, text)')
    source=expected[stored]
    anchor='old_body:=$old$'
    old_body=text[text.rindex(anchor)+len(anchor):].split('$old$;',1)[0]
    match=re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',source,re.S)
    if not match or sha(old_body)!='0e74bd2f78c2d81c06cd8216d96f31a362204cf4f2aa61e3d651179d78cdeae9':fail('S01 committed predecessor body differs')
    predecessor=source[:match.start(2)]+old_body+source[match.end(2):]
    if sha(predecessor)!='11de04c3af4dd571693cfe8b249d3a30fc163848a78d1e7aee287ab3c093a7b6':fail('S01 predecessor definition differs')
    helpers=[tuple(item['identity']) for item in specs if item['identity'][1]=='FUNCTION' and tuple(item['identity'])!=stored]
    definitions=[expected[key] for key in helpers]+[source.replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)]
    definitions += [expected[tuple(item['identity'])] for item in specs if item['identity'][1]=='ACL' and 'stored_contract_v1(' not in item['identity'][2]]
    helper_signatures=[key[0]+'.'+key[2] for key in helpers]
    quote=lambda value:"'"+value.replace("'","''")+"'"
    commands='\n'.join('EXECUTE '+quote(value)+';' for value in definitions)
    absent=' OR '.join('to_regprocedure('+quote(value)+') IS NOT NULL' for value in helper_signatures)
    installer="""BEGIN;
DO $db01_s01_current$
DECLARE previous pg_proc%rowtype; current_row pg_proc%rowtype;
BEGIN
 SELECT * INTO STRICT previous FROM pg_proc WHERE oid='gridex_utilts_binding.stored_contract_v1(uuid,uuid,text)'::regprocedure;
 IF current_user<>'postgres' OR pg_get_userbyid(previous.proowner)<>'postgres'
  OR encode(sha256(convert_to(previous.prosrc,'UTF8')),'hex')<>'0e74bd2f78c2d81c06cd8216d96f31a362204cf4f2aa61e3d651179d78cdeae9'
  OR previous.prosecdef OR previous.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, extensions']
  OR EXISTS(SELECT FROM aclexplode(coalesce(previous.proacl,acldefault('f',previous.proowner))) a WHERE a.grantee<>previous.proowner)
  OR """+absent+""" THEN RAISE EXCEPTION 'db01_s01_current_predecessor_unqualified';END IF;
 """+commands+"""
 SELECT * INTO STRICT current_row FROM pg_proc WHERE oid=previous.oid;
 IF (to_jsonb(current_row)-'prosrc') IS DISTINCT FROM (to_jsonb(previous)-'prosrc')
  THEN RAISE EXCEPTION 'db01_s01_current_stored_envelope_changed';END IF;
END $db01_s01_current$;
COMMIT;
"""
    return installer,{'donor_path':donor,'donor_sha256':donor_hash,'source_schema_sha256':sha(schema_source),
      'predecessor_definition_sha256':sha(predecessor),'objects':specs,'sql_sha256':sha(installer)}

def apply_s01_current_source():
    installer,source=s01_current_source_sql()
    with (private/'current-s01-source-install.log').open('ab') as log:
        code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
            input=installer.encode(),stdout=log,stderr=log).returncode
    receipt['current_s01_source_install']={**source,'status':'PASS' if code==0 else 'FAIL','exit_code':code}
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if code:sys.exit(code)

current_guard_donors = {
  '20261124152340_prepare_and_store_mixed_e66_reply.sql':'10d7d2be12b178580b01b843d0b275a18180dee2ee70aa429bf2430abe7f2ee1',
  '20261125100106_complete_durable_e66_e50_utilts_err.sql':'c042bb47260bef152104b8289fbcbfbdaa9d602f4a392619fa25ce4a9c5e6f31',
  '20261125100127_qualify_planned_move_out_supply_close.sql':'5752f8f6229c623ffd55f29e67c24eb46bf7164bc39c98d643ecf05c433470e8',
  # Reader-scope selection patch only; its edition rows are not installed.
  '20261201100200_install_prodat_unused_ack_guide_edition.sql':'f7557da6c71a78ec07e461c6fd4258cc9dde2dda40c0fec21114e6ad6a8fcf41',
  # Delivered reader closure forwards (envelope precedence; EDIEL02.06 UTILTS missing-BGM birth).
  '20261201100400_fix_ediel_envelope_header_length_precedence.sql':'7164af7a8e6fc50a6fd32ce7557c8b2b2e145bbea191f26b1747ed11b237a392',
  '20261202030001_ediel_syntax_negative_birth_utilts_unknown.sql':'d017721c6feee5191e9d6916a403da8f617a0241323183d52ef0d2ee75fd6a07',
  # Only the reason constraint of registration_rejections, which now admits an unknown metering point.
  '20270120601000_e66_unknown_point.sql':'78d24f867456a2b1a4481edd448ef32296ab80dd42f70190dfc1f6eedfffd8d7',
  # Only the same constraint, which now admits a number that the same sender has already used.
  '20270120638001_utilts_received_sender_history.sql':'80f6d0ebe4a07546357f763aea9fb2ab109f2fa5ae18bccffe6291c15a5883d1',
  # Only the tables of current_guard_tables.
  '20270120646001_e66_point_delivery.sql':'90c6e1255154c8d1389ed21286d03dc74f26e2bdff9313097d2ab4f0048185c1',
  '20270120652001_e66_request_point_delivery.sql':'a5204d8c39c2c72991d21eab5debae95e1e429eed3647fc2ee39335d64c76253',
  '20270120653001_e66_stuck_delivery_decisions.sql':'e4179c21ed26b5999e55cd2c2fa96a07528a20c2cda5bac10e9b74939ce7fec9',
  '20270120654101_e66_reply_before_use.sql':'e98ef6682af6000ce5e698b7395d5352206e5042b7edfa7092e0a269fac1caed'}
# Six tables that the 2e273fc7 guard bodies read. They refer to the mixed tables below, so they are installed after those and before the bodies. Each start is unique, each end is the first one after it.
current_guard_tables={
  '20270120646001_e66_point_delivery.sql':[('CREATE TABLE gridex_e66_intake.point_deliveries (', '\n\n-- One IDE that cannot be stored now.'), ('CREATE TABLE gridex_e66_intake.point_replaced_hours (', '\n\nCREATE FUNCTION public.gridex_commit_e66_point_delivery_v1(')],
  '20270120652001_e66_request_point_delivery.sql':[('CREATE TABLE gridex_e66_intake.point_request_basis (', '\n\n-- The request that this stepwise source answers')],
  '20270120653001_e66_stuck_delivery_decisions.sql':[('CREATE TABLE gridex_e66_intake.replaced_deliveries (', '\n\n-- What a person decided about'), ('CREATE TABLE gridex_e66_intake.delivery_decisions (', '\n\nALTER TABLE gridex_e66_intake.point_delivery_holds')],
  '20270120654101_e66_reply_before_use.sql':[('CREATE TABLE gridex_e66_intake.received_deliveries (', '\n\n-- A person has decided that the values'), ('CREATE INDEX delivery_decisions_rejected_series_idx', '\n\n-- A late older series is born')]}
if collection15_schema:
    current_guard_donors['20270120676401_e66_product_not_assigned.sql']='adfdcee16114311443c81415d89f261f62f6975aff7ffe36a09133b718ef980b'
if collection16_schema:
    current_guard_donors['20270120679287_company_brp_national.sql']='61e751a0cf588afce87dc8f3a16c2ec4344cb96a765b8b380124276378640d7f'
    current_guard_donors['20270120679300_e66_single_series_rejection.sql']='57e2baee9ac00c0e2823c78cf37c5415ef10c4a88a29a619a790198b19d0fd15'
if collection19_schema:
    current_guard_donors['20270120680636_chosen_balance_responsible.sql']='15db7b8535ef5460b42f1d6a6549725c9b608360fdf6657351a23347ddd2ba33'
if collection20_schema:
    current_guard_donors['20270120680666_initial_meter_exchange.sql']='4ccbddf8386d8103a1950d10acf703133a61d454de2096609ad692ea094e9eeb'
    current_guard_donors['20270120680658_shared_outbound_pause.sql']='76ffaf7fb24349cbbad65f4f36ff9bd9b19b507575064eed574292b946d00900'
    # The first meter exchange, and the shared pause with its single row. Without that row everything reads as paused.
    current_guard_tables['20270120680666_initial_meter_exchange.sql']=[('CREATE TABLE IF NOT EXISTS gridex_received_sources.initial_meter_exchanges (', '\n\nCREATE OR REPLACE FUNCTION public.ediel_record_initial_meter_exchange_v1(')]
    current_guard_tables['20270120680658_shared_outbound_pause.sql']=[('create schema gridex_outbound_pause;', '\n\ncreate function public.gridex_outbound_paused_v1()')]
mixed_context_tables={
  'gridex_e66_intake':{'mixed_accepted_transactions','mixed_qualification_receipts','mixed_e73_request_basis',
      'mixed_e73_draft_preconditions','mixed_e73_ide_completions','mixed_positive_create_context'},
  'gridex_e66_metering_stage':{'mixed_jobs','mixed_normalization_receipts'}}
mixed_context_callbacks={'reject_mixed_e73_basis_mutation()','reject_mixed_e73_completion_mutation_v1()'}
# pg_dump emits the validated E50 CHECK inside the table definition.
e50_rejection_table=('gridex_e66_intake','TABLE','registration_rejections')
def mixed_context_object(key):
    schema,kind,name=key
    tables=mixed_context_tables.get(schema,set())
    return (name.split(' ',1)[0] in tables
      or (kind=='ACL' and name.startswith('TABLE ') and name[6:] in tables)
      or (schema=='gridex_e66_intake' and (
        (kind=='INDEX' and name=='mixed_e73_child_effects_idx')
        or (kind=='FUNCTION' and name in mixed_context_callbacks)
        or (kind=='ACL' and name.startswith('FUNCTION ') and name[9:] in mixed_context_callbacks))))

def current_guard_replacements():
    # The historical database already owns these functions and grants. Replace only the catalog-qualified definitions for this exact schema.
    ack_validity = sha(schema_source) in ('de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd')
    if not ack_validity and sha(schema_source)!='9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78':
        return []
    writer_only=set()
    keys=[
        ('gridex_ediel_ack_guide','FUNCTION','message_reference_profile_violation_v1(text)'),
        ('gridex_utilts_binding','FUNCTION','validate_decimal_source_v2(jsonb, jsonb, text)'),
    ]
    if ack_validity:
        keys.append(('gridex_ediel_technical_ack','FUNCTION','select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'))
    if sha(schema_source) in ('98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        keys.append(('gridex_received_sources','FUNCTION','supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'))
    if sha(schema_source) in ('c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        keys.append(('gridex_received_sources','FUNCTION','assess_recovery_source_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)'))
    if sha(schema_source) in ('3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'):
        # Its table is the bounded 20261223340000 prefix in current_reader_dependencies.
        keys.append(('gridex_unattributed_intake','FUNCTION','selection_v1(public.inbound_ediel_parse_results)'))
    if z02_readable_schema:
        # 20261226300000: the new reader first, then the bodies that call it. z02_core_wire_v1 belongs to the writer closure only; its body is pinned by the canonical writer definitions and the preimage.
        writer_only.add(('gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)'))
        keys += [
          ('gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)'),
          ('gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'),
          ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_wire_v1(text, text, jsonb)'),
          ('gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'),
          ('gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)'),
        ]
    if supply_reception_schema:
        # The new functions first, in call order, then the six bodies that call them. The table read by committed_supply_receptions_v1 is the bounded 20261227000000 extract in current_reader_dependencies.
        keys += [
          ('gridex_service_permission', 'FUNCTION', 'message_may_have_left_v1(uuid, uuid)'),
          ('gridex_service_permission', 'FUNCTION', 'termination_refused_v1(gridex_service_permission.origins)'),
          ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'),
          ('gridex_service_permission', 'FUNCTION', 'z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions)'),
          ('gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'require_before_prodat_scope_v1(public.ediel_messages)'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'),
          ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'),
          ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'),
          ('gridex_service_permission', 'FUNCTION', 'context_source_base_v1(uuid, uuid, uuid, bigint, text, uuid)'),
          ('gridex_service_permission', 'FUNCTION', 'require_original_source_current_v1(uuid, uuid)'),
        ]
    if registered_basis_schema:
        # Callees first. The tables and columns they read are the bounded 20261226700000 extracts in current_reader_dependencies. Six bodies belong to the writer closure only; they are pinned by the canonical writer definitions and the preimage.
        writer_only.update([
          ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'),
          ('gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'),
          ('gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'),
          ('gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'),
        ])
        keys += [
          ('gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'),
          ('gridex_brp_changes', 'FUNCTION', 'registered_point_direction_v1(public.metering_points, public.customer_contracts)'),
          ('gridex_supply_rescission', 'FUNCTION', 'calendar_cutoff_v1(timestamp with time zone, timestamp with time zone)'),
          ('gridex_supply_rescission', 'FUNCTION', 'original_may_be_sent_v1(gridex_supply_rescission.outbound_operations, boolean)'),
          ('gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'),
          ('gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'),
          ('public', 'FUNCTION', 'gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date)'),
          ('gridex_supply_rescission', 'FUNCTION', 'termination_blocks_v1(gridex_supply_rescission.artifacts)'),
          ('gridex_supply_rescission', 'FUNCTION', 'registered_source_v1(gridex_supply_rescission.artifacts, uuid)'),
          ('gridex_supply_rescission', 'FUNCTION', 'source_basis_v1(gridex_supply_rescission.artifacts, uuid)'),
          ('gridex_ai_processing', 'FUNCTION', 'header_tenant_basis_v1(uuid, text, text)'),
          ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'),
          ('gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'),
          ('gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'),
          ('gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'registered_v1(gridex_contract_source_intake.artifacts)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'receipt_v1(gridex_contract_source_intake.artifacts)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'),
          ('gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'),
          ('gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'),
          ('gridex_supply_rescission', 'FUNCTION', 'other_original_v1(gridex_supply_rescission.artifacts)'),
          ('gridex_supply_rescission', 'FUNCTION', 'send_day_block_v1(gridex_supply_rescission.artifacts, timestamp with time zone)'),
          ('gridex_supply_rescission', 'FUNCTION', 'mandate_current_v1(uuid, uuid, boolean)'),
        ]
    if wrong_recipient_schema:
        # Callees first; selection_v1 is already listed above. gridex_normalize_org_number is unchanged since BASE56. The tables they read are the last three entries of current_reader_dependencies.
        keys += [
          ('gridex_unattributed_intake', 'FUNCTION', 'same_org_number_v1(text, text)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'own_party_v1(text)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'encoded_wire_view_v1(public.inbound_email_messages, text)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'is_wrong_recipient_erasure_v1(text, jsonb, jsonb)'),
          ('gridex_ediel_common_header', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'),
          ('gridex_ediel_common_header', 'FUNCTION', 'require_current_scope_v1(jsonb)'),
        ]
    if corrected_sources_schema:
        # history_closed_locally_v1 comes first: the SQL functions z13_covering_v1 and z13_sites_covered_v1, which are already listed above with supply_network_v1, call it. reject_overlapping_declaration_v1 is not here: the later
        # declaration guard forward creates it, and apply_current_declaration_guard_body then installs its ROOT body.
        keys=[('gridex_service_permission', 'FUNCTION', 'history_closed_locally_v1(uuid, uuid)')]+keys+[
          ('gridex_customer_masterdata', 'FUNCTION', 'declaration_at_v1(uuid, uuid, text, timestamp with time zone)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'replaced_from_v1(uuid)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'stopped_from_v1(uuid)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'sent_basis_v1(gridex_customer_masterdata.preparations, public.ediel_messages)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'claims_valid_v1(gridex_contract_source_intake.artifacts)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'require_current_v1(uuid, uuid, uuid, text)'),
          ('gridex_customer_masterdata', 'FUNCTION', 'bind_original_v1()'),
          ('gridex_customer_masterdata', 'FUNCTION', 'prelock_message_v1(uuid, uuid)'),
          ('gridex_switch_cancellations', 'FUNCTION', 'prelock_customer_source_v1(uuid, uuid, uuid)'),
          ('gridex_switch_cancellations', 'FUNCTION', 'customer_source_v1(uuid, uuid, uuid, text)'),
          ('gridex_received_sources', 'FUNCTION', 'committed_permission_effects_v1(uuid, uuid, integer[])'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'prodat_permission_scope_projection_v2(uuid, text, uuid, text)'),
        ]
    if reply_routes_schema:
        # reply_reference_matches_v1 is an SQL function that calls the two before it. The changed selector is already listed above. The registry columns they read exist in BASE56.
        keys += [
          ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_family_v1(text, text)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_reference_matches_v1(public.ediel_route_profiles, text, text, text)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'create_scope_v2(uuid, text, uuid, text, uuid, text, text, text, text, jsonb, jsonb)'),
        ]
    if collection11_schema:
        # Three bodies belong to the writer closure only; they are pinned by the canonical writer definitions and the preimage.
        writer_only.update([
          ('gridex_business_expectations', 'FUNCTION', 'close_rejected_z01_request_v1(uuid, text, uuid, uuid, jsonb)'),
          ('gridex_business_expectations', 'FUNCTION', 'reconcile_before_supply_rescission_v1(uuid)'),
          ('gridex_business_expectations', 'FUNCTION', 'z01_object_refusal_v1(uuid, text, uuid, text, integer)'),
        ])
        # The first two are called by the SQL functions z13_covering_v1 and reply_route_current_v1, which are already listed above. The rest come callees first. The tables they read are the last entries of current_reader_dependencies.
        keys=[
          ('public', 'FUNCTION', 'gridex_z13_prior_purposes_v1(uuid, uuid, text, text, uuid[])'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'test_system_reply_route_v1(public.ediel_route_profiles, text)'),
        ]+keys+[
          ('gridex_bilateral_prodat', 'FUNCTION', 'guide_applies_v1(text, text, date)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_source_v1(gridex_bilateral_prodat.start_h_decisions)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_approved_v1(gridex_bilateral_prodat.artifacts, gridex_bilateral_prodat.reviews, boolean)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'ground_current_v1(uuid, uuid, timestamp with time zone)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_recorded_v1(uuid, uuid)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'sent_start_h_v1(public.ediel_messages, jsonb, jsonb)'),
          ('gridex_regulated_supply', 'FUNCTION', 'received_object_hash_v1(uuid, text, jsonb)'),
          ('gridex_regulated_supply', 'FUNCTION', 'received_ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
          ('gridex_regulated_supply', 'FUNCTION', 'ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'),
          ('gridex_regulated_supply', 'FUNCTION', 'ground_wire_current_v1(uuid, uuid, uuid, timestamp with time zone, jsonb)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'own_source_capability_v1(public.ediel_messages, jsonb, jsonb)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'own_z05lk_v1(public.ediel_messages, jsonb, boolean)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_profile_authority_v1(uuid, uuid)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_closure_end_current_v1(uuid, uuid)'),
          ('gridex_business_expectations', 'FUNCTION', 'close_rejected_z01_request_v1(uuid, text, uuid, uuid, jsonb)'),
          ('gridex_business_expectations', 'FUNCTION', 'z01_object_refusal_v1(uuid, text, uuid, text, integer)'),
          ('gridex_business_expectations', 'FUNCTION', 'reconcile_before_supply_rescission_v1(uuid)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'evidence_summary_v1(jsonb)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'new_business_role_v1(text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'current_portal_identity_v1(uuid, text, text, timestamp with time zone)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'is_portal_lapse_source_v1(text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_identity_v1(public.ediel_agt_readiness)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_identity_changes_v1(jsonb, jsonb, jsonb)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'scheduled_identity_changes_v1(public.ediel_agt_readiness)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_lapses_v1(uuid, text, text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'last_portal_lapse_v1(uuid, text, text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'mail_address_v1(text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'new_business_gate_enabled_v1()'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_identity_gaps_v1(jsonb, jsonb)'),
          ('gridex_ediel_rules', 'FUNCTION', 'current_edition()'),
          ('gridex_ediel_rules', 'FUNCTION', 'param(text, text, timestamp with time zone)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_retest_until_v1(timestamp with time zone)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'new_business_status_v1(uuid, text, text, jsonb)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'approved_actor_tests_v1(uuid)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'is_registered_v1(public.ediel_messages)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'unregistered_tenantless_messages_v1()'),
          ('gridex_ediel_readiness', 'FUNCTION', 'measure_tenant_integrity_v1()'),
          ('gridex_ediel_readiness', 'FUNCTION', 'production_evidence_v1(uuid, boolean)'),
          ('public', 'FUNCTION', 'canonical_ediel_production_evidence_readiness(uuid)'),
          ('public', 'FUNCTION', 'canonical_tenant_operation_decision(uuid, text)'),
          ('gridex_ediel_responses', 'FUNCTION', 'company_may_respond_v1(uuid, uuid)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'require_response_service_actor_v1(uuid, uuid, uuid)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'capture_positive_service_scope_v1(uuid, text, uuid, text, uuid)'),
          ('gridex_ediel_services', 'FUNCTION', 'local_stop_v1(public.ediel_service_assignments, public.ediel_data_access_grants)'),
          ('gridex_service_permission', 'FUNCTION', 'move_hold_v1(public.ediel_service_assignments)'),
          ('public', 'FUNCTION', 'ediel_service_assignment_assessment_v1(uuid, uuid)'),
          ('gridex_ediel_services', 'FUNCTION', 'late_value_scope_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, uuid)'),
          ('public', 'FUNCTION', 'ediel_permission_source_is_current_v1(uuid, uuid, uuid)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'current_service_grant_set_v2(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'require_positive_service_scope_v1(uuid, text, uuid, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'application_actor_role_v1(jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'application_process_v1(text, text)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_edition_received_v1(jsonb, jsonb, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_v1(text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_application_v1(public.ediel_messages, jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_wire_v1(public.ediel_messages)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_matches_v1(jsonb, jsonb, public.ediel_messages)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'file_mail_v1(uuid)'),
          ('gridex_ediel_responses', 'FUNCTION', 'agent_at_receipt_v1(jsonb)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'require_current_endpoint_v1(jsonb)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'is_repeated_v1(uuid)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'retained_source_v1(public.ediel_messages, boolean)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'require_contrl_v1(public.ediel_messages)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'read_exact_v2(uuid, text, uuid, uuid, text, uuid)'),
          ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_response_read_actor_v1(uuid, uuid, text, uuid)'),
          ('gridex_ediel_duplicate_responses', 'FUNCTION', 'read_business_original_v1(uuid, text, uuid, uuid, text, uuid, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'family_basis_v1(uuid, text, text, timestamp with time zone, timestamp with time zone, jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'require_fresh_reply_process_v1(public.ediel_messages, jsonb)'),
          ('gridex_ediel_source_rules', 'FUNCTION', 'prodat_send_edition_v1(date)'),
          ('gridex_ediel_source_rules', 'FUNCTION', 'prodat_send_wire_v1(date, jsonb)'),
          ('gridex_supply_rescission', 'FUNCTION', 'outbound_source_capability_v1(uuid, uuid, text, text, uuid)'),
          ('gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'claim_key_v1(uuid, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'area_product_v1(text, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'settlement_area_identity_v1(jsonb, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'settlement_area_item_matches_v1(jsonb, jsonb)'),
          ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'),
        ]
    if collection12_schema:
        # Nothing calls guide_applies_v1 in this scope any more, so it is not installed. The rest come callees first. The tables they read are the last entries of current_reader_dependencies.
        keys=[key for key in keys if key!=('gridex_bilateral_prodat', 'FUNCTION', 'guide_applies_v1(text, text, date)')]+[
          ('gridex_ack_authority', 'FUNCTION', 'prodat_envelope_edition_v1(jsonb, text)'),
          ('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'),
          ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_projection_version_v1(text)'),
          ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_receipt_v1(uuid, text, uuid, uuid)'),
          ('gridex_ack_authority', 'FUNCTION', 'source_match_v1(jsonb, jsonb)'),
          ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_scoped_outcomes_v1(text, text)'),
          ('gridex_bilateral_customer_sources', 'FUNCTION', 'classified_source_claims_wallclock_v1(uuid, uuid, uuid, uuid, uuid)'),
          ('gridex_bilateral_customer_sources', 'FUNCTION', 'source_claims_v1(uuid, uuid, uuid, uuid, uuid)'),
          ('gridex_received_sources', 'FUNCTION', 'lock_period_switch_v1(uuid, uuid, uuid)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'current_v1(uuid, text, uuid)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'same_decision_v1(public.ediel_messages, uuid, text)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'unused_unh_violation_v1(text, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'expired_v1(public.ediel_messages, public.ediel_messages)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'read_scope_v2(uuid, text, uuid, text, uuid, text, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'ledger_v1(public.ediel_messages)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'require_readonly_prodat_ledger_v2(public.ediel_messages)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_profile_v1(public.ediel_messages, jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'renew_v1(public.ediel_messages, public.ediel_messages)'),
          ('public', 'FUNCTION', 'gridex_ediel_header_edition_expired_v1(uuid, uuid)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'retired_outbox_v1()'),
          ('gridex_ediel_outbound_owner', 'FUNCTION', 'prepare_before_fresh_ack_envelope_v1(jsonb)'),
          ('gridex_ediel_responses', 'FUNCTION', 'receipt_instant_v1(public.ediel_messages, timestamp with time zone)'),
          ('gridex_ediel_responses', 'FUNCTION', 'require_response_source_role_v1(uuid, text, uuid)'),
          ('gridex_ediel_source_rules', 'FUNCTION', 'pack_effective_v1(uuid, text, date)'),
          ('gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)'),
          ('gridex_received_sources', 'FUNCTION', 'permission_partition_wire_v1(text)'),
          ('gridex_received_sources', 'FUNCTION', 'planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_wire_for_scope_v1(text, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'technical_prodat_spacing_v1(text)'),
          ('gridex_regulated_supply', 'FUNCTION', 'late_link_matches_v1(public.ediel_messages, jsonb, uuid)'),
          ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)'),
          ('public', 'FUNCTION', 'resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)'),
        ]
    if collection13_schema:
        # Callees of SQL functions come first. The table they read is the last entry of current_reader_dependencies.
        keys=keys+[
          ('gridex_bilateral_prodat', 'FUNCTION', 'unsent_start_h_v1(public.supplier_switch_requests, text)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_replacement_v1(public.supplier_switch_requests, text, uuid, text, uuid)'),
          ('gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_by_split_v1(text, text, text, text, text, integer, integer)'),
          ('gridex_received_sources', 'FUNCTION', 'wire_tokens_bounded_v1(text, integer)'),
          ('gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'),
          ('gridex_e66_intake', 'FUNCTION', 'request_upgrade_state_v1(uuid)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'answer_groups_v1(jsonb)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'bound_prodat_response_before_domain_effects_v1(public.ediel_messages, public.ediel_messages)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'object_names_v1(jsonb)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'objects_by_v1(jsonb, text)'),
          ('gridex_ediel_ack_replay', 'FUNCTION', 'positive_service_scope_projection_v2(uuid, text, uuid, text, jsonb)'),
          ('gridex_ediel_common_header', 'FUNCTION', 'capture_source()'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_reason_allowed_v1(text, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_subtypes_v1(text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'subtype_evidence_v1(jsonb, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_installations_v1(jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_answer_obstacle_v1(text, jsonb, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'prodat_open_installations_v1(uuid, uuid)'),
          ('gridex_received_sources', 'FUNCTION', 'record_prodat_answer_review_v1(uuid, uuid, boolean)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_reception_period_v1(text, timestamp with time zone, timestamp with time zone)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_reception_objects_v1(text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'create_v1(uuid, text, uuid, uuid, uuid, text, text)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'first_subtype_group_v1(jsonb, jsonb)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope_segments_v1(text, text, text)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_wire_from_segments_v1(jsonb, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_wires_for_scopes_v1(text, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'validate_prodat_application_v1(text, jsonb, jsonb, jsonb)'),
          ('gridex_received_sources', 'FUNCTION', 'committed_supply_effects_v1(uuid, uuid, integer[])'),
          ('gridex_received_sources', 'FUNCTION', 'open_object_selection_snapshot(uuid, text, timestamp with time zone)'),
          ('gridex_received_sources', 'FUNCTION', 'supply_wire_v1(text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'prepare_readings_v1(text, boolean)'),
          ('gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'),
          ('gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'),
          ('gridex_utilts_binding', 'FUNCTION', 'prepare_message_v1(uuid, boolean, text)'),
          ('gridex_received_sources', 'FUNCTION', 'normal_switch_wire_v1(text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_v1(text)'),
        ]
    if collection14_schema:
        # The tables they read are the last two entries of current_reader_dependencies.
        keys=keys+[
          ('gridex_contract_archive', 'FUNCTION', 'imported_pdf_record_v1(jsonb)'),
          ('gridex_utilts_issuer', 'FUNCTION', 'read_before_registry_v1(uuid, uuid)'),
          ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid)'),
        ]
    if collection15_schema:
        # received_prodat_spacing_v1 is now read by prodat_original_edition_v1, a SQL function, so it is installed first.
        callee=('gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)')
        keys.remove(callee);keys.insert(keys.index(('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)')),callee)
        # These belong to the writer closure only; they are pinned by the canonical writer definitions and the preimage.
        writer_only.update([
          ('gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'),
          ('gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'),
          ('gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'),
          ('gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'),
          ('gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'),
          ('gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'),
          ('public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'),
        ])
        # Callees first. The tables they read are the last entries of current_reader_dependencies, and current_guard_tables.
        keys=keys+[
          ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text, boolean)'),
          ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text, uuid)'),
          ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text)'),
          ('gridex_ediel_transport', 'FUNCTION', 'confirmed_missing_at_v1(uuid, uuid)'),
          ('gridex_ediel_transport', 'FUNCTION', 'current_receipts_v1(uuid, uuid, jsonb)'),
          ('gridex_ediel_transport', 'FUNCTION', 'accepted_source_projection_current_v1(public.ediel_messages)'),
          ('gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'),
          ('gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'),
          ('gridex_e66_intake', 'FUNCTION', 'decided_rejection_facet_v1(public.ediel_messages, jsonb)'),
          ('gridex_e66_intake', 'FUNCTION', 'is_historical_completion_v1(uuid)'),
          ('gridex_e66_intake', 'FUNCTION', 'point_request_v1(uuid)'),
          ('gridex_utilts_binding', 'FUNCTION', 'application_normalized_hash_v1(public.normalized_metering_values)'),
          ('gridex_utilts_binding', 'FUNCTION', 'application_value_hash_v1(public.metering_values)'),
          ('gridex_e66_metering_stage', 'FUNCTION', 'current_application_of_v1(uuid, text, uuid, text, integer, uuid, text, bytea)'),
          ('gridex_e66_intake', 'FUNCTION', 'point_delivery_stored_v1(uuid, text, uuid, text, text, text)'),
          ('gridex_e66_intake', 'FUNCTION', 'received_before_use_v1(uuid, text, uuid, text, text, text)'),
          ('gridex_ediel_ack_guide', 'FUNCTION', 'original_parties_v1(text)'),
          ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_business_binding_v1(uuid, text, uuid, uuid, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'source_hash_v1(uuid, text)'),
          ('gridex_ediel_source_rules', 'FUNCTION', 'require_v1(uuid, uuid)'),
          ('gridex_ediel_duplicate_responses', 'FUNCTION', 'check_business_original_v1(uuid, text, uuid, uuid, text, uuid, text, boolean)'),
          ('gridex_ediel_outbound_owner', 'FUNCTION', 'require_utilts_err_source_v1(public.ediel_messages, boolean)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'attestable_identity_v1(uuid, text, text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'has_production_role_v1(uuid, text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'attestation_state_v1(uuid, text, text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'platform_proof_v1(text)'),
          ('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_status_v1(uuid, text, text, jsonb)'),
          ('public', 'FUNCTION', 'gridex_ediel_smode_case_points_v1(uuid, uuid)'),
          ('public', 'FUNCTION', 'gridex_ediel_smode_effective_v1(timestamp with time zone)'),
          ('public', 'FUNCTION', 'gridex_ediel_smode_minute_v1(text)'),
          ('public', 'FUNCTION', 'gridex_ediel_smode_now_v1()'),
          ('gridex_ediel_services', 'FUNCTION', 'sharing_value_scope_v1(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone)'),
          ('gridex_ediel_services', 'FUNCTION', 'sharing_grant_set_v1(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'answering_mailbox_v1(uuid, uuid, text, text, text)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'contrl_route_without_reference_v1(public.ediel_route_profiles, text, text)'),
          ('gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'),
          ('gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'),
          ('gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'),
          ('gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'),
          ('gridex_unattributed_intake', 'FUNCTION', 'repeats_file_v1(jsonb, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'reader_version_v1()'),
          ('gridex_utilts_binding', 'FUNCTION', 'kept_version_v1()'),
          ('gridex_utilts_binding', 'FUNCTION', 'use_kept_reading_v1(text, bytea)'),
          ('gridex_utilts_binding', 'FUNCTION', 'kept_reading_v1(text, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'series_of_v1(text, text, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_v1(jsonb)'),
          ('gridex_utilts_binding', 'FUNCTION', 'require_positive_storage_authority_v1(uuid, text, uuid, text, uuid, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'series_tokens_v1(jsonb, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'supported_point_v1(jsonb, text)'),
          ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_base_v1(jsonb)'),
          ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid, text)'),
          ('gridex_utilts_issuer', 'FUNCTION', 'require_first_effect_v1(uuid, uuid, text, text, jsonb)'),
          ('public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'),
        ]
        # The SQL wrapper is parsed on creation and needs the four-argument overload.
        tokens=('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text, boolean)')
        keys.remove(tokens)
        keys.insert(keys.index(('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)')),tokens)
    if collection16_schema:
        # These belong to the writer closure only; they are pinned by the canonical writer definitions and the preimage.
        writer_only.update([
          ('gridex_brp_changes', 'FUNCTION', 'match_national_source_v1(uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb)'),
          ('gridex_brp_changes', 'FUNCTION', 'supply_registry_basis_v1(uuid, text, uuid, uuid, text, text, text, timestamp with time zone)'),
          ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'),
          ('gridex_brp_sources', 'FUNCTION', 'candidate_v1(jsonb, timestamp with time zone, uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb, uuid)'),
          ('gridex_brp_sources', 'FUNCTION', 'require_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone, uuid)'),
        ])
        # Callees first. What the bodies read is the last entries of current_guard_donors.
        keys=keys+[
          ('gridex_brp_changes', 'FUNCTION', 'match_national_source_v1(uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb)'),
          ('gridex_brp_changes', 'FUNCTION', 'registered_market_actor_v1(text, text)'),
          ('gridex_brp_changes', 'FUNCTION', 'national_ground_v1(gridex_brp_changes.registry_grounds, text, timestamp with time zone)'),
          ('gridex_brp_changes', 'FUNCTION', 'supply_registry_basis_v1(uuid, text, uuid, uuid, text, text, text, timestamp with time zone)'),
          ('gridex_brp_sources', 'FUNCTION', 'candidate_v1(jsonb, timestamp with time zone, uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb, uuid)'),
          ('gridex_brp_sources', 'FUNCTION', 'require_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone, uuid)'),
          ('gridex_protected_customers', 'FUNCTION', 'person_v1(boolean)'),
          ('gridex_protected_customers', 'FUNCTION', 'is_protected_v1(uuid, uuid)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'facts_v1(public.customer_contracts)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'bound_v1(public.customer_contracts, text)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'check_v1(public.customer_contracts, jsonb)'),
          ('gridex_contract_source_intake', 'FUNCTION', 'single_gap_v1(gridex_contract_source_intake.artifacts)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'is_bound_v1(public.ediel_messages, boolean)'),
          ('gridex_ediel_header_negative_birth', 'FUNCTION', 'create_utilts_missing_bgm_v1(uuid, text, uuid, uuid, uuid, text, text)'),
          ('gridex_network_registry_sources', 'FUNCTION', 'network_content_v1(uuid, uuid, uuid, jsonb)'),
          ('gridex_network_registry_sources', 'FUNCTION', 'claims_v1(uuid, jsonb)'),
        ]
    if collection17_schema:
        # Callees first. What the bodies read is the last entries of current_guard_donors.
        keys=keys+[
          ('gridex_billing_source', 'FUNCTION', 'ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'),
          ('gridex_ediel_answers', 'FUNCTION', 'elsewhere_v1(uuid, uuid)'),
          ('gridex_ediel_technical_ack', 'FUNCTION', 'mirror_prodat_subaddress_v1(public.ediel_route_profiles, public.ediel_messages, jsonb, text)'),
        ]
    if collection18_schema:
        # BASE56 has exact_keys_v1 with its SQL body. It calls no guard, so it is installed first.
        keys.insert(0,('gridex_utilts_binding', 'FUNCTION', 'exact_keys_v1(jsonb, text)'))
    if collection19_schema:
        # New, and only in the writer closure. It calls no guard, so it is installed first.
        writer_only.add(('gridex_brp_changes', 'FUNCTION', 'chosen_ground_v1(uuid, text, text, timestamp with time zone)'))
        keys.insert(0,('gridex_brp_changes', 'FUNCTION', 'chosen_ground_v1(uuid, text, text, timestamp with time zone)'))
    if collection20_schema:
        # The SQL body of ordinary_ended_supply_v1 calls the first one. The other two are only called by PL/pgSQL bodies. Their tables are in current_guard_tables.
        keys.insert(keys.index(('gridex_billing_source', 'FUNCTION', 'ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)')),('gridex_billing_source', 'FUNCTION', 'requested_end_before_z05_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'))
        keys=keys+[
          ('gridex_received_sources', 'FUNCTION', 'initial_meter_receipt_v1(uuid, uuid)'),
          ('public', 'FUNCTION', 'gridex_outbound_paused_v1()'),
        ]
    replacements=[]
    for key in keys:
        if key not in function_keys and key not in writer_only or not expected.get(key,'').startswith('CREATE FUNCTION '):
            fail('DB01 guard definition missing: '+repr(key))
        replacements.append(expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1))
    if z02_readable_schema:
        # The function is new in this replay, so its reviewed ACL is installed with it.
        replacements.append(expected[('gridex_received_sources','ACL','FUNCTION z02_readable_wire_v1(p_raw text)')])
    if supply_reception_schema:
        replacements += [expected[key] for key in [
          ('gridex_service_permission', 'ACL', 'FUNCTION message_may_have_left_v1(p_company_id uuid, p_message_id uuid)'),
          ('gridex_service_permission', 'ACL', 'FUNCTION termination_refused_v1(o gridex_service_permission.origins)'),
          ('gridex_service_permission', 'ACL', 'FUNCTION z13_covering_v1(a public.ediel_service_assignments, p public.metering_permissions)'),
          ('gridex_service_permission', 'ACL', 'FUNCTION z13_sites_covered_v1(a public.ediel_service_assignments, p public.metering_permissions)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION committed_supply_receptions_v1(p_company_id uuid, p_message_id uuid)'),
        ]]
    if registered_basis_schema:
        replacements += [expected[key] for key in [
          ('gridex_brp_changes', 'ACL', 'FUNCTION registered_ground_v1(c uuid, env text, grid text, dir text, at timestamp with time zone)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION registered_point_direction_v1(p_point public.metering_points, p_contract public.customer_contracts)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION original_may_be_sent_v1(o gridex_supply_rescission.outbound_operations, replaced boolean)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION registered_brp_v1(c uuid, env text, dso text, grid text, dir text, at timestamp with time zone)'),
          ('public', 'ACL', 'FUNCTION gridex_rescission_bars_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_day date, p_disconnection_requested boolean, p_disconnected_on date)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION termination_blocks_v1(a gridex_supply_rescission.artifacts)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
          ('gridex_ai_processing', 'ACL', 'FUNCTION header_tenant_basis_v1(c uuid, env text, supplier_id text)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION supply_network_v1(c uuid, env text, network text, grid text)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION registered_contract_brp_v1(c uuid, ct uuid, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'),
          ('gridex_brp_sources', 'ACL', 'FUNCTION new_supply_source_v1(c uuid, ct uuid, actor uuid, phase text, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'),
          ('gridex_contract_source_intake', 'ACL', 'FUNCTION registered_v1(a gridex_contract_source_intake.artifacts)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION other_original_v1(a gridex_supply_rescission.artifacts)'),
          ('gridex_supply_rescission', 'ACL', 'FUNCTION send_day_block_v1(a gridex_supply_rescission.artifacts, observed timestamp with time zone)'),
        ]]
        # A function created in public gets the default grants there. 20261227100000 revokes them by name.
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date) FROM PUBLIC, anon, authenticated, service_role;')
    if wrong_recipient_schema:
        replacements += [expected[key] for key in [
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION same_org_number_v1(p_left text, p_right text)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION own_party_v1(p_ediel_id text)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION encoded_wire_view_v1(m public.inbound_email_messages, p_wire text)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_wrong_recipient_erasure_v1(p_table text, p_old jsonb, p_new jsonb)'),
          ('-', 'ACL', 'SCHEMA gridex_unattributed_intake'),
        ]]
        # The retention owner owns this function, so it is replaced in that role, exactly as 20261227300000 does: CREATE on schema public only for this statement. The owner check in mode 'after' stays unchanged.
        key=('public', 'FUNCTION', 'ediel_is_qualified_retention_transition_v1(public.ediel_messages, public.ediel_messages)')
        if key not in function_keys or not expected.get(key,'').startswith('CREATE FUNCTION '):
            fail('DB01 guard definition missing: '+repr(key))
        replacements += ['GRANT CREATE ON SCHEMA public TO gridex_ediel_retention_owner;',
          'SET LOCAL ROLE gridex_ediel_retention_owner;',
          expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1),
          'RESET ROLE;',
          'REVOKE CREATE ON SCHEMA public FROM gridex_ediel_retention_owner;']
    if corrected_sources_schema:
        replacements += [expected[key] for key in [
          ('gridex_service_permission', 'ACL', 'FUNCTION history_closed_locally_v1(p_company_id uuid, p_permission_id uuid)'),
          ('gridex_customer_masterdata', 'ACL', 'FUNCTION declaration_at_v1(c uuid, customer uuid, env text, at timestamp with time zone)'),
          ('gridex_customer_masterdata', 'ACL', 'FUNCTION replaced_from_v1(p_declaration uuid)'),
          ('gridex_customer_masterdata', 'ACL', 'FUNCTION stopped_from_v1(p_declaration uuid)'),
          ('gridex_customer_masterdata', 'ACL', 'FUNCTION sent_basis_v1(p gridex_customer_masterdata.preparations, m public.ediel_messages)'),
        ]]
        # The retention owner creates and owns this function, in its own schema, exactly as 20261230000000 does.
        key=('gridex_ediel_retention', 'FUNCTION', 'contract_copy_preparation_intact_v1(uuid, uuid)')
        if key not in function_keys or not expected.get(key,'').startswith('CREATE FUNCTION '):
            fail('DB01 guard definition missing: '+repr(key))
        replacements += ['SET LOCAL ROLE gridex_ediel_retention_owner;',
          expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1),
          expected[('gridex_ediel_retention', 'ACL', 'FUNCTION contract_copy_preparation_intact_v1(c uuid, target uuid)')],
          'RESET ROLE;']
    if reply_routes_schema:
        replacements += [expected[key] for key in [
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_family_v1(p_message_family text, p_application text)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_route_current_v1(p public.ediel_route_profiles, p_address text)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_reference_matches_v1(p public.ediel_route_profiles, p_address text, p_application text, p_source_family text)'),
        ]]
    if collection11_schema:
        # The schema of the new response functions, then the ACL of every function which is new in this replay.
        replacements=[expected[('-', 'SCHEMA', 'gridex_ediel_responses')]]+replacements+[expected[key] for key in [
          ('public', 'ACL', 'FUNCTION gridex_z13_prior_purposes_v1(p_company_id uuid, p_customer_id uuid, p_environment text, p_receiver_ediel_id text, p_message_ids uuid[])'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION test_system_reply_route_v1(p public.ediel_route_profiles, p_address text)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_source_v1(p_decision gridex_bilateral_prodat.start_h_decisions)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_approved_v1(a gridex_bilateral_prodat.artifacts, r gridex_bilateral_prodat.reviews, p_open boolean)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_recorded_v1(p_profile uuid, p_company_id uuid)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION sent_start_h_v1(m public.ediel_messages, wire jsonb, own jsonb)'),
          ('gridex_regulated_supply', 'ACL', 'FUNCTION received_object_hash_v1(message uuid, source_hash text, own jsonb)'),
          ('gridex_regulated_supply', 'ACL', 'FUNCTION received_ground_current_v1(ground uuid, company uuid, point uuid, effective timestamp with time zone)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION own_z05lk_v1(m public.ediel_messages, own jsonb, recorded boolean)'),
          ('gridex_business_expectations', 'ACL', 'FUNCTION close_rejected_z01_request_v1(p_company uuid, p_environment text, p_source uuid, p_ack uuid, p_rejected jsonb)'),
          ('gridex_business_expectations', 'ACL', 'FUNCTION z01_object_refusal_v1(p_company uuid, p_environment text, p_source uuid, p_source_hash text, p_line_index integer)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION evidence_summary_v1(p_items jsonb)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_role_v1(p_role text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION current_portal_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_at timestamp with time zone)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION is_portal_lapse_source_v1(p_source_type text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_evidence_identity_v1(r public.ediel_agt_readiness)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_identity_changes_v1(p_previous jsonb, p_present jsonb, p_evidence jsonb)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION scheduled_identity_changes_v1(r public.ediel_agt_readiness)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_lapses_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION last_portal_lapse_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION mail_address_v1(p_value text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_gate_enabled_v1()'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_identity_gaps_v1(p_evidence jsonb, p_current jsonb)'),
          ('gridex_ediel_rules', 'ACL', 'FUNCTION current_edition()'),
          ('gridex_ediel_rules', 'ACL', 'FUNCTION param(p_rule_id text, p_key text, p_at timestamp with time zone)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_retest_until_v1(p_from timestamp with time zone)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION approved_actor_tests_v1(p_company_id uuid)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_registered_v1(m public.ediel_messages)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION unregistered_tenantless_messages_v1()'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION measure_tenant_integrity_v1()'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION production_evidence_v1(p_company_id uuid, p_approving boolean)'),
          ('gridex_ediel_responses', 'ACL', 'FUNCTION company_may_respond_v1(p_company_id uuid, p_original_id uuid)'),
          ('gridex_ediel_ack_replay', 'ACL', 'FUNCTION require_response_service_actor_v1(c uuid, actor uuid, original_id uuid)'),
          ('gridex_ediel_services', 'ACL', 'FUNCTION local_stop_v1(a public.ediel_service_assignments, g public.ediel_data_access_grants)'),
          ('gridex_service_permission', 'ACL', 'FUNCTION move_hold_v1(a public.ediel_service_assignments)'),
          ('gridex_ediel_services', 'ACL', 'FUNCTION late_value_scope_v1(p_company_id uuid, p_permission_id uuid, p_site_id uuid, p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_grant_id uuid)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_actor_role_v1(p_process jsonb)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_process_v1(p_code text, p_reason text)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION prodat_edition_received_v1(p_message_type jsonb, p_known jsonb, p_interchange_date text)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION file_mail_v1(p_mail uuid)'),
          ('gridex_ediel_responses', 'ACL', 'FUNCTION agent_at_receipt_v1(p_evidence jsonb)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_repeated_v1(p_source uuid)'),
          ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION require_response_read_actor_v1(c uuid, actor uuid, phase text, original_id uuid)'),
          ('gridex_ediel_source_rules', 'ACL', 'FUNCTION prodat_send_edition_v1(p_day date)'),
          ('gridex_ediel_source_rules', 'ACL', 'FUNCTION prodat_send_wire_v1(p_day date, p_tokens jsonb)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION claim_key_v1(p_source uuid, p_key text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION area_product_v1(p_series text, p_message text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION settlement_area_identity_v1(tokens jsonb, transaction_id text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION settlement_area_item_matches_v1(tokens jsonb, item jsonb)'),
        ]]
        # A function created in public gets the default grants there. 20270120430005 revokes them by name; the service role keeps EXECUTE.
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_z13_prior_purposes_v1(uuid, uuid, text, text, uuid[]) FROM PUBLIC, anon, authenticated;')
    if collection12_schema:
        replacements.remove(expected[('gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)')])
        replacements += [expected[key] for key in [
          ('gridex_ack_authority', 'ACL', 'FUNCTION prodat_envelope_edition_v1(tokens jsonb, family text)'),
          ('gridex_ack_authority', 'ACL', 'FUNCTION prodat_original_edition_v1(raw text, family text)'),
          ('gridex_ack_authority', 'ACL', 'FUNCTION prodat_physical_source_projection_version_v1(raw text)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION lock_period_switch_v1(p_company uuid, p_period uuid, p_contract uuid)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION same_decision_v1(m public.ediel_messages, old_id uuid, old_hash text)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION expired_v1(a public.ediel_messages, s public.ediel_messages)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION ledger_v1(m public.ediel_messages)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION reply_profile_v1(m public.ediel_messages, profile jsonb)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION renew_v1(m public.ediel_messages, s public.ediel_messages)'),
          ('public', 'ACL', 'FUNCTION gridex_ediel_header_edition_expired_v1(p_company_id uuid, p_message_id uuid)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION retired_outbox_v1()'),
          ('gridex_ediel_responses', 'ACL', 'FUNCTION receipt_instant_v1(m public.ediel_messages, p_now timestamp with time zone)'),
          ('gridex_ediel_responses', 'ACL', 'FUNCTION require_response_source_role_v1(c uuid, env text, source_id uuid)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION received_prodat_spacing_v1(source_text text)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION technical_prodat_spacing_v1(source_text text)'),
          ('gridex_regulated_supply', 'ACL', 'FUNCTION late_link_matches_v1(m public.ediel_messages, own jsonb, ground_id uuid)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, OUT checked_contract jsonb, OUT checked_tokens jsonb)'),
        ]]
        # A function created in public gets the default grants there. 20270120566001 revokes them by name; the service role keeps EXECUTE.
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_ediel_header_edition_expired_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;')
    if collection13_schema:
        # The last two: the end trigger of prepared_readings, and what the retention owner needs to reach the two functions above.
        replacements += [expected[key] for key in [
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION unsent_start_h_v1(s public.supplier_switch_requests, env text)'),
          ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_replacement_v1(s public.supplier_switch_requests, env text, actor uuid, li text, intent_id uuid)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION prepared_reading_v1(p_reader text, p_content text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION wire_tokens_by_split_v1(p_body text, component_sep text, data_sep text, release_char text, terminator text, max_segments integer, max_lines integer)'),
          ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION answer_groups_v1(tokens jsonb)'),
          ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION object_names_v1(objects jsonb)'),
          ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION objects_by_v1(objects jsonb, field text)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION prodat_reason_allowed_v1(p_code text, p_reason text)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION classify_subtypes_v1(raw text)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION subtype_evidence_v1(e jsonb, classification jsonb)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION prodat_installations_v1(tokens jsonb)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION prodat_answer_obstacle_v1(code text, tokens jsonb, open_lines jsonb)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION prodat_open_installations_v1(p_company_id uuid, p_message_id uuid)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION record_prodat_answer_review_v1(p_company_id uuid, p_message_id uuid, p_create boolean)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION supply_reception_period_v1(p_reason text, p_document timestamp with time zone, p_start timestamp with time zone)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION supply_reception_objects_v1(p_raw text)'),
          ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION first_subtype_group_v1(t jsonb, objects jsonb)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION envelope_segments_v1(p_body text, release_char text, terminator text)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION supply_wire_from_segments_v1(tokens jsonb, scope jsonb)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION supply_wires_for_scopes_v1(raw text, objects jsonb)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION prepare_readings_v1(p_content text, p_supply boolean)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION readings_key_v1(VARIADIC p_parts text[])'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION remember_reading_v1(p_reader text, p_key text, p_reading jsonb)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION prepare_message_v1(p_message_id uuid, p_supply boolean, p_answer text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION drop_prepared_reading_v1()'),
          ('-', 'ACL', 'SCHEMA gridex_utilts_binding'),
        ]]
    if collection14_schema:
        # The last one is what the retention owner needs to reach imported_pdf_record_v1.
        replacements += [expected[key] for key in [
          ('gridex_contract_archive', 'ACL', 'FUNCTION imported_pdf_record_v1(r jsonb)'),
          ('gridex_utilts_issuer', 'ACL', 'FUNCTION read_before_registry_v1(p_company uuid, p_source uuid)'),
          ('-', 'ACL', 'SCHEMA gridex_contract_archive'),
        ]]
    if collection15_schema:
        replacements += [expected[key] for key in [
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION keep_attestation_v1()'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, p_with_tokens boolean, OUT checked_contract jsonb, OUT checked_tokens jsonb)'),
          ('gridex_ack_authority', 'ACL', 'FUNCTION read_outbound_originals_v1(p_source uuid, p_family text, p_ack uuid)'),
          ('gridex_ediel_transport', 'ACL', 'FUNCTION confirmed_missing_at_v1(p_company_id uuid, p_message_id uuid)'),
          ('gridex_ediel_transport', 'ACL', 'FUNCTION current_receipts_v1(p_company_id uuid, p_message_id uuid, p_receipts jsonb)'),
          ('gridex_business_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_expectation_id uuid)'),
          ('gridex_e66_intake', 'ACL', 'FUNCTION decided_rejection_facet_v1(p_source public.ediel_messages, p_wire jsonb)'),
          ('gridex_e66_intake', 'ACL', 'FUNCTION point_request_v1(p_source uuid)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION application_normalized_hash_v1(n public.normalized_metering_values)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION application_value_hash_v1(m public.metering_values)'),
          ('gridex_e66_metering_stage', 'ACL', 'FUNCTION current_application_of_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_ordinal integer, p_metering_id uuid, p_line_reference text, p_contract_hash bytea)'),
          ('gridex_e66_intake', 'ACL', 'FUNCTION point_delivery_stored_v1(p_company uuid, p_environment text, p_source uuid, p_ide text, p_hash text, p_contract_hash text)'),
          ('gridex_e66_intake', 'ACL', 'FUNCTION received_before_use_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_hash text, p_contract_hash text)'),
          ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION original_parties_v1(p_raw text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION source_hash_v1(p_source uuid, p_raw text)'),
          ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION check_business_original_v1(c uuid, env text, source_id uuid, actor uuid, family text, ack_id uuid, phase text, with_source boolean)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestable_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION has_production_role_v1(p_company_id uuid, p_actor_role text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestation_state_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION platform_proof_v1(p_evidence_type text)'),
          ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_evidence_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb)'),
          ('public', 'ACL', 'FUNCTION gridex_ediel_smode_case_points_v1(p_company_id uuid, p_case_id uuid)'),
          ('public', 'ACL', 'FUNCTION gridex_ediel_smode_effective_v1(p_at timestamp with time zone)'),
          ('public', 'ACL', 'FUNCTION gridex_ediel_smode_minute_v1(p_value text)'),
          ('public', 'ACL', 'FUNCTION gridex_ediel_smode_now_v1()'),
          ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_value_scope_v1(p_company_id uuid, p_environment text, p_sender text, p_receiver text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone)'),
          ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_grant_set_v1(p_company_id uuid, p_environment text, p_context jsonb, p_sender text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone, p_contract jsonb, p_captured uuid[])'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION answering_mailbox_v1(p_mail uuid, p_company uuid, p_environment text, p_original_address text, p_current_address text)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION contrl_route_without_reference_v1(p public.ediel_route_profiles, p_application text, p_source_family text)'),
          ('gridex_ediel_transport', 'ACL', 'FUNCTION resend_pending_v1(p_company_id uuid, p_message_id uuid)'),
          ('gridex_method_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_binding gridex_method_expectations.bindings)'),
          ('gridex_unattributed_intake', 'ACL', 'FUNCTION repeats_file_v1(p_match_payload jsonb, p_raw_payload text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION reader_version_v1()'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_version_v1()'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION use_kept_reading_v1(p_reader text, p_hash bytea)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_reading_v1(p_reader text, p_key text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION series_of_v1(p_raw text, p_raw_hash text, p_transaction text)'),
          ('gridex_utilts_binding', 'ACL', 'FUNCTION series_tokens_v1(p_tokens jsonb, p_transaction text)'),
          ('gridex_utilts_issuer', 'ACL', 'FUNCTION read_v1(p_company uuid, p_source uuid, p_transaction text)'),
        ]]
        # A function created in public gets the default grants there. Their migrations revoke them by name; the service role keeps EXECUTE.
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_ediel_smode_case_points_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;')
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_ediel_smode_effective_v1(timestamp with time zone) FROM PUBLIC, anon, authenticated;')
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_ediel_smode_minute_v1(text) FROM PUBLIC, anon, authenticated;')
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_ediel_smode_now_v1() FROM PUBLIC, anon, authenticated;')
    if collection16_schema:
        # The schema of two readers is new in this replay and comes first, with its only grant.
        replacements=[expected[key] for key in [
          ('-', 'SCHEMA', 'gridex_protected_customers'),
          ('-', 'ACL', 'SCHEMA gridex_protected_customers'),
        ]]+replacements
        replacements += [expected[key] for key in [
          ('gridex_brp_changes', 'ACL', 'FUNCTION match_national_source_v1(c uuid, env text, point uuid, ct uuid, period uuid, p_at timestamp with time zone, source jsonb)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION registered_market_actor_v1(p_ediel_id text, p_role text)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION national_ground_v1(g gridex_brp_changes.registry_grounds, grid text, at timestamp with time zone)'),
          ('gridex_brp_changes', 'ACL', 'FUNCTION supply_registry_basis_v1(c uuid, env text, point uuid, period uuid, network text, grid text, brp text, p_at timestamp with time zone)'),
          ('gridex_protected_customers', 'ACL', 'FUNCTION person_v1(p_flagged boolean)'),
          ('gridex_protected_customers', 'ACL', 'FUNCTION is_protected_v1(p_company_id uuid, p_customer_id uuid)'),
          ('gridex_contract_source_intake', 'ACL', 'FUNCTION facts_v1(ct public.customer_contracts)'),
          ('gridex_contract_source_intake', 'ACL', 'FUNCTION bound_v1(ct public.customer_contracts, method text)'),
          ('gridex_contract_source_intake', 'ACL', 'FUNCTION check_v1(ct public.customer_contracts, facts jsonb)'),
          ('gridex_contract_source_intake', 'ACL', 'FUNCTION single_gap_v1(a gridex_contract_source_intake.artifacts)'),
          ('gridex_network_registry_sources', 'ACL', 'FUNCTION network_content_v1(network_id uuid, identifier_id uuid, role_id uuid, p jsonb)'),
        ]]
    if collection17_schema:
        # The schema of one guard is new in this replay and comes first. Nobody has access to it.
        replacements=[expected[key] for key in [
          ('-', 'SCHEMA', 'gridex_ediel_answers'),
        ]]+replacements
        replacements += [expected[key] for key in [
          ('gridex_billing_source', 'ACL', 'FUNCTION ordinary_ended_supply_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone)'),
          ('gridex_ediel_answers', 'ACL', 'FUNCTION elsewhere_v1(c uuid, message uuid)'),
          ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION mirror_prodat_subaddress_v1(p public.ediel_route_profiles, original public.ediel_messages, u jsonb, address text)'),
        ]]
    if collection19_schema:
        replacements.append(expected[('gridex_brp_changes', 'ACL', 'FUNCTION chosen_ground_v1(c uuid, env text, brp text, at timestamp with time zone)')])
    if collection20_schema:
        replacements += [expected[key] for key in [
          ('gridex_billing_source', 'ACL', 'FUNCTION requested_end_before_z05_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone)'),
          ('gridex_received_sources', 'ACL', 'FUNCTION initial_meter_receipt_v1(c uuid, source_id uuid)'),
          ('public', 'ACL', 'FUNCTION gridex_outbound_paused_v1()'),
        ]]
        # The default grants of schema public are taken back by name.
        replacements.append('REVOKE ALL ON FUNCTION public.gridex_outbound_paused_v1() FROM PUBLIC, anon, authenticated;')
    return replacements

def apply_current_guard_donors():
    # Install only the later reader dependencies and the empty relation closure needed by the mixed-context function. No mixed E66 writer, worker scheduler, seed data or business-state transition is run.
    donor_sources={}
    donor_receipts=[]
    for name,digest in current_guard_donors.items():
        path='supabase/migrations/'+name
        source=(root/path).read_text()
        frozen=receipt['root_source']['blobs'].get(path,{})
        if frozen.get('mode')!='100644' or frozen.get('sha256')!=digest or sha(source)!=digest:
            fail('current guard donor identity differs from frozen ROOT: '+path)
        donor_sources[name]=source
        donor_receipts.append({'path':path,**frozen})
    mixed_keys=[key for key in expected if mixed_context_object(key)]
    if len(mixed_keys)!=36 or sum(key[1]=='TABLE' for key in mixed_keys)!=8 or sum(key[1]=='FUNCTION' for key in mixed_keys)!=2:
        fail('current mixed context relation closure changed')
    allowed_kinds={'TABLE','FUNCTION','CONSTRAINT','FK CONSTRAINT','TRIGGER','INDEX','ACL','ROW SECURITY'}
    if any(key[1] not in allowed_kinds for key in mixed_keys):
        fail('current mixed context relation kind changed')
    # Schema dump orders its bounded objects by dependency. The matched function/ACL pairs are immutable trigger callbacks for these tables.
    mixed_sql=[expected[key] for key in mixed_keys]
    mixed_reply=donor_sources['20261124152340_prepare_and_store_mixed_e66_reply.sql']
    mixed_guard=mixed_reply[mixed_reply.index('CREATE FUNCTION gridex_e66_intake.has_mixed_positive_create_context_v1('):
        mixed_reply.index('CREATE FUNCTION gridex_e66_intake.persist_mixed_positive_draft_v1(')]
    e50=donor_sources['20261125100106_complete_durable_e66_e50_utilts_err.sql']
    e50_constraint=e50[:e50.index('CREATE FUNCTION gridex_e66_intake.require_e50_original_v1(')]
    e50_resume=e50[e50.index('DO $resume$'):]
    unknown_point=donor_sources['20270120601000_e66_unknown_point.sql']
    unknown_point_constraint=unknown_point[unknown_point.index('ALTER TABLE gridex_e66_intake.registration_rejections\n'):
        unknown_point.index('\n\n-- An unresolved point belongs to its recipient.')]
    issuer_duplicate=donor_sources['20270120638001_utilts_received_sender_history.sql']
    issuer_duplicate_constraint=issuer_duplicate[issuer_duplicate.index('ALTER TABLE gridex_e66_intake.registration_rejections\n'):
        issuer_duplicate.index('\nDO $duplicate$')]
    assignment_constraint=''
    if collection15_schema:
        assigned=donor_sources['20270120676401_e66_product_not_assigned.sql']
        if assigned.count('ALTER TABLE gridex_e66_intake.registration_rejections\n')!=1:fail('assignment constraint is not unique')
        start=assigned.index('ALTER TABLE gridex_e66_intake.registration_rejections\n')
        assignment_constraint=assigned[start:assigned.index('\n\nDO $patch$',start)]
    collection16_tables=[]
    if collection16_schema:
        # National registrations have no grid area, and a rejected single series keeps its decision.
        for name,start,end in [
          ('20270120679287_company_brp_national.sql', 'ALTER TABLE gridex_brp_changes.registry_registrations\n', '\n\n-- Den godkända raden'),
          ('20270120679300_e66_single_series_rejection.sql', 'ALTER TABLE gridex_e66_intake.registration_rejections\n', '\n\n-- The reply says exactly'),
          # The company's own choice needs no document and no second person.
          *([('20270120680636_chosen_balance_responsible.sql', 'ALTER TABLE gridex_brp_changes.registry_registrations\n', '\n\n-- Ett val som gäller vid')] if collection19_schema else []),
        ]:
            source=donor_sources[name]
            if source.count(start)!=1:fail('current guard table change not unique: '+name)
            first=source.index(start);collection16_tables.append(source[first:source.index(end,first)])
    guard_tables=[]
    for name,bounds in current_guard_tables.items():
        for start,end in bounds:
            if donor_sources[name].count(start)!=1:fail('current guard table statement not unique: '+name)
            first=donor_sources[name].index(start);guard_tables.append(donor_sources[name][first:donor_sources[name].index(end,first)])
    move_out=donor_sources['20261125100127_qualify_planned_move_out_supply_close.sql']
    ack_guide=donor_sources['20261201100200_install_prodat_unused_ack_guide_edition.sql']
    ack_guide_bind=ack_guide[ack_guide.index('DO $owner$'):ack_guide.index('$owner$;')+len('$owner$;')]
    def strip_tx(src):
        # Run inside the single donor transaction: drop only the file's own top-level BEGIN;/COMMIT; lines.
        return '\n'.join(line for line in src.split('\n') if line.strip() not in ('BEGIN;','COMMIT;'))
    envelope_fix=strip_tx(donor_sources['20261201100400_fix_ediel_envelope_header_length_precedence.sql'])
    utilts_missing_bgm=strip_tx(donor_sources['20261202030001_ediel_syntax_negative_birth_utilts_unknown.sql'])
    statements='\n'.join(['BEGIN;',*mixed_sql,mixed_guard,e50_constraint,e50_resume,unknown_point_constraint,issuer_duplicate_constraint,assignment_constraint,*collection16_tables,*guard_tables,move_out,ack_guide_bind,envelope_fix,utilts_missing_bgm,*current_guard_replacements(),'COMMIT;',''])
    with (private/'current-reader-guard-donors.log').open('ab') as log:
        code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
            input=statements.encode(),stdout=log,stderr=log).returncode
    result={'status':'PASS' if code==0 else 'FAIL','exit_code':code,'donors':donor_receipts,
      'source_sha':receipt['checkout_sha'],'source_schema_sha256':sha(schema_source),
      'installed_sql_sha256':sha(statements),'mixed_catalog_object_count':len(mixed_keys)}
    receipt['current_reader_guard_donors']=result
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if code:sys.exit(code)

provider_status_name='gridex_apply_ediel_outbound_provider_status_v1'
provider_status_signature=provider_status_name+'(uuid, uuid, uuid, text, text, text, jsonb, uuid, uuid, uuid)'
provider_status_objects={
  ('public','FUNCTION',provider_status_signature):'cfd188c071649957a9265068171234c9ecd13aba28e9f897d22cb606dcb4eed3',
  ('public','ACL','FUNCTION '+provider_status_name+'(p_outbound_request_id uuid, p_company_id uuid, p_actor_id uuid, p_status text, p_external_reference text, p_failure_reason text, p_response_patch jsonb, p_grid_owner_request_id uuid, p_source_message_id uuid, p_ack_message_id uuid)'):
      'd4a48ee2057a5f6ecdc1843f188bb578a46adee10b6c132edb38fa8cb71c3882'}
provider_status_donor={
  'path':'supabase/migrations/20261123222300_apply_ediel_outbound_provider_status.sql',
  'mode':'100644','git_blob_oid':'594dbe68965afd82986dc78127e50312cbd1448a',
  'sha256':'124eb15a96321f28a77d6e4aee13b7d7498e85de50bf04b2ca10e5a6d21db840'}

def apply_provider_status_donor():
    # National Z08 calls this real RPC when applying prepared status. Keep the original native producer and qualify its missing RPC only.
    path=provider_status_donor['path']
    frozen={k:provider_status_donor[k] for k in ('mode','git_blob_oid','sha256')}
    data=(root/path).read_bytes()
    if receipt['root_source']['blobs'].get(path)!=frozen or hashlib.sha256(data).hexdigest()!=frozen['sha256']:
        fail('DB01 national producer provider-status donor bytes changed')
    if any(sha(expected.get(key,''))!=digest for key,digest in provider_status_objects.items()):
        fail('DB01 national producer provider-status ROOT function or ACL changed')
    if sql("SELECT to_regprocedure('public."+provider_status_signature+"') IS NULL")!='t':
        fail('DB01 national producer provider-status predecessor is not absent')
    with (private/'current-national-provider-status-donor.log').open('ab') as log:
        code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
            input=data,stdout=log,stderr=log).returncode
    receipt['current_national_provider_status_donor']={
      'donor':provider_status_donor,'status':'PASS' if code==0 else 'FAIL','exit_code':code,
      'source_sha':receipt['checkout_sha'],'source_schema_sha256':sha(schema_source)}
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if code:sys.exit(code)

# OPS-04 attaches its TRUNCATE guards to the canonical DB-05 callback, which BASE56 predates. Install only that callback and its exact ACL, byte-extracted from the frozen delivered DB-05 owner, never its broad
# company/customer delete/status/TRUNCATE triggers (those would change retained BASE surroundings and the BASE parent-delete proof).
forward_prerequisites={'supabase/migrations/20261019140000_ediel_ops04_controlled_live_evidence.sql':{
  'donor':{'path':'supabase/migrations/20261005130000_hard_delete_guard_companies_customers.sql','mode':'100644',
    'git_blob_oid':'1cf851fe9b9235cc626c2c028b7615026afd703a',
    'sha256':'ed92e54ee5c21c781d1e06260e5e7b0a1569ec2896f9e7af0b95f61f3dc5bc3d'},
  'statements':[['create or replace function public.gridex_guard_history_truncate_v1()','\n$function$;'],
    ['revoke all on function public.gridex_guard_history_truncate_v1() from public, anon, authenticated, service_role;',';']],
  'absent_before':'public.gridex_guard_history_truncate_v1()',
  'sql_sha256':'e2b209c12edc9c57c3d6f13f3b0da24524c9acbe9bb920571b674feb46eb827c',
  'catalog_keys':[('public','FUNCTION','gridex_guard_history_truncate_v1()'),('public','ACL','FUNCTION gridex_guard_history_truncate_v1()')]}}
prerequisite_keys=[key for spec in forward_prerequisites.values() for key in spec['catalog_keys']]
if any(key not in expected for key in prerequisite_keys):fail('forward prerequisite source object missing')

def apply_forward_prerequisite(target):
    spec=forward_prerequisites[target];donor=spec['donor']
    if receipt['root_source']['blobs'].get(donor['path'])!={key:donor[key] for key in ['mode','git_blob_oid','sha256']}:
        fail('forward prerequisite donor differs from frozen ROOT: '+donor['path'])
    data=(root/donor['path']).read_bytes()
    if hashlib.sha256(data).hexdigest()!=donor['sha256']:fail('forward prerequisite donor bytes changed: '+donor['path'])
    text=data.decode('utf-8');statements=[]
    for start,end in spec['statements']:
        if text.count(start)!=1:fail('forward prerequisite statement not unique: '+start)
        begin=text.index(start);statements.append(text[begin:text.index(end,begin)+len(end)])
    prerequisite_sql='BEGIN;\n'+'\n'.join(statements)+'\nCOMMIT;\n'
    if sha(prerequisite_sql)!=spec['sql_sha256']:fail('forward prerequisite extraction differs: '+target)
    if sql("SELECT to_regprocedure('"+spec['absent_before']+"') IS NULL")!='t':fail('forward prerequisite already present')
    with (private/'current-forward-prerequisites.log').open('ab') as log:
        code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
            input=prerequisite_sql.encode(),stdout=log,stderr=log).returncode
    receipt.setdefault('current_read_forward_prerequisites',[]).append({'before':target,'donor':donor,
      'sql_sha256':spec['sql_sha256'],'exit_code':code,'status':'PASS' if code==0 else 'FAIL'})
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    if code:sys.exit(code)

sc046_dependencies={'supabase/migrations/20261013141048_ediel_sc046_persistence_return_state_cb17b044.sql': '84602eca793c51180d838679e8019001bc0e9f1d82e2e6e8861ca2d404de5b34',
 'supabase/migrations/20261014211648_ediel_sc046_bound_newer_metering_correction.sql': '760b535d6b3e3d29cec87a4e19786b6713d47764e02d24a2c0cee848411e318b',
 'supabase/migrations/20261015003736_ediel_sc046_newest_metering_duplicate_guard.sql': '42743daf26ae39e2191f5b6762d49754bd09e33acb0266328e5761d16f9d52ff'}
current_reader_dependencies=[{'path': 'supabase/migrations/20261123195200_inbound_mailbox_bytes_digest.sql',
  'sha256': 'fe9f65d77b419a9ffee54841f6a209b6202e31688206d1c7ee0da76a13c3afa3'},
 {'path': 'supabase/migrations/20261123195300_atomic_verified_imap_intake.sql',
  'sha256': '09443e5ffd348141a830da5f88469a061731f832a539eb534f203e5067a76b4f'},
 {'path': 'supabase/migrations/20261123200100_bind_direct_e66_request_to_metering_receipts.sql',
  'sha256': '2171b36dd4b3e53721a8c9c390ae0ecf147e8b499efc036deb221e060fae7efc'},
 {'path': 'supabase/migrations/20261123201900_bind_e66_retry_to_current_reception.sql',
  'sha256': '60343cd59f49e3217c26508f6cabc9c1d5567bba26aeaa1f2494ffdf0cbdf2b4'},
 {'path': 'supabase/migrations/20261123203100_install_durable_e66_work_and_cutover.sql',
  'sha256': 'c67aab2f17291cfa17e5e3395d4393d430526873fa627935182ea7d78f4cffbc'},
 {'path': 'supabase/migrations/20261123204302_e66_accumulate_wire_segments_once.sql',
  'sha256': '59339761bc4abe7b5138df3bacebf836757e302a3d5c42f945b9479dddb6199e'},
 {'path': 'supabase/migrations/20261123204304_e66_linear_decimal_source_validation.sql',
  'sha256': '926f2fa851b914db703626920c2e4839dbcc61722f91f8cf8458a9a811bc3ab5'},
 {'path': 'supabase/migrations/20261123204310_e66_reuse_qualified_billing_source_bases.sql',
  'sha256': 'e8f6d05bcdb42b4b85fa5e7975085dc151d26c51f1533bb9d40c81ae69e7d80c',
  'scope': 'exact single stored_contract_v1 G-6 rewrite',
  'installed_sql_sha256': 'd537fc917d1b98ded95e3af0792bd931936375d1dfa0f1a77cd97b7c9b82861d'},
 {'path': 'supabase/migrations/20261123210700_register_ediel_e66_request_history.sql',
  'sha256': '6a5098c836957e22988f7512d1cc0edc68aa30165b7c91632f07e8dd3818ef5c'},
 {'path': 'supabase/migrations/20261123210800_enforce_ediel_e66_request_period_coverage.sql',
  'sha256': '1f1306f314f6db356900665fc40305d8cca3bbbbcfed2473e86e6e3397190065'},
 {'path': 'supabase/migrations/20261123212600_prioritize_just_expired_ediel_business_watches.sql',
  'sha256': '2b49fe0990d3ab428664cf92c03565d8c70f89544c37f25abb8dce1394ed5702'},
 {'path': 'supabase/migrations/20261123212700_prioritize_just_expired_ediel_method_watches.sql',
  'sha256': '8eb7d1ff12a288beaecaaacea64d3d0810c08b4a42a44e82548400f21b0fcb12'},
 {'path': 'supabase/migrations/20261123212800_complete_durable_e66_registration_rejections.sql',
  'sha256': '5887d6ddd5e97dc4ed5978d2439dd0e2a6282caf38222c572328cdd56474646c'},
 {'path': 'supabase/migrations/20261123215300_scope_e66_billing_to_sent_e73_period.sql',
  'sha256': '1ff4927871f92563b291c7da3f052f3f9e4be175922cdba15a1a8f307e7425db'},
 {'path': 'supabase/migrations/20261123215400_retain_durable_e66_history_without_request_effect.sql',
  'sha256': '5a4a75b112eab459f2a96d5b40008a722ac32f1c8a7eab99662a5d417ce46a20'},
 {'path': 'supabase/migrations/20261123222200_project_e66_billing_into_stockholm_months.sql',
  'sha256': '606ae33f8f24bc9289f67267c31efaf598f6b1569d45608d85a35e4036be18bc'},
 {'path': 'supabase/migrations/20261124012100_validate_e66_register_reading_time.sql',
  'sha256': 'd4a9bd1e33fb400a751c5259bd9d7b4c7fa287c92db99de28cc9367fa868397b'},
 {'path': 'supabase/migrations/20261124021000_complete_durable_e66_offset_conflict.sql',
  'sha256': 'b9abf3344301f284e2d6f3b2291fb951a960938f8f76023d6c3916764ed4a04e',
  'scope': 'complete source donor inside one transaction',
  'installed_sql_sha256': 'c689e97d7473ce6b039cb4c31ca50c64ce1f321072fae3572735345c908b0271'},
 {'path': 'supabase/migrations/20261124023900_portal_verified_supply_ends.sql',
  'sha256': '1069dcccc590d76fe0ce24f47400be5d83decc079d695c058c3cbb224db9aaa3',
  'scope': 'exact 2 source projection functions and owner/ACL blocks',
  'installed_sql_sha256': 'b735d64402f093d6b973e9ba0619e63c0b48844c8f2921817415b0ccf83d5671'},
 {'path': 'supabase/migrations/20261124055200_accelerate_ediel_wire_ingest.sql',
  'sha256': 'd7bbfa968657ddd0b7aca402a9661428afc5ab9e99e58c5755c1848a0975af95'},
 # S1-E (PR #1331, step-1 schema batch PR #1336): the Z03 power-of-attorney send gate and the normalised Swedish identity change four writer and three reader definitions and add the identity functions.
 {'path': 'supabase/migrations/20261208550000_supplier_switch_power_of_attorney_send_gate.sql',
  'sha256': '89c115404523f7850ca7cb5cbdf20c442413653c83b199aa2cb09d7d591ed5fa'},
 {'path': 'supabase/migrations/20261208560000_swedish_identity_normalisation_and_web_poa_provisioning.sql',
  'sha256': '7a5e52b5edb5033593631a14f86f1f8c25c7562710dd4569eeb57a72d91ed6f9'},
 # Train PR #1362 (0d15cf19), approved under the DB01 ownership mandate: the duplicate-response SG3 per object (require_wire_v1), the Z14 holiday shift (mutate_v1 and the new shift_due_to_business_day_v1) and TF-15
 # (mutate_before_requested_method_original_v1, require_binding_v1) change four writer definitions and add one.
 {'path': 'supabase/migrations/20261212200100_ediel_duplicate_103_object_groups.sql',
  'sha256': '61b62c677834549297eb36243fe9149eb0be1add35178760c800b10873f8d366'},
 {'path': 'supabase/migrations/20261212300100_ediel_z14_watch_holiday_shift.sql',
  'sha256': '6e1262e88073ff1b3c9254a9e78448e4a6f80cffa0c92f79b986160d8fe034e9'},
 {'path': 'supabase/migrations/20261212300300_ediel_method_watch_later_of_receipt_and_validity.sql',
  'sha256': '5311e3ac2f34e20976c91cad71f0ccb616ec29c4b12ee46fa40b8937cb929481'},
 # Guard dependencies of 0d15cf19 (same mandate): Z03C send while possible (context_v1) and Z13 period from grid confirmation (evaluate_request_period_v1, current_request_timing_v1); run 48683924054 (job 149641621980)
 # failed guard qualification on exactly these two bodies without them.
 {'path': 'supabase/migrations/20261213100000_ediel_z03c_send_while_possible.sql',
  'sha256': 'fce3435a879b28590735c34b52f47f5da0269684163dadec3328cc86db6a433b'},
 {'path': 'supabase/migrations/20261213100300_ediel_z13_period_from_grid_confirmation.sql',
  'sha256': '1328965fcf35fdb957493a828fbd71f81daa017fa5630abfd05c177751db5a99'},
 # Runtime dependency of lib/cis/db-shared.ts (containment run on 6806367c6 failed without the table): customer_protected_identities and its inert guard removal; outside the writer closure.
 {'path': 'supabase/migrations/20261213100100_customer_protected_identities.sql',
  'sha256': 'ea1a7e98ef9e4d1559022cdd8aa1310ff0b398d8fc8a169a4def789ca683e334'},
 {'path': 'supabase/migrations/20261213104100_customer_protected_identities_drop_inert_guard.sql',
  'sha256': 'f90c850c7f2136d2bef7e8b77302f38a10d297e9d812ffcbad4c6190be0db5ec'},
 # customer_legal_records: the national rescission fixture (scripts/helpers/nationalRescissionNative.ts) records the social-services notice as a tenant row; containment run 48705759980 failed without the table.
 # Table, RLS and retention functions only; outside the writer and guard closures.
 {'path': 'supabase/migrations/20261212510000_customer_legal_records.sql',
  'sha256': '0b385f3f8619f1de44d5b45c88651e3bbaa8d29d5e1dba8889f0e3f901bedc14'},
 # The inbound split child RPC (gridex_ediel_split_interchange_child_v1), called by lib/inbound-mail/edielInboundProcessor.ts, which the national rescission fixture reaches; only
 # inbound_email_messages/attachments and companies. Outside the writer and guard closures.
 {'path': 'supabase/migrations/20261213200100_ediel_interchange_split_child_per_unh.sql',
  'sha256': 'b2beec1e85ad980eaceff9717c2601a16c8c0376713b5a539b8676a28c8b56fb'},
 # ediel_rule_log_measurements, read by lib/ediel/db.ts and written by the UTILTS inbound processor, both reached by the containment suite. Only the table, indexes, grants and RLS policies: the classification row
 # and the retention bound/purge function need the step-4 retention tables outside the DB01 replay.
 {'path': 'supabase/migrations/20261213510000_ediel_rule_log_measurements.sql',
  'sha256': '74ce664d6e15ff4aa4af7bbf1ca2b4968bbc58140efae3cc8f81e59a3087a6b7',
  'scope': 'exact table, index, grant and RLS prefix before the classification row',
  'installed_sql_sha256': '100be1d9791f3ba7a882bbef3031b961d83bc7689bd52e5646618b22d5d8c27b'},
 # Decision table read by the current guard body gridex_unattributed_intake.selection_v1 (3f59de29). Same bounded prefix as above: the guard body itself comes from the frozen ROOT catalog, not from here.
 {'path': 'supabase/migrations/20261223340000_ediel_held_packaging_contrl_release.sql',
  'sha256': 'd65488d2137a7073d3d2bdb1398f1ab14633b8a16471e4c60fdc03ae74370cd0',
  'scope': 'exact table, index, grant and RLS prefix before the classification row',
  'installed_sql_sha256': 'f5ccdac044f5939610c3e0df3a31242857e5f9dd07611a22ddc9deaf14f1e933'},
 # Columns read by lib/cis/db-shared.ts; native run 51047491249 failed two cases on the missing customer_protected_identities.grid_owner_id. Outside the writer and guard closures.
 {'path': 'supabase/migrations/20261223500000_customer_protected_identity_grid_binding.sql',
  'sha256': '6cdf0b27a5ea9e75de493abf21af2804859456193560552f44cf0f98346d5894',
  'scope': 'exact binding columns, constraints, indexes, grant and company check of customer_protected_identities',
  'installed_sql_sha256': 'abeb939612cdd22a065b4d3f86a50adf247aa24498738e624e0c3e97ac236b42'},
 # C01/C05: the national rescission fixture records the same-day disconnection review through the production writer, and the Z08H queue reads it back (lib/customer-legal/disconnectionReview.ts). Native job 157703165126
 # failed without gridex_record_customer_disconnection_review_v1. The statements below give the final table and writer. The payment demand (consumers only), the complaint function (supplier termination) and the three
 # policies for signed-in sessions that need the gridex_protected_customers register are not part of this chain, which reads and writes as service_role. Outside the writer and guard closures.
 {'path': 'supabase/migrations/20261222200000_customer_disconnection_reviews.sql',
  'sha256': 'b16d23c658357c27c7e70101e367dc0892dc6342e72e7decda554b0701feafa3',
  'scope': 'exact table, index, grant and RLS statements before the classification row',
  'installed_sql_sha256': '297da2e14511bf30b4e7813f2e4c4003c977228ea42eed7be661dc0f0d1c81dc'},
 {'path': 'supabase/migrations/20261222200100_customer_disconnection_review_rule.sql',
  'sha256': '34a4b4ecb4f5984db3e0810708ee3ff2a3e721f8dbe0cd0eef9b2978974f217e',
  'scope': 'exact derived rule column',
  'installed_sql_sha256': '0ff3065b4b8ea12c13b206ae80f916285ec340c80aa938dcd60fb7cb5ef76ce7'},
 {'path': 'supabase/migrations/20261222200400_customer_disconnection_assessment.sql',
  'sha256': '1812825a8f2a44009d9da1d51a562acbfab1d3187f9ae1f182aee6cc95b2f99d',
  'scope': 'exact assessment columns and constraints, and the supersession index, of customer_disconnection_reviews',
  'installed_sql_sha256': 'a5837a86e13544b981b61bda85770bfe351218861f8080a93cf7980cffb90c0f'},
 {'path': 'supabase/migrations/20261223560000_protected_customer_review_followup.sql',
  'sha256': 'ebbd3f9297558e8764f3c3c950c3119cf22505aec8004c9931b351c961026dc4',
  'scope': 'exact final gridex_record_customer_disconnection_review_v1 with its grants',
  'installed_sql_sha256': '9ebcbce6bf8c4c7b2d6fedd8eda6035e92a706fb6231d1a683bbb1bd9ae4c100'},
 {'path': 'supabase/migrations/20261223800000_complaint_block_review_all_users.sql',
  'sha256': 'd6b5d5916824bba715493b579139278ec08d6c2fab615a948cba47cdd958898a',
  'scope': 'exact nullable municipality_code',
  'installed_sql_sha256': 'c9590c13fe2a574af5c613cf1e61fdaa4f0ad522d094fec5270bd73ece1ae39e'},
 # Protection class read by lib/cis/db-shared.ts and lib/ediel/transport/index.part-2.ts, with the unique index per class. The functions of the same migration need the gridex_protected_customers register and
 # are not part of this chain. Outside the writer and guard closures.
 {'path': 'supabase/migrations/20261226600000_protected_person_across_merged_cards.sql',
  'sha256': 'd480a4a8421d52973e1d31cd8e9f57c5c1611c6d1edbca6c3851d1d130155f02',
  'scope': 'exact protection_class column, class constraint and unique index of customer_protected_identities',
  'installed_sql_sha256': '8efe8b5254133ce43feda1093c1f83f16dd43657f7b2359b9f6384c4161b91d3'},
 # Receipt table read by the current guard body gridex_received_sources.committed_supply_receptions_v1 (1dffd96a). The guard body itself comes from the frozen ROOT catalog, not from here.
 {'path': 'supabase/migrations/20261227000000_ediel_supply_reception.sql',
  'sha256': 'ec7d9cdea9429d6a3d12a927dbea214343884ddb4930ef91cbbe39efff50e1c3',
  'scope': 'exact supply_reception_receipts table with its RLS, grant and immutability triggers',
  'installed_sql_sha256': '3145698d6dcfae5277e58308c2d7c9d63b7a6707aff254cb7fe78b8cd2f42b5b'},
 # The registered rescission that the Z08H fixture (scripts/helpers/nationalRescissionNative.ts) records and the 86d9716a guards read: BASE56 does not yet allow its event type.
 {'path': 'supabase/migrations/20261221200000_ediel_t26_supplier_termination_anchor.sql',
  'sha256': 'bde3ab8ad58bb7d0076b679a19fec101482ab2e15c14356c45767488c2b7b317',
  'scope': 'exact event type constraint of customer_contract_events',
  'installed_sql_sha256': '90b9902369ce9089a40d58cbbbf5014fd7a18961f14e285e06880f1e9cca7ca8'},
 # Tables and columns read by the 86d9716a guard bodies. The bodies come from the frozen ROOT catalog, not from here.
 {'path': 'supabase/migrations/20261226700000_registered_supply_basis.sql',
  'sha256': 'd8b761feda13fe2c408a1593d400b61419174d3bda68905f89c257e0a16562df',
  'scope': 'exact registry_registrations and registry_registration_reviews tables with RLS, grants and immutability triggers, the registration columns of registry_grounds, and the registered columns of the rescission mandates and reviews',
  'installed_sql_sha256': '0960ff128f604c0a3ff5b89cc62212dba081173b3582a4e60e5055ee3b03b57b'},
 # Tables read by the 2c968466 guard bodies. The bodies come from the frozen ROOT catalog, not from here. own_party_v1 reads ediel_agt_readiness, which BASE56 lacks: the complete migration that creates it, then its
 # portal columns. The trigger that guards writes to them needs the new-business gate and is not part of this chain, which never writes the table.
 {'path': 'supabase/migrations/20261202061200_ediel_operations_tables_replay_completeness.sql',
  'sha256': 'a64a9462a120b4b47831a743c0328476165ef73ab6fe3d3bbe584aed1880f3bd'},
 {'path': 'supabase/migrations/20261226400000_company_new_business_gate.sql',
  'sha256': 'e39471d991d313475b209f2c23df88eccfd50e968263c56e07d37bfc909f8baf',
  'scope': 'exact portal columns, constraints and comments of ediel_agt_readiness, and the settings table of the new business gate',
  'installed_sql_sha256': 'a4063d9810c9481c098c65dd2f9a19434999ce7f414b4935837ba3d34b88aad2'},
 # is_wrong_recipient_erasure_v1 reads the immutable erasure receipts.
 {'path': 'supabase/migrations/20261227300000_ediel_wrong_recipient_erasure.sql',
  'sha256': 'e7152fd688c0f5c5149a1b018e771a72ff043f08cef5d8d26563cad1d0fa9778',
  'scope': 'exact wrong recipient erasure receipt and failure tables with RLS, grants, indexes and immutability triggers',
  'installed_sql_sha256': 'fff460d81e111fe967e5eacc69c0fdfab09ea4276e297c9a909d59ec064f2fed'},
 # Tables read by the 1017ed72 guard bodies, and the approval constraint that ROOT has on ediel_agt_readiness.
 {'path': 'supabase/migrations/20261230800000_ediel_held_permission_answer.sql',
  'sha256': '83383ef48eb9bd159ab4b2446d37b6770d3b5ed491f6bef2c2dd6c77e719e292',
  'scope': 'exact held permission answer receipt table with RLS, grants and immutability triggers',
  'installed_sql_sha256': 'ed7091b71b8b29425dc38ea3efac6e5ea9c8cbf0a86bbf6d1de2056c1712916c'},
 {'path': 'supabase/migrations/20261231000000_ediel_close_history_permission_locally.sql',
  'sha256': '99c0b40793c5b394aff269c56b16d90fcb3c2ff6d83447f809678efa671ec79f',
  'scope': 'exact local closure table of history permissions with index, comment, RLS, grants and policy',
  'installed_sql_sha256': '61abcc7d44a33e025bd5ae882c177ce484dfdbaed971e559fa6caa161a9653f4'},
 {'path': 'supabase/migrations/20261231870000_ediel_portal_proof_super_admin_approval.sql',
  'sha256': '513af0192d3a598968f5533ee26c2a8831de24c25ea83061f22c2645d33d2cc7',
  'scope': 'exact approval constraint of ediel_agt_readiness',
  'installed_sql_sha256': 'd5b6f1802a895d29a19fc486a076216c140966ea989b5402b82a3ae9162c56ca'},
 # What the ec059ee5 guard bodies read and BASE56 lacks. The bodies come from the frozen ROOT catalog, not from here. The rule register with its last edition, which is complete in itself, then the tables and columns. The two energy sharing
 # tables have three policies each for signed-in sessions, which need registers outside this chain. The chain reads them only inside definer functions, and without a policy a signed-in session reads nothing.
 {'path': 'supabase/migrations/20261208610000_ediel_rule_editions.sql',
  'sha256': '34f6d793c308cffb6688481320a805b1359dd9b5ae4a22332d682b9fc287a682'},
 {'path': 'supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql',
  'sha256': '2dd315c681235fe917b8867a06177c404ec6cd4547b3ef26e8eee40df5d69efb'},
 {'path': 'supabase/migrations/20261208700000_ediel_energy_sharing_manual_cases.sql',
  'sha256': 'f3fdfe484f2f128607010b027289df461522a204b77e43c3ed95a27d25b767ef',
  'scope': 'exact energy_sharing_cases and energy_sharing_case_points tables with indexes, RLS and grants, without the policies for signed-in sessions',
  'installed_sql_sha256': '963fff0f95ef32c313cc4120b46ba72e70a2528aa7ecf6ce224147f220625890'},
 {'path': 'supabase/migrations/20261230600000_energy_sharing_v_requests.sql',
  'sha256': '646f91a23c58a0a382b9dabe537d9bff91b112e70d0c6ae3c9cc9f7618dd17f2',
  'scope': 'exact energy_sharing_service_links table with index, RLS and grants, without the policies for signed-in sessions',
  'installed_sql_sha256': '3e633181bdc6272d0cf33d2727d3a273d403c223e4dcc8df8af3993c4a1de9db'},
 {'path': 'supabase/migrations/20261229000000_ediel_production_direction_and_consumption_link.sql',
  'sha256': 'f71c88591d2993ddaaf4440a9df95b049ec40d572ea0ccba3e26ba18ea3d37bd',
  'scope': 'exact consumption point columns, constraints, comments and indexes of metering_points',
  'installed_sql_sha256': 'f4538573228bcae718e1573e19daa695edb1715ef8fdaec1d70cd17667348485'},
 {'path': 'supabase/migrations/20261229500000_ediel_production_receipt_obligation.sql',
  'sha256': '257a02a3a390fd38959411d626817d1c38c3ec3787a54ae511882cbba5e95b73',
  'scope': 'exact received ground columns, constraints, comments and indexes of regulated_supply_ground_versions',
  'installed_sql_sha256': '4b46b6e2de4f83a688e8358745ee51c9fcaf2bc57f63ba10ab867207825b5482'},
 {'path': 'supabase/migrations/20261223400000_ediel_grant_revocation_legal_time.sql',
  'sha256': 'ed79baaee211028c9e6e37eeea03ebcc640518041305cb82c95a8825a741e53e',
  'scope': 'exact revocation basis table with index, comment, RLS, grants and policies',
  'installed_sql_sha256': '34e23dc7a8c238c3629f7e340a432f4cbf29699633c59b3674598878efd7e2d3'},
 {'path': 'supabase/migrations/20261211000500_permission_day_boundary_and_erasure.sql',
  'sha256': '1de1ff680d1f9627384bfa742dc2208022ee8f76116bb21bb19c2c30b6ee87e9',
  'scope': 'exact erasure columns and comments of metering_permissions',
  'installed_sql_sha256': 'd92b6581133eaf942cb208bc0c9bc0034ebfeb9691f8815e6bbc0f6c1b7f4ce6'},
 {'path': 'supabase/migrations/20261231884000_ediel_production_evidence_sources.sql',
  'sha256': 'aeaa2eefab38e2c0220007e2876a0d093e1715ceba4f3b3d70c0496fc12f51dc',
  'scope': 'exact platform evidence table with RLS, grants and append-only trigger',
  'installed_sql_sha256': '312b54ab7b3572548b74af49a79b8c14eb12b47fd7ceee5bde4fc13ba472ecde'},
 {'path': 'supabase/migrations/20261208722000_ediel_transport_agent_agreement.sql',
  'sha256': 'c6f460dbc412b2137587ecc0fed88a2f562f2d01f47d99e23628b9d51c171949',
  'scope': 'exact agreement columns of tenant_counterparty_relations',
  'installed_sql_sha256': 'ead64a2788db772be0190b869d104e5131924aff30793b934419a27b86454785'},
 {'path': 'supabase/migrations/20270103150000_ediel_file_contrl_every_family.sql',
  'sha256': 'baf8341e889991e77dd44bc0333a4b0cde6f3fdbf3066ec3877cd24d46f4118d',
  'scope': 'exact family constraint of technical_births and repeated_files table with RLS, grants and immutability triggers',
  'installed_sql_sha256': '11280100da3679d0a41e1c237417bb4fa4d46f6709aab0d02c4746c408aba433'},
 {'path': 'supabase/migrations/20270103400000_ediel_z03h_bilateral_agreement.sql',
  'sha256': '8766b772020fef32022cf8487ccff5942cd66a40ad30c4557d57ac75b9e6b231',
  'scope': 'exact start_h_decisions table with index, RLS, grants and immutability triggers',
  'installed_sql_sha256': '0634288d0ee30d5fe52a93f1b1ec451862c5e24e4258420d073595a37c863cfd'},
 # The disconnection review again, as the shared fixture's lib/customer-legal/disconnectionReview.ts writes and reads it: the day of the municipality's answer with its final writer, then the check of an unanswered notice.
 {'path': 'supabase/migrations/20270120280000_customer_disconnection_response_day.sql',
  'sha256': '4dfb37ce33deff39160b7e8d9561e21cf67a6c9f7c9dde2358524e35b2f8f95c'},
 {'path': 'supabase/migrations/20270120280001_customer_disconnection_silence.sql',
  'sha256': '40ae3607d064496d6158947db78e5651d421b412c256b11545f8ccba8f43cedb'},
 # What the 3ebb69f0 guard bodies read and BASE56 lacks: one column and two private tables.
 {'path': 'supabase/migrations/20261208802000_ediel_requeue_wire_references.sql',
  'sha256': 'f2ca894aac02ee4f3cb8035b561fd8637f937bbc171a9c3a0713620cf06dfbee',
  'scope': 'exact requeue_of_message_id column, foreign key and index of ediel_messages, and the predicates which name it',
  'installed_sql_sha256': '97dfb531f9a6b2e7a2fac082fa4e8026c65878c5586c1d2e95052f64bc91ddc8'},
 {'path': 'supabase/migrations/20270120541600_late_supply_ground.sql',
  'sha256': '9c0a542ac53ba3e1f6ca88d2366299bfb5bf8a866060d78d3bc3dd4530f10c65',
  'scope': 'exact late_links table with RLS and grants',
  'installed_sql_sha256': '30b35b9f396f4f45f5a8ddafdaa515d77bbb30ffca5ac1197bd369fe7ce398a5'},
 {'path': 'supabase/migrations/20270120566001_prodat_renew_unsent_header.sql',
  'sha256': 'dff3385c4260aae2ed355758381118674cc9ea0135f12ac41ea21f6f7bbe5ec2',
  'scope': 'exact renewals table with RLS, grants and immutability triggers',
  'installed_sql_sha256': '8a36d2162a6b723d40a10a41138fc848e49071a768f82423f5f47d6862f8ef06'},
 # What the 256f9fae guard bodies read and BASE56 lacks: one private table and one index.
 {'path': 'supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql',
  'sha256': '841a4c1abc57fa15585adb7c254b80d703115851cbfde0ee350b1833ed4d4a24',
  'scope': 'exact prepared_readings table with RLS, grants and its end trigger, and the unique index of the answer review task',
  'installed_sql_sha256': '32e908447b2b0e6e76cf4b258e44754b8e1a2608576121d3d8655a07885ffb3f'},
 # What the 46c086d9 guard bodies read and BASE56 lacks: four private tables, and what fills them.
 {'path': 'supabase/migrations/20270120633001_imported_contract_pdf_archive.sql',
  'sha256': '9c502a6fd6c82a926eac261744520fcb1f8f5b144bae22e717c29ec8411c2ea5',
  'scope': 'exact gridex_contract_archive schema and imported_pdf_proofs table with RLS and closed grants',
  'installed_sql_sha256': '0046d9eea3d5b9d4a9e3f148c06b66ac8670617e6c9bff9fdff32da6e0ceeae5'},
 {'path': 'supabase/migrations/20270120638001_utilts_received_sender_history.sql',
  'sha256': '80f6d0ebe4a07546357f763aea9fb2ab109f2fa5ae18bccffe6291c15a5883d1',
  'scope': 'exact sender_checks column, first_number, receipt_authority and mail_assessment with RLS, closed grants and immutability triggers, and the triggers that fill them',
  'installed_sql_sha256': 'a2aef74bf93b49934179ff97dc942ebf5fdc2b5726dad18cf4d04076be66d506'},
 # What the 2e273fc7 guard bodies read and BASE56 lacks: the S mode of energy sharing, the attestations and the requeues of one file.
 {'path': 'supabase/migrations/20261222100000_ediel_smode_request_ledger.sql',
  'sha256': '64ea5d027f071bc265bd00c29559d88470f3743989a653e06c8c8d4c7b259570',
  'scope': 'exact activation and request tables of S mode with indexes, RLS and grants, without the policies for signed-in sessions',
  'installed_sql_sha256': 'cfc5a48d512d081e30ed2b3840040f2a045b5b7c4984ef2d9ad7301a75da091e'},
 {'path': 'supabase/migrations/20261222100100_ediel_smode_responses.sql',
  'sha256': '3a78719cf0ce2c83f68575e2411f7356e0ba955c8a673569275c9576a4da868d',
  'scope': 'exact relation table of S mode with indexes, RLS and grants, without the policies for signed-in sessions',
  'installed_sql_sha256': 'bec99852f95425f7ac663da29c9381646f924e938c487ba391b56dfd5627d056'},
 {'path': 'supabase/migrations/20270120430000_sharing_repeats.sql',
  'sha256': '23e4dea765ac4de29fc95147148c2fa3bc8fab9fb08cb06d872feb22a091778c',
  'scope': 'exact request_points column of the S mode requests',
  'installed_sql_sha256': '67f8807b0249357fe4b08cf8eae5b063e3ce18d52604ddf4021a8651d96b9ee7'},
 {'path': 'supabase/migrations/20270120655001_production_attestation.sql',
  'sha256': '3cb44d5070656e1d99ad26df7b58523fe26a509ab17fc2d9b6deca6bdd5f0f4a',
  'scope': 'exact production_attestations table with RLS, closed grants and its history trigger, and the platform evidence constraints',
  'installed_sql_sha256': 'b3e4f7c46ecd7146d13e8e6ea27fa9c61ac4c50b6add2a856453220bb0ac0fd4'},
 {'path': 'supabase/migrations/20270120665001_ediel_requeue_keeps_origin.sql',
  'sha256': 'c894aae49fad713270b5018124aeffb2f171e5e5ccf2caa4924a9c0a498b0db9',
  'scope': 'exact same_file_requeues_v1 table with index, RLS and closed grants',
  'installed_sql_sha256': '8b24b466478955f8ba326c14f495d3ee9f4e56ae69a16d71a292463e8bf2e81b'},
 {'path': 'supabase/migrations/20270120678001_e66_answers_per_series.sql',
  'sha256': 'b705c4834421bf0ddbbc7adcc95bb93744db39fea0d23b505c5db89cd76da150',
  'scope': 'exact kept_readings table, indexes, RLS, storage and grants, plus the version column on prepared_readings',
  'installed_sql_sha256': 'edf4dc42af5e3381b59b090147b9d80d98f941ab9ee0e4182c1124eb8a4f25d9'},
 # What the 2cc69f70 guard bodies read and BASE56 lacks: the approved registry files.
 {'path': 'supabase/migrations/20270120679240_registry_review_archive.sql',
  'sha256': '7292c11abb37d7c0068b57e62d8682c7bb091b12c1fbf1fcd4b16c355f45c7a1',
  'scope': 'exact xml_previews table with RLS, closed grants and immutability triggers',
  'installed_sql_sha256': '2efc4c96cb62bb096e9d19abfb64164b95656661c860c65e77da87820803ece1'},
 {'path': 'supabase/migrations/20270120679241_registry_file_decision.sql',
  'sha256': '7264c373c9690ae9d36de7fd6f1cea79393e5dfe5303f737306298b312a05ac1',
  'scope': 'exact xml_file_decisions table with RLS, closed grants and immutability triggers',
  'installed_sql_sha256': 'dd343cdd9eeb5c46b9c12c89de2da6eeae2ad1b25f8f0052adc94a1f1289ebd3'},
 {'path': 'supabase/migrations/20270120679242_registry_publication.sql',
  'sha256': '2c6e29d090c0c882d9a07c33419038685b53baf4e34b76a549250087c892803a',
  'scope': 'exact publication_plans table with RLS, closed grants and immutability triggers',
  'installed_sql_sha256': '352e4a845fa0c47c7ba8b9d879e9ee280c88b7a66e339a4c898098f2051879ec'},
 {'path': 'supabase/migrations/20270120679246_registry_approved_source.sql',
  'sha256': '5a581fe37c9631219588a0b5dd9cdeb6479f2b6e05170ae60e89329b59941d6a',
  'scope': 'exact electricity_sources table with RLS, closed grants and immutability triggers',
  'installed_sql_sha256': 'fc9d9242710e4e4fce27aeb8d97e85218febbe338668763cbfb2ea48cb39390b'},
 # What one cc63930d guard body reads and BASE56 lacks: the answers that a person has chosen.
 {'path': 'supabase/migrations/20270120680540_answer_grid_owner.sql',
  'sha256': '0304077503f188f344bdf81099d274400d491864e2242cbb39558fd131513608',
  'scope': 'exact ediel_answer_choices table with its indexes, RLS and grants, before the classification row',
  'installed_sql_sha256': 'f8eea80c670cffc4126bb49276d838c4a97cb275761496a4af4c0908a848b2de'}]

# Statements taken verbatim from a dependency: each start is unique, each end is the first one after it.
dependency_extracts={
  'supabase/migrations/20261222200000_customer_disconnection_reviews.sql':[('CREATE TABLE public.customer_disconnection_reviews (','\n\nINSERT INTO public.platform_table_classification')],
  'supabase/migrations/20261222200100_customer_disconnection_review_rule.sql':[('ALTER TABLE public.customer_disconnection_reviews\n  ADD COLUMN action_rule','\n\nCREATE OR REPLACE FUNCTION')],
  'supabase/migrations/20261222200400_customer_disconnection_assessment.sql':[('ALTER TABLE public.customer_disconnection_reviews\n  ADD COLUMN cause','\n\nCREATE TABLE public.customer_payment_demands'),
    ('CREATE INDEX customer_disconnection_reviews_superseded_by_idx','\n\nALTER TABLE public.customer_payment_demands')],
  'supabase/migrations/20261223560000_protected_customer_review_followup.sql':[('CREATE OR REPLACE FUNCTION public.gridex_record_customer_disconnection_review_v1(','\n\nCREATE OR REPLACE FUNCTION public.gridex_record_customer_payment_demand_v1(')],
  'supabase/migrations/20261223800000_complaint_block_review_all_users.sql':[('ALTER TABLE public.customer_disconnection_reviews ALTER COLUMN municipality_code DROP NOT NULL;','\n\n-- Hindren enligt 9 kap.')],
  'supabase/migrations/20261226600000_protected_person_across_merged_cards.sql':[('ALTER TABLE public.customer_protected_identities\n  ADD COLUMN protection_class',"\n\nUPDATE public.permissions SET name = 'Hantera skyddade kunder'")],
  'supabase/migrations/20261227000000_ediel_supply_reception.sql':[('CREATE TABLE IF NOT EXISTS gridex_received_sources.supply_reception_receipts (','\n\n-- Kvitton från en avslutad transaktion')],
  'supabase/migrations/20261221200000_ediel_t26_supplier_termination_anchor.sql':[('ALTER TABLE public.customer_contract_events DROP CONSTRAINT customer_contract_events_event_type_check;', '\n\n-- Registrerar leverantörens uppsägning')],
  'supabase/migrations/20261226700000_registered_supply_basis.sql':[('CREATE TABLE gridex_brp_changes.registry_registrations (', '\n\n-- Den enda aktiva, verifierade marknadsaktören'),
    ('ALTER TABLE gridex_supply_rescission.mandates ADD COLUMN registered_termination', '\n\n-- Sidan i ett fullständigt intyg')],
  'supabase/migrations/20261226400000_company_new_business_gate.sql':[('ALTER TABLE public.ediel_agt_readiness\n  ADD COLUMN portal_status text,', '\n\n-- Rollen skrivs på flera sätt'), ('CREATE TABLE public.ediel_new_business_gate_settings (', '\nINSERT INTO public.platform_table_classification')],
  'supabase/migrations/20261227300000_ediel_wrong_recipient_erasure.sql':[('CREATE TABLE IF NOT EXISTS gridex_unattributed_intake.wrong_recipient_erasures (', '\n\n-- Undantaget i spärrarna.')],
  'supabase/migrations/20261230800000_ediel_held_permission_answer.sql':[('CREATE TABLE gridex_received_sources.permission_held_answer_receipts (', '\n\n-- Ett fel i svaret eller larmet')],
  'supabase/migrations/20261231000000_ediel_close_history_permission_locally.sql':[('CREATE TABLE IF NOT EXISTS public.ediel_history_permission_local_closures (', '\n\nINSERT INTO public.platform_table_classification')],
  'supabase/migrations/20261231870000_ediel_portal_proof_super_admin_approval.sql':[('ALTER TABLE public.ediel_agt_readiness DROP CONSTRAINT IF EXISTS ediel_agt_readiness_two_persons_check;', '\n\n-- Varje ställe byts')],
  'supabase/migrations/20261208700000_ediel_energy_sharing_manual_cases.sql':[('CREATE TABLE public.energy_sharing_cases (', '\n-- Läsning kräver både åtkomst'), ('CREATE TABLE public.energy_sharing_case_points (', '\nCREATE POLICY energy_sharing_case_points_company_read')],
  'supabase/migrations/20261230600000_energy_sharing_v_requests.sql':[('CREATE TABLE public.energy_sharing_service_links (', '\nCREATE POLICY energy_sharing_service_links_company_read')],
  'supabase/migrations/20261229000000_ediel_production_direction_and_consumption_link.sql':[('ALTER TABLE public.metering_points\n ADD COLUMN consumption_point_reference text,', '\n\n-- The two facilities arrive in any order')],
  'supabase/migrations/20261229500000_ediel_production_receipt_obligation.sql':[('ALTER TABLE gridex_received_sources.regulated_supply_ground_versions\n ADD COLUMN ground_kind', '\n\n-- The register count is left out')],
  'supabase/migrations/20261223400000_ediel_grant_revocation_legal_time.sql':[('CREATE TABLE IF NOT EXISTS public.ediel_grant_revocation_bases (', '\n\nINSERT INTO public.platform_table_classification')],
  'supabase/migrations/20261211000500_permission_day_boundary_and_erasure.sql':[('ALTER TABLE public.metering_permissions ADD COLUMN IF NOT EXISTS data_erase_at timestamptz;', '\n\n-- Tillståndets upphörande')],
  'supabase/migrations/20261231884000_ediel_production_evidence_sources.sql':[('CREATE TABLE gridex_ediel_readiness.platform_evidence (', '\n\n-- Registrerar eller återkallar ett plattformsbevis')],
  'supabase/migrations/20261208722000_ediel_transport_agent_agreement.sql':[('ALTER TABLE public.tenant_counterparty_relations\n  ADD COLUMN IF NOT EXISTS edi_agreement_reference text,', '\n\nDO $do$\nBEGIN\n  IF NOT EXISTS (SELECT FROM pg_constraint')],
  'supabase/migrations/20270103150000_ediel_file_contrl_every_family.sql':[('ALTER TABLE gridex_unattributed_intake.technical_births DROP CONSTRAINT', '\n\nCREATE FUNCTION gridex_unattributed_intake.is_repeated_v1')],
  'supabase/migrations/20270103400000_ediel_z03h_bilateral_agreement.sql':[('CREATE TABLE gridex_bilateral_prodat.start_h_decisions (', '\n\n-- Underlaget som servern arkiverar')],
  'supabase/migrations/20261208802000_ediel_requeue_wire_references.sql':[('ALTER TABLE public.ediel_messages ADD COLUMN IF NOT EXISTS requeue_of_message_id uuid;', '\n\n-- 4. Eget ägarvittne')],
  'supabase/migrations/20270120541600_late_supply_ground.sql':[('CREATE TABLE gridex_regulated_supply.late_links (', '\n\n-- Samma tidsvillkor')],
  'supabase/migrations/20270120566001_prodat_renew_unsent_header.sql':[('CREATE TABLE gridex_ediel_header_negative_birth.renewals (', '\n\n-- Read paths may request')],
  'supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql':[('CREATE UNLOGGED TABLE gridex_utilts_binding.prepared_readings(', '\nCREATE FUNCTION gridex_utilts_binding.prepared_reading_v1('), ('CREATE UNIQUE INDEX customer_operation_tasks_ediel_answer_review_uidx', '\n')],
  'supabase/migrations/20270120633001_imported_contract_pdf_archive.sql':[('create schema gridex_contract_archive;', '\n\n-- Gamla verified_at')],
  'supabase/migrations/20270120638001_utilts_received_sender_history.sql':[('ALTER TABLE public.inbound_email_messages ADD COLUMN sender_checks jsonb;', '\nDO $intake$'), ('CREATE TABLE gridex_utilts_issuer.mail_assessment (', '\n\nDO $history$')],
  'supabase/migrations/20261222100000_ediel_smode_request_ledger.sql':[('CREATE TABLE public.ediel_energy_sharing_s_activations (', '\n\n-- Beslutslogg för hela'), ('ALTER TABLE public.ediel_energy_sharing_s_activations ENABLE ROW', '\nCREATE POLICY ediel_energy_sharing_s_activations_company_read'), ('ALTER TABLE public.ediel_energy_sharing_s_requests ENABLE ROW', '\nCREATE POLICY ediel_energy_sharing_s_requests_company_read')],
  'supabase/migrations/20261222100100_ediel_smode_responses.sql':[('CREATE TABLE public.ediel_energy_sharing_s_relations (', '\n\nALTER TABLE public.ediel_energy_sharing_s_events'), ('ALTER TABLE public.ediel_energy_sharing_s_relations ENABLE ROW', '\nCREATE POLICY ediel_energy_sharing_s_relations_company_read')],
  'supabase/migrations/20270120430000_sharing_repeats.sql':[('ALTER TABLE public.ediel_energy_sharing_s_requests ADD COLUMN request_points text[];', '\nCREATE FUNCTION public.gridex_ediel_smode_capture_points_v1')],
  'supabase/migrations/20270120655001_production_attestation.sql':[('CREATE TABLE gridex_ediel_readiness.production_attestations (', '\n\nCREATE FUNCTION gridex_ediel_readiness.has_production_role_v1'), ('ALTER TABLE gridex_ediel_readiness.platform_evidence DROP CONSTRAINT', '\n\n-- Beviset för den motorversion')],
  'supabase/migrations/20270120665001_ediel_requeue_keeps_origin.sql':[('CREATE TABLE gridex_ediel_transport.same_file_requeues_v1 (', '\n\n-- När motpartens senaste besked')],
  'supabase/migrations/20270120678001_e66_answers_per_series.sql':[('CREATE UNLOGGED TABLE gridex_utilts_binding.kept_readings(', '\n\n-- Versionen av alla funktioner')],
  'supabase/migrations/20270120679240_registry_review_archive.sql':[('CREATE TABLE gridex_registry_import.xml_previews (', '\n\nCREATE FUNCTION gridex_registry_import.require_preview_admin_v1')],
  'supabase/migrations/20270120679241_registry_file_decision.sql':[('CREATE TABLE gridex_registry_import.xml_file_decisions (', '\n\n-- Endast servern')],
  'supabase/migrations/20270120679242_registry_publication.sql':[('CREATE TABLE gridex_registry_import.publication_plans (', '\n\n-- Nya fält')],
  'supabase/migrations/20270120679246_registry_approved_source.sql':[('CREATE TABLE gridex_registry_import.electricity_sources (', '\n\n-- Anropas bara internt')],
  'supabase/migrations/20270120680540_answer_grid_owner.sql':[('create table public.ediel_answer_choices(', '\ninsert into public.platform_table_classification')]}

def apply_qualified_dependencies(specs):
    for spec in specs:
        path=spec['path'];donor=(root/path).read_bytes()
        if hashlib.sha256(donor).hexdigest()!=spec['sha256'] or receipt['root_source']['blobs'][path]['sha256']!=spec['sha256']:
            fail('DB01 dependency input bytes changed: '+path)
        statements=donor.decode()
        if path.startswith('supabase/migrations/20261123204310_'):
            helper,=re.findall(r'^create function pg_temp\.g6_rewrite.*?^\$rewrite\$;',statements,re.M|re.S)
            call,=re.findall(r"^PERFORM pg_temp.g6_rewrite\(\n  'gridex_utilts_binding.stored_contract_v1\(uuid,uuid,text\)'.*?^\);",
              statements,re.M|re.S)
            statements='BEGIN;\n'+helper+'\nDO $only_reader$ BEGIN\n'+call+'\nEND $only_reader$;\nCOMMIT;'
        elif path.startswith('supabase/migrations/20261124023900_'):
            prefix=statements.split('-- The portal calls this only after binding',1)[0]
            statements='BEGIN;\n'+prefix+'\nCOMMIT;'
        elif path.startswith('supabase/migrations/20261124021000_'):
            statements='BEGIN;\n'+statements+'\nCOMMIT;'
        elif path in dependency_extracts:
            parts=[]
            for start,end in dependency_extracts[path]:
                if statements.count(start)!=1:fail('DB01 dependency statement not unique: '+path)
                first=statements.index(start);parts.append(statements[first:statements.index(end,first)])
            statements='BEGIN;\n'+'\n'.join(parts)+'\nCOMMIT;'
        elif path.startswith('supabase/migrations/20261223500000_'):
            first=statements.index('ALTER TABLE public.customer_protected_identities\n  ADD COLUMN grid_owner_id')
            statements='BEGIN;\n'+statements[first:statements.index('\n-- The existing site flag stops',first)]+'\nCOMMIT;'
        elif path.startswith(('supabase/migrations/20261213510000_','supabase/migrations/20261223340000_')):
            prefix,rest=statements.split('\nINSERT INTO public.platform_table_classification',1)
            statements='BEGIN;\n'+prefix+'\nCOMMIT;'
        if spec.get('installed_sql_sha256') and sha(statements)!=spec['installed_sql_sha256']:
            fail('DB01 bounded dependency projection changed: '+path)
        with (private/'current-dependency-install.private.log').open('ab') as log:
            process=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
                input=statements.encode(),stdout=log,stderr=log,timeout=120)
        receipt.setdefault('current_dependency_executions',[]).append(
            {**spec,'exit_code':process.returncode,'status':'PASS' if not process.returncode else 'FAIL'})
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
        if process.returncode:sys.exit(process.returncode)

declaration_guard_function=('gridex_customer_masterdata','FUNCTION','reject_overlapping_declaration_v1()')
earlier_declaration_guard_body='269ec479afe84c432bdbe92dae4655a0735a67dcb849deeae72159603a33d88c'

def qualify_declaration_guard_delta(before,after):
    additions=set(declaration_guard_relations)|{
        ('gridex_customer_masterdata','FUNCTION','reject_overlapping_declaration_v1()'),
        ('gridex_customer_masterdata','ACL','FUNCTION reject_overlapping_declaration_v1()')}
    # 1017ed72 changes the guard function again (20261230000000). This forward installs the earlier body, pinned here; apply_current_declaration_guard_body then installs the ROOT body, which mode 'after' compares exactly.
    earlier={declaration_guard_function:earlier_declaration_guard_body} if corrected_sources_schema else {}
    changed={key for key in set(before)|set(after) if before.get(key)!=after.get(key)}
    if changed!=additions or any(key in before or key not in after or
        sha(after[key])!=earlier.get(key,sha(expected[key])) for key in additions):
        fail('DB01 declaration guard differs from the exact additive forward')

def apply_current_declaration_guard():
    # Qualify only the complete new migration on this same BASE database.
    donor_path=declaration_guard_donor['path']
    donor_input={key:value for key,value in declaration_guard_donor.items() if key!='path'}
    if receipt['root_source']['blobs'].get(donor_path)!=donor_input:
        fail('DB01 declaration guard donor differs from frozen Git input')
    earlier_schemas=set(schemas)
    try:
        schemas.clear()
        schemas.add('gridex_customer_masterdata')
        before,before_db=observe()
        apply_qualified_dependencies([declaration_guard_donor])
        after,after_db=observe()
    finally:
        schemas.clear()
        schemas.update(earlier_schemas)
    if after_db!=before_db:fail('DB01 declaration guard database identity changed')
    qualify_declaration_guard_delta(before,after)

def apply_current_declaration_guard_body():
    # 20261230000000 replaces the body which the declaration guard forward has just created. Install exactly the ROOT body over exactly that earlier body. Nothing else in the schema, its access or the database may change.
    key=declaration_guard_function
    if not corrected_sources_schema or key not in function_keys or not expected.get(key,'').startswith('CREATE FUNCTION '):
        fail('DB01 guard definition missing: '+repr(key))
    statements='BEGIN;\n'+expected[key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)+'\nCOMMIT;\n'
    earlier_schemas=set(schemas)
    try:
        schemas.clear()
        schemas.add(key[0])
        before,before_db=observe()
        if sha(before.get(key,''))!=earlier_declaration_guard_body:
            fail('DB01 declaration guard body has an unqualified predecessor')
        with (private/'current-declaration-guard-body.private.log').open('ab') as log:
            code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],
                input=statements.encode(),stdout=log,stderr=log,timeout=120).returncode
        result={'identity':list(key),'before_sha256':sha(before[key]),'sql_sha256':sha(statements),'exit_code':code,
          'status':'FAIL' if code else 'EXECUTED_UNQUALIFIED','source_sha':receipt['checkout_sha'],'source_schema_sha256':sha(schema_source)}
        receipt['current_declaration_guard_body']=result
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
        if code:sys.exit(code)
        after,after_db=observe()
    finally:
        schemas.clear()
        schemas.update(earlier_schemas)
    if after_db!=before_db:fail('DB01 declaration guard body database identity changed')
    if {item for item in set(before)|set(after) if before.get(item)!=after.get(item)}!={key} or after.get(key)!=expected[key]:
        fail('DB01 declaration guard body differs from the exact ROOT replacement')
    result.update(status='PASS',after_sha256=sha(after[key]))
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')

def mark_guard_preparation(stage):
    # Only fixed stage names enter evidence. The driver log stays private.
    receipt['current_guard_preparation_stage']=stage
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')

mode=sys.argv[1]
if mode=='before':
    mark_guard_preparation('observe_catalog')
    before,db=observe()
    mark_guard_preparation('verify_baseline_receipts')
    writer_baseline=json.loads((receipt_path.parent/'current-write-api-baseline-fingerprint.json').read_text())
    reader_baseline=json.loads((receipt_path.parent/'current-reader-catalog-before.json').read_text())
    reader_db=[reader_baseline['database'],reader_baseline['container']]
    if (writer_baseline['checkout_sha']!=receipt['checkout_sha']
        or writer_baseline['source_schema_sha256']!=sha(schema_source)
        or writer_baseline['stage']!='baseline' or writer_baseline['status']!='OBSERVED_ONLY'
        or writer_baseline['native_or_approval_credit'] is not False
        or writer_baseline['observed_rows_sha256']!=current_write_api_schema_profile(sha(schema_source))['baseline_observed_rows_sha256']
        or writer_baseline['database_sha256']!=sha(json.dumps(reader_db,sort_keys=True,separators=(',',':')))
        or reader_baseline['container']!={'id':db['container_id'],'image_id':db['image_id']}
        or reader_baseline['database']['system_identifier']!=db['system_identifier']
        or reader_baseline['mismatches']!=[]):
        fail('DB01 actual same-replay baseline writer/reader preimage changed')
    # Snapshot exact logical surroundings of existing private preparations, including every attached policy/trigger/constraint/index/ACL, before sixteen forward changes. This is retained BASE evidence, not ROOT parity.
    surroundings={repr(key):value for key,value in before.items() if key[0]=='gridex_customer_masterdata' and key[1]!='FUNCTION' and
      not(key[1]=='ACL' and key[2].startswith('FUNCTION '))}
    mark_guard_preparation('observe_owners')
    owners=catalog_owners()
    mark_guard_preparation('observe_roles')
    roles=role_graph()
    mark_guard_preparation('observe_auth_uid')
    auth_uid_snapshot=auth_uid()
    mark_guard_preparation('write_private_snapshot')
    (private/'current-guard-before.json').write_text(json.dumps({'owners':owners,'roles':roles,'auth_uid':auth_uid_snapshot,
      'surroundings':surroundings,'database':db},indent=2)+'\n')
    mark_guard_preparation('complete')
elif mode=='forwards':
    executed=[]
    try:
        for item in receipt['current_database_basis']['forwards']:
            if item['path'] in forward_prerequisites:apply_forward_prerequisite(item['path'])
            path=root/item['path'];data=path.read_bytes()
            if hashlib.sha256(data).hexdigest()!=item['sha256']:fail('delivered forward bytes changed: '+item['path'])
            logfile=private/'current-reader-forwards.log'
            with logfile.open('ab') as log:
                offset=log.tell()
                code=subprocess.run(['psql',url,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-f',str(path)],stdout=log,stderr=log).returncode
            result={**item,'exit_code':code,'status':'PASS' if code==0 else 'FAIL'}
            if code:
                error=logfile.read_bytes()[offset:].decode('utf-8',errors='replace')
                result['actual_error_sqlstates']=sorted(set(re.findall(r'ERROR:\s+([0-9A-Z]{5}):',error)))
                result['actual_source_lines']=sorted(set(map(int,re.findall(re.escape(str(path))+r':(\d+): ERROR:',error))))
            executed.append(result)
            receipt['current_read_forward_executions']=executed
            receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
            if code:sys.exit(code)
        # Keep all sixteen declared forwards, then deliver only the later source-qualified API effects inside this same bounded phase.
        apply_current_api_projection()
        apply_qualified_dependencies([{'path':path,'sha256':digest} for path,digest in sc046_dependencies.items()])
        apply_s01_current_source()
        # Separate current source install: the historical16/59/35 contract stays intact.
        apply_current_contrl_source()
        apply_qualified_dependencies(current_reader_dependencies)
        apply_current_guard_donors()
        apply_provider_status_donor()
        if declaration_guard_schema:apply_current_declaration_guard()
        if corrected_sources_schema:apply_current_declaration_guard_body()
    finally:
        receipt['current_read_forward_executions']=executed
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
elif mode=='after':
    def mark_guard_qualification(stage):
        receipt['current_guard_qualification_stage']=stage
        receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
    mark_guard_qualification('observe_current_catalog')
    earlier_schemas=set(schemas)
    try:
        schemas.update({key[0] for key in e66_dependency_keys if key[0]!='-'})
        actual,db=observe()
    finally:
        schemas.clear();schemas.update(earlier_schemas)
    mark_guard_qualification('verify_current_e66_catalog')
    if dependency_catalog_fingerprint(actual)!=dependency_catalog_fingerprint(expected):
        fail('current E66 dependency relations or ACLs mismatch')
    mark_guard_qualification('verify_database_and_platform_authority')
    before=json.loads((private/'current-guard-before.json').read_text())
    if db!=before['database'] or role_graph()!=before['roles'] or auth_uid()!=before['auth_uid']:
        fail('owned database/platform role/helper identity changed during forwards')
    mark_guard_qualification('compare_selected_and_donor_objects')
    mismatches=logical_mismatches(actual)
    supplemental_keys={key for key in set(expected)|set(actual) if mixed_context_object(key)}|{e50_rejection_table}
    supplemental_mismatches=[{'identity':key,'expected_sha256':sha(expected[key]) if key in expected else None,
      'actual_sha256':sha(actual[key]) if key in actual else None} for key in sorted(supplemental_keys)
      if actual.get(key)!=expected.get(key)]
    provider_keys=set(provider_status_objects)|{key for key in actual if key[0]=='public'
      and key[1] in {'FUNCTION','ACL'} and key[2].removeprefix('FUNCTION ').startswith(provider_status_name+'(')}
    provider_mismatches=[list(key) for key in sorted(provider_keys)
      if key not in provider_status_objects or actual.get(key)!=expected[key]]
    # The installed prerequisite must equal the canonical ROOT catalog object and ACL exactly; it is outside the reader/guard selection counts.
    prerequisite_mismatches=[{'identity':key,'expected_sha256':sha(expected[key]),
      'actual_sha256':sha(actual[key]) if key in actual else None} for key in prerequisite_keys if actual.get(key)!=expected[key]]
    changes=set(map(repr,relation_keys))|set(map(repr,schema_keys))|set(map(repr,guard_relation_acl_keys))
    retained={repr(key):value for key,value in actual.items() if key[0]=='gridex_customer_masterdata' and key[1]!='FUNCTION' and
      not(key[1]=='ACL' and key[2].startswith('FUNCTION ')) and repr(key) not in changes}
    original={key:value for key,value in before['surroundings'].items() if key not in changes}
    mark_guard_qualification('verify_retained_surroundings')
    if retained!=original:fail('unreceipted private preparation surrounding metadata changed')
    mark_guard_qualification('verify_owner_provenance')
    prior={(x['kind'],x['schema'],x['identity']):x for x in before['owners']};owners=catalog_owners();owner_results=[]
    for row in owners:
        name=row['schema']+'.'+row['identity'].split('(')[0]
        wanted=(row['kind']=='FUNCTION' and (name in names or name=='public.'+provider_status_name
          or mixed_context_object((row['schema'],row['kind'],row['identity'])))) or (row['kind']=='RELATION') or (row['kind']=='SCHEMA' and row['schema'] in schemas)
        if not wanted:continue
        key=(row['kind'],row['schema'],row['identity']);previous=prior.get(key)
        # Only this new function has another owner than the forward executor, and it must have exactly that one.
        new_owner='gridex_ediel_retention_owner' if key==('FUNCTION','gridex_ediel_retention',
          'contract_copy_preparation_intact_v1(c uuid, target uuid)') else 'postgres'
        if row['owner']!=(previous['owner'] if previous else new_owner):fail('guard owner provenance changed: '+repr(key))
        owner_results.append({'kind':row['kind'],'schema':row['schema'],'identity':row['identity'],'owner':row['owner'],
          'provenance':'unchanged_BASE_owner' if previous else 'actual_postgres_forward_executor' if new_owner=='postgres'
            else 'actual_retention_owner_forward_executor'})
    result={'status':'FAIL' if mismatches or supplemental_mismatches or provider_mismatches else 'PASS','source_sha':receipt['checkout_sha'],
      'source_schema_sha256':receipt['root_source']['blobs']['supabase/schema.sql']['sha256'],
      'reader_function_names':len(reader_names),'helper_function_names':len(names),'function_definitions':len(function_keys),
      'source_qualified_dependency_extensions':s01_dependency_extensions,
      'delivered_relation_objects':len(relation_keys),'selected_logical_objects':len(selected),
      'database':db,'owners':owner_results,'mismatches':mismatches,
      'supplemental_donor_mismatches':supplemental_mismatches,
      'supplemental_donor_object_count':len(supplemental_keys),
      'national_provider_status_mismatches':provider_mismatches,
      'national_provider_status_object_count':len(provider_keys),
      'forward_prerequisite_objects':[{'identity':key,'sha256':sha(actual[key])} for key in prerequisite_keys if key in actual],
      'forward_prerequisite_mismatches':prerequisite_mismatches,
      'object_hashes':[{'identity':key,'sha256':sha(actual[key])} for key in sorted(selected) if key in actual],
      'retained_surroundings':f'exact_BASE_private_guard_objects_except_{len(relation_keys)}_delivered_ROOT_relation_changes',
      'scope':'bounded_current_reader_functions_and_delivered_guard_objects_NOT_whole_ROOT_database_parity'}
    receipt['current_guard_result']=result
    mark_guard_qualification('catalog_comparison_recorded')
    (receipt_path.parent/'current-guard-qualification.json').write_text(json.dumps(result,indent=2)+'\n')
    if mismatches:fail('current reader guard object definitions differ: '+repr([x['identity'] for x in mismatches]))
    if supplemental_mismatches:fail('current reader guard donor catalog differs: '+repr([x['identity'] for x in supplemental_mismatches]))
    if prerequisite_mismatches:fail('forward prerequisite catalog objects differ: '+repr([x['identity'] for x in prerequisite_mismatches]))
    if provider_mismatches:fail('DB01 national producer provider-status function or ACL mismatch')
    mark_guard_qualification('complete')
elif mode=='api':
    observe_current_write_api()
    install_current_write_api_projection()
    sql("NOTIFY pgrst, 'reload schema'")
    status=json.loads(pathlib.Path(os.environ['GRIDEX_NATIVE_STATUS']).read_text())
    if status['API_URL']!='http://127.0.0.1:54321':fail('only owned local API can qualify')
    headers={'apikey':status['SERVICE_ROLE_KEY'],'Authorization':'Bearer '+status['SERVICE_ROLE_KEY'],'Accept':'application/openapi+json'}
    provider_path='/rpc/'+provider_status_name
    for attempt in range(30):
        try:
            request=urllib.request.Request(status['API_URL']+'/rest/v1/',headers=headers)
            with urllib.request.urlopen(request,timeout=5) as response: paths=json.load(response)['paths']
            if all('/rpc/'+name.split('.')[1] in paths for name in reader_roots) and 'post' in paths.get(provider_path,{}):break
        except (urllib.error.URLError,KeyError,ValueError):pass
        time.sleep(1)
    else:fail('delivered reader or national provider-status RPC absent from actual owned PostgREST schema')
    receipt['current_national_provider_status_api']={'status':'PASS','source_sha':receipt['checkout_sha'],
      'path':provider_path,'method':'post','native_or_approval_credit':False}
    receipt['current_api_schema_result']={'status':'PASS','source_sha':receipt['checkout_sha'],'rpc_paths':['/rpc/'+name.split('.')[1] for name in reader_roots],
      'evidence':'actual_local_service_OpenAPI_visibility_only_NOT_native_oracle_or_accepted_fact'}
    # Writer visibility has its own receipt; the two-reader oracle above remains unchanged and does not imply writer/native authority.
    writer_path='/rpc/gridex_enqueue_normal_supplier_switch_v1'
    for attempt in range(30):
        try:
            request=urllib.request.Request(status['API_URL']+'/rest/v1/',headers=headers)
            with urllib.request.urlopen(request,timeout=5) as response: writer_paths=json.load(response)['paths']
            if 'post' in writer_paths.get(writer_path,{}):break
        except (urllib.error.URLError,KeyError,ValueError):pass
        time.sleep(1)
    else:fail('current writer RPC POST absent from actual owned PostgREST schema')
    receipt['current_write_api_schema_result']={'status':'PASS','source_sha':receipt['checkout_sha'],
      'rpc_paths':[writer_path],'method':'post','native_or_approval_credit':False,
      'evidence':'actual_local_service_OpenAPI_visibility_only_NOT_native_oracle_or_accepted_fact'}
    receipt_path.write_text(json.dumps(receipt,indent=2)+'\n')
else:fail('unknown guard qualification stage')
