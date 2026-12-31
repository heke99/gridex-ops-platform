from pathlib import Path
import hashlib
def pin(p,h):
 b=Path(p).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h,p
 return b.decode()
s=pin('../link5/after.sql','dff77546408c08adb8636e4e7a3b9beb164fb021ae176ae9b5b1cf9528819eea')
old=pin('../link5/last.sql','a152ccc2a510364d880557529af8bf4a528d741c2603d93edf66124e1f00f42d')
src=pin('/tmp/gridex-maintenance870/supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
a=src.index('CREATE FUNCTION gridex_ediel_readiness.new_business_role_v1(')
Path('check.sql').write_text('CREATE SCHEMA gridex_ediel_readiness;\n'+src[a:src.index('$$;',a)+3])
new=old.replace("   AND chk.readiness_snapshot @>", """   AND chk.readiness_snapshot#>>'{summary,tenantId}'=p_company_id::text
   AND gridex_ediel_readiness.new_business_role_v1(chk.readiness_snapshot#>>'{summary,actorRole}')=view_data#>>'{selection,actorRole}'
   AND chk.readiness_snapshot @>""")
assert old!=new and old in s
Path('last.sql').write_text(new)
needle='\x0aSAVEPOINT overlapping_runs;\x0a'
assert s.count(needle)==2
extra="""
DO $$
DECLARE i int; failure text; n int:=0;
BEGIN
 FOR i IN 0..3 LOOP
  FOREACH failure IN ARRAY ARRAY[
    'jsonb_set(readiness_snapshot,''{summary,tenantId}'',to_jsonb(gen_random_uuid()))',
    'readiness_snapshot #- ''{summary,actorRole}''',
    'jsonb_set(readiness_snapshot,''{summary,actorRole}'',CASE WHEN readiness_snapshot#>>''{summary,actorRole}''=''supplier'' THEN ''"energy_service_company"'' ELSE ''"supplier"'' END::jsonb)'] LOOP
   BEGIN
    EXECUTE 'UPDATE public.ediel_production_readiness_checks SET readiness_snapshot='||failure||' FROM run WHERE id=(a#>>''{checks,'||i||',id}'')::uuid';
    IF (SELECT v FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong tenant or role on K%',i+1; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001';
   EXCEPTION WHEN SQLSTATE 'Z9001' THEN n:=n+1; END;
  END LOOP;
 END LOOP;
 IF n<>12 THEN RAISE EXCEPTION 'not all K rows checked'; END IF;
 RAISE NOTICE 'PASS all 12 tenant and role mismatch cases';
END $$;
"""
s=s.replace(needle,extra+needle)
Path('before.sql').write_text(s)
Path('after.sql').write_text(s.replace(old,new))
