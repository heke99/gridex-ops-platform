-- r4456 SV.03, R26: sändningen fortsätter med föregående spärrlista när ingen ny går att hämta, och driften larmas direkt.
-- Larmet läser listornas egna tider och är därför oberoende av om sändningens händelse kunde sparas.
-- Ett larm per CA, miljö och lista, och en påminnelse om listan förblir gammal. Det försvinner när en ny lista har hämtats.
-- Larmkön behåller alla äldre källor: den som finns får ett eget namn och den här lägger till ett lager.
SET lock_timeout='5s';

DO $$
BEGIN
 IF to_regprocedure('public.gridex_ops_alarm_mail_queue_base_v1()') IS NULL THEN
  -- 20270102100000 lägger ett eget lager överst. Då ska lagret under ha uppsägningslarmen.
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=coalesce(to_regprocedure('public.gridex_ops_alarm_mail_queue_before_actor_test_v1()'),to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()'))
    AND strpos(p.prosrc,'gridex_termination_notice_alarms_v1')>0 AND strpos(p.prosrc,'gridex_ops_alarm_mail_queue_sources_v1')>0)
   OR to_regprocedure('public.gridex_ops_alarm_mail_queue_before_actor_test_v1()') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()') AND strpos(p.prosrc,'gridex_ops_alarm_mail_queue_before_actor_test_v1')>0
     AND strpos(p.prosrc,'gridex_actor_test_alarms_v1')>0) THEN
   RAISE EXCEPTION 'ediel_crl_overdue_alarm_requires_20261227100000' USING ERRCODE='55000',
    HINT='Kör 20261227100000_supplier_termination_same_day.sql först. Annars kan larm för uppsägningar försvinna ur kön.';
  END IF;
  ALTER FUNCTION public.gridex_ops_alarm_mail_queue_v1() RENAME TO gridex_ops_alarm_mail_queue_base_v1;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_queue_base_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Driftinställning: så många timmar en spärrlista får vara gammal innan driften påminns en gång till. Det är vår egen påminnelse och
-- inte en regelfrist, så värdet hör inte till regelutgåvan.
ALTER TABLE public.ops_alarm_mail_settings ADD COLUMN IF NOT EXISTS crl_reminder_hours smallint NOT NULL DEFAULT 24
 CONSTRAINT ops_alarm_mail_settings_crl_reminder_hours_check CHECK (crl_reminder_hours BETWEEN 1 AND 168);

-- Utfärdaren och tiden då nästa lista senast skulle ha kommit, ur listan själv. Bara början av listan avkodas, för kön läses varje
-- minut och listorna kan vara stora. Svaret är tomt när listan inte går att läsa.
CREATE FUNCTION gridex_certificate_trust.crl_head_v1(p_pem text,OUT issuer bytea,OUT next_update timestamptz)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE b bytea; h integer[]; pos integer:=0; v text;
BEGIN
 b:=decode(left(translate(split_part(split_part(left(p_pem,12000),'-----BEGIN X509 CRL-----',2),'-----END',1),E'\r\n\t ',''),8192),'base64');
 IF length(b) IS NULL OR length(b)<16 THEN RETURN; END IF;
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];                                        -- CertificateList
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];                                        -- tbsCertList
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1]=2 THEN pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos); END IF;            -- version
 pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos);                                   -- signature
 IF h[1] IS DISTINCT FROM 48 OR pos+h[2]+h[3]>length(b) THEN RETURN; END IF;
 issuer:=substring(b from pos+1 for h[2]+h[3]);                                                         -- issuer
 pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos);                                   -- thisUpdate
 pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos);                                   -- nextUpdate
 v:=convert_from(substring(b from pos+h[2]+1 for h[3]),'UTF8');
 IF h[1]=23 THEN v:=CASE WHEN left(v,2)>='50' THEN '19' ELSE '20' END||v; ELSIF h[1] IS DISTINCT FROM 24 THEN RETURN; END IF;
 IF v !~ '^\d{14}Z$' THEN RETURN; END IF;
 next_update:=make_timestamptz(substr(v,1,4)::int,substr(v,5,2)::int,substr(v,7,2)::int,substr(v,9,2)::int,substr(v,11,2)::int,substr(v,13,2)::int,'UTC');
EXCEPTION WHEN data_exception THEN RETURN;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_head_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Listorna som används nu: den nyast hämtade per CA i varje gällande utgåva, annars utgåvans startlista. Samma val som read_v1.
CREATE FUNCTION gridex_certificate_trust.crl_alarms_v1() RETURNS TABLE(event_key text,kind text,environment text,occurred_at timestamptz,due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH edition AS MATERIALIZED (
  SELECT a.id,a.company_id,a.environment,a.crls FROM gridex_certificate_trust.authority_versions a WHERE a.valid_from<=now() AND a.valid_to>now()),
 newest AS MATERIALIZED (
  -- En källa hör till en CA. Därför läses bara den nyaste listan per källa.
  SELECT e.id,e.environment,n.this_update,n.next_update,g.issuer
  FROM edition e JOIN gridex_certificate_trust.crl_sources s ON s.authority_version_id=e.id
  CROSS JOIN LATERAL (SELECT x.crl_pem,x.this_update,x.next_update FROM gridex_certificate_trust.crl_snapshots x
   WHERE x.source_id=s.id AND x.company_id=e.company_id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) n
  CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(n.crl_pem) g),
 used AS (
  SELECT DISTINCT ON (n.id,n.issuer) n.environment,n.issuer,n.next_update FROM newest n WHERE n.issuer IS NOT NULL ORDER BY n.id,n.issuer,n.this_update DESC),
 start AS MATERIALIZED (
  SELECT e.environment,c.pem,g.issuer,g.next_update FROM edition e
  CROSS JOIN LATERAL jsonb_array_elements_text(e.crls) c(pem) CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(c.pem) g
  WHERE g.issuer IS NULL OR NOT EXISTS(SELECT FROM newest n WHERE n.id=e.id AND n.issuer=g.issuer)),
 overdue AS (SELECT DISTINCT u.environment,u.issuer,date_trunc('second',u.next_update) next_update
  FROM (SELECT * FROM used UNION ALL SELECT t.environment,t.issuer,t.next_update FROM start t WHERE t.issuer IS NOT NULL) u WHERE u.next_update<=now())
 SELECT 'crl:'||encode(sha256(o.issuer),'hex')||':'||o.environment||':'||extract(epoch FROM o.next_update)::bigint||CASE WHEN r.remind THEN ':reminder' ELSE '' END,
  CASE WHEN r.remind THEN 'crl_overdue_reminder' ELSE 'crl_overdue' END,o.environment,o.next_update,o.next_update
 FROM overdue o CROSS JOIN LATERAL (SELECT EXISTS(SELECT FROM public.ops_alarm_mail_settings s WHERE o.next_update<=now()-make_interval(hours=>s.crl_reminder_hours)) remind) r
 UNION ALL
 -- Utan läsbar tid går det inte att se när listan är för gammal. Det måste någon kontrollera.
 SELECT DISTINCT 'crl:'||encode(sha256(convert_to(t.pem,'UTF8')),'hex')||':'||t.environment||':unreadable','crl_unreadable',t.environment,now(),NULL::timestamptz
 FROM start t WHERE t.issuer IS NULL OR t.next_update IS NULL
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_alarms_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Listan gäller hela plattformen. Larmet går därför till driften och nämner inget bolag.
CREATE FUNCTION public.gridex_ops_alarm_mail_queue_v1() RETURNS TABLE(event_key text,kind text,company_id uuid,company_name text,
 environment text,occurred_at timestamptz,due_at timestamptz,link_path text,outbox_company_id uuid,recipient_email text,urgent boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM public.gridex_ops_alarm_mail_queue_base_v1()
 UNION ALL
 SELECT a.event_key,a.kind,NULL::uuid,NULL::text,a.environment,a.occurred_at,a.due_at,'/admin/ediel/certificate-trust/certificates'::text,s.sending_company_id,s.recipient_email,true
 FROM gridex_certificate_trust.crl_alarms_v1() a LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=a.event_key)
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() TO service_role;
RESET lock_timeout;
