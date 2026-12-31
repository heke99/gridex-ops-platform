from pathlib import Path
import hashlib, json,subprocess,re
def sha(x):return hashlib.sha256(x.encode()).hexdigest()
def migration(n,h):
 s=next(Path('../renumber1033').glob('*'+str(n)+'_*.sql')).read_text();assert sha(s)==h;return s
m80=migration(79280,'66f8d3fa49e664ad9e947f8f974038f999876f55959fc80021cde171a4c3021e')
m87=migration(79287,'579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4')
m90=migration(79290,'5d1c16ced877d1b27b8c50d51535d5421d905ffc929c33936a410b322ee24dd9')
m94=migration(79294,'92bf093eb48131ad54b5c5a5c1e40a742f3bdb53c18be90f4b2edde531ee7bf5')
schema=subprocess.check_output(['git','--no-lazy-fetch','-C','../issuer973','cat-file','blob','dfda71d92085248244c6e6764aa66c4e2e03eb20:supabase/schema.sql'],encoding='utf8')
def body(n):
 sig='CREATE FUNCTION '+n+'('
 s=schema[schema.index(sig):].split('\n--',1)[0].strip()
 a=re.search(r' AS (\$[a-zA-Z_]*\$)',s)
 assert s.endswith(a[1]+';')
 return s[a.end():-len(a[1])-1]
def inject(before,anchor,ins):
 assert before.count(anchor)==1
 return before.replace(anchor,ins)
pins=json.loads(Path('pins.json').read_text())
s=Path('forward.sql').read_text()
assert len(pins)==5
pins=[dict(target='public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)',old='f02e5a0ca869a7b6a7f266e1e1c9bf72faee72a55ce9f8c76386d064f75c5e14',new='dafe0a15ebb8f5860cef51a2e282899d605647003ed55b1c2ed004a9e2fd4d8f')]+pins
blocks=s.split('DO $lock_offer$')
assert len(pins)==len(blocks)
for i,(pin,block) in enumerate(zip(pins,blocks)):
 n=pin['target'].split('(')[0]
 if n.endswith('signature_v4'):
  b=m90.split('CREATE FUNCTION '+n+'(')[1].split(' AS $$')[1].split('$$;')[0]
 else:b=body(n)
 if n.endswith('receipt_v1'):
  a='  return jsonb_build_object('
  b=inject(b,a,a+m90.split('anchor||$insert$')[1].split('$insert$')[0])
 if n.endswith('new_business_v1'):
  assert sha(b)=='f1c05963dcec01314b423bfc12828deee36cf1d10af3780cf18017447730ca93'
  b=inject(b,'  v_valid_to date;',m80.split("E'  v_valid_to date;")[1].split("'")[0].replace('\\n','\n').join(['  v_valid_to date;','']))
  b=inject(b,'    v_poa_snapshot:=jsonb_build_object(',m80.split('$writer$')[1])
  b=inject(b,',v_valid_from,v_valid_to,v_valid_to,',',v_poa_start_storage,v_poa_end_storage,v_valid_to,')
  a='v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'
  for ins in [m87.split('EXECUTE replace(definition,anchor,$change$')[1].split('$change$||anchor')[0],m90.split('EXECUTE replace(definition,anchor,$insert$')[2].split('$insert$||anchor')[0]]:b=inject(b,a,ins+a)
  b=inject(b,m94.split('$old$')[1],m94.split('$new$')[1])
 assert sha(b)==pin['old'],(n,sha(b))
 assert pin['old'] in block and pin['target'] in block
 changes=re.findall(r'\$(?:old|anchor)\$(.*?)\$(?:old|anchor)\$,\$(?:new|patch)\$(.*?)\$(?:new|patch)\$',block,re.S)
 if i:
  changes=re.findall(r'd:=replace\(d,\$old\$(.*?)\$old\$,\$new\$(.*?)\$new\$\);',block,re.S)
 assert changes
 for a,r in changes:b=inject(b,a,r)
 assert sha(b)==pin['new'] and pin['new'] in block
 print('PASS',n,len(changes),sha(b))
for row in ['customer_addresses_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id)', 'legal_bundle_version_documents_legal_bundle_version_id_fkey FOREIGN KEY (legal_bundle_version_id) REFERENCES public.legal_bundle_versions(id)','early_start_version_immutable BEFORE DELETE OR UPDATE OR TRUNCATE','gridex_contract_price_snapshots_immutable_tg BEFORE DELETE OR UPDATE']:
 assert row in schema,row
print('PASS schema dependencies, static only')
