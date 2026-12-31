import os,tempfile,hashlib,subprocess as sp,socket,shutil
from pathlib import Path
assert os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
for af in [socket.AF_INET,socket.AF_INET6]:
 try:socket.socket(af)
 except PermissionError:pass
 else:raise RuntimeError('IP must be disabled')
s=Path('/tmp/gridex-maintenance870/supabase/schema.sql').read_text()
start=s.index('CREATE FUNCTION public.gridex_enforce_supplier_utilts_outbound_v1(')
f=s[start:s.index('$$;',start)+3]
assert hashlib.sha256(f.split('$$')[1].encode()).hexdigest()=='25898c5d8cf5b04f3306479e3ecde3c9dcc2d228c136964a1bead06dc72b3240'
tr=next(x for x in s.splitlines() if x.startswith('CREATE TRIGGER trg_gridex_enforce_supplier_utilts_outbound_v1 '))
sql="""BEGIN;
CREATE TABLE public.ediel_messages(direction text, message_family text, message_code text,company_id int,environment text,status text,grid_owner_data_request_id int,process_type text,application_reference text,parsed_payload jsonb,raw_payload text);
CREATE TABLE public.tenant_message_capabilities(company_id int,environment text,message_family text,message_code text,direction text,is_enabled boolean,bilateral boolean,valid_from timestamptz,valid_to timestamptz);
INSERT INTO public.tenant_message_capabilities VALUES (1,'test','UTILTS','E73','outbound',true,true,null,null);
CREATE FUNCTION public.ediel_is_qualified_retention_transition_v1(ediel_messages,ediel_messages) returns boolean language sql as $$ SELECT false $$;
"""+f+'\n'+tr+"""
DO $$
DECLARE v record; actual text; n int:=0;
BEGIN
FOR v IN SELECT * FROM (VALUES
 ('E66','15','23-DDQ-E66-T',1,'pass'),
 ('E66','60','23-DDQ-E66-T',1,'utilts_e73_application_reference_mismatch:expected=23-DDQ-E66-S actual=23-DDQ-E66-T'),
 ('S02','15','23-DDQ-S02-S',1,'pass'),
 ('E66','60','23-DGI-E66-T',1,'pass'),
 ('E66','15','23-DDQ-E66-T',2,'utilts_e73_bilateral_capability_invalid:0')) cases(req,res,ref,tenant,want)
LOOP
 actual:='pass';
 BEGIN
 INSERT INTO public.ediel_messages VALUES('outbound','UTILTS','E73',v.tenant,'test','created',1,'meter_values_request',v.ref,jsonb_build_object('requestedMessageCode',v.req,'resolution',v.res,'bilateralCapabilityVerified',true),null);
 EXCEPTION WHEN raise_exception THEN actual:=SQLERRM;
 END;
 RAISE NOTICE 'request % minutes % tenant % => %',v.ref,v.res,v.tenant,actual;
 IF actual<>v.want THEN RAISE EXCEPTION 'unexpected result'; END IF;
 n:=n+1;
END LOOP;
IF n<>5 OR (select count(*) from public.ediel_messages)<>3 THEN RAISE EXCEPTION 'bad count'; END IF;
END $$;
ROLLBACK;
"""
Path('only.sql').write_text(sql)
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
assert shutil.disk_usage('/dev/shm').free>80*1024**2
with tempfile.TemporaryDirectory(dir='/dev/shm',prefix='pg1158-') as tmp:
 def ctl(c,*a,inp=None):
  sp.run([pg/c,*a],cwd=tmp,stdout=sp.DEVNULL,check=True,input=inp,timeout=35)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 try:
  ctl('pg_ctl','-D','data','-o',f"-p 55158 -c listen_addresses='' -k {tmp} -c shared_buffers=8MB -c max_connections=12",'-l','output.log','-w','start')
  ctl('psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55158','-U','postgres','-d','postgres',inp=sql.encode())
 finally:
  if Path(tmp,'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
print('PASS reproduction 5/5, supplier hourly rejected, one trigger only, rollback, IP disabled')
