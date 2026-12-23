-- r4456 NY.55, C07, TR.12, TR.14, TR.15: larm för egna certifikat som har gått ut, är beställda men inte laddade vid den kritiska
-- gränsen eller saknar slutdatum, och för sändningar som hålls för mottagarens certifikat. Larmet om att ett eget certifikat snart
-- går ut finns redan. Certifikatlarmen visar vilka bolag som berörs. Flera bolag nämns bara i mejl till driften.
SET lock_timeout='5s';

DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()')
   AND strpos(p.prosrc,'gridex_certificate_trust.crl_alarms_v1')>0 AND strpos(p.prosrc,'gridex_ops_alarm_mail_queue_base_v1')>0)
  OR to_regprocedure('public.gridex_certificate_affected_companies_v1(uuid)') IS NULL THEN
  RAISE EXCEPTION 'ediel_certificate_alarms_require_20261228100000_and_20261228400000' USING ERRCODE='55000';
 END IF;
END $$;

-- Berörda bolag i klartext. Saknar bolaget en driftansvarig står det i texten.
CREATE FUNCTION gridex_certificate_trust.affected_company_names_v1(p_certificate_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT string_agg(c.company_name||CASE WHEN c.responsible_user_id IS NULL THEN ' (ansvarig saknas)' ELSE '' END,', ' ORDER BY c.company_name,c.company_id)
 FROM public.gridex_certificate_affected_companies_v1(p_certificate_id) c
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.affected_company_names_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.certificate_alarms_v1() RETURNS TABLE(event_key text,kind text,company_id uuid,certificate_id uuid,environment text,
 occurred_at timestamptz,due_at timestamptz,link_path text,responsible uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 -- Egna certifikat i bruk. Ett certifikat som har ersatts larmar inte, varken när det nya är registrerat i ärendet eller när det
 -- finns ett annat eget med samma användning som gäller nu.
 SELECT 'certificate:'||c.id||':'||c.state,'certificate_'||c.state,c.company_id,c.id,c.environment,now(),c.valid_to,'/admin/ediel/certificate-trust/certificates#own',c.handler_user_id
 FROM (SELECT x.id,x.company_id,x.environment,e.valid_to,r.handler_user_id,
   CASE WHEN e.valid_to IS NULL THEN 'end_date_missing' WHEN e.valid_to<=now() THEN 'expired'
    WHEN r.status='ordered' AND e.valid_to<=now()+make_interval(days=>x.critical_days_before_expiry) THEN 'ordered_not_loaded' END state
  FROM public.ediel_certificates x
  CROSS JOIN LATERAL (SELECT coalesce(x.valid_to,x.certificate_valid_to) valid_to) e
  LEFT JOIN LATERAL (SELECT y.status,y.handler_user_id FROM public.ediel_certificate_renewal_cases y WHERE y.certificate_id=x.id ORDER BY y.opened_at DESC,y.id LIMIT 1) r ON true
  LEFT JOIN public.companies k ON k.id=x.company_id
  WHERE x.usage IN ('inbound_private','sender_signing') AND x.status IN ('active','renewal_available','expiring','critical','expired')
   AND coalesce(r.status,'open') IN ('open','ordered') AND coalesce(k.status,'active') NOT IN ('closed','archived','pending_deletion','deleted_test_only')
   AND NOT EXISTS(SELECT FROM public.ediel_certificates n WHERE n.id<>x.id AND (n.company_id IS NOT DISTINCT FROM x.company_id
     -- Ett bolag utan egen brevlåda använder det gemensamma certifikatet.
     OR n.company_id IS NULL AND n.scope='platform_shared' AND NOT EXISTS(SELECT FROM public.ediel_mailboxes b WHERE b.company_id=x.company_id
      AND b.environment=x.environment AND b.is_active AND btrim(b.email_address) ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$')) AND n.environment=x.environment
    AND n.usage=x.usage AND e.valid_to<=now() AND n.status IN ('active','renewal_available','expiring','critical')
    AND coalesce(n.valid_to,n.certificate_valid_to)>now() AND coalesce(n.valid_from,n.certificate_valid_from,now())<=now())) c
 WHERE c.state IS NOT NULL
 UNION ALL
 -- Meddelanden som inte sänds på grund av mottagarens certifikat. Bara kända orsaker räknas: ett fel på e-postserverns certifikat
 -- hör inte hit. Ett larm per meddelande, köning och orsak. Ett meddelande som är sänt, avbrutet eller ersatt larmar inte.
 SELECT 'held:'||o.id||':'||extract(epoch FROM h.since)::bigint||':'||h.reason,'held_certificate_'||h.reason,o.company_id,NULL,o.environment,o.updated_at,NULL,'/admin/ediel/outbox',NULL
 FROM public.ediel_outbox o JOIN public.ediel_messages m ON m.id=o.ediel_message_id AND m.company_id=o.company_id
 CROSS JOIN LATERAL (SELECT greatest(o.created_at,coalesce(o.queued_at,o.created_at)) since,CASE
   -- Katalogen svarar inte: posten provas igen var femtonde minut och larmar när den har väntat i 30 minuter sedan den köades.
   WHEN o.last_error='receiver_certificate_directory_unavailable' THEN CASE WHEN o.status<>'queued' THEN 'directory_stopped'
     WHEN greatest(o.created_at,coalesce(o.queued_at,o.created_at))<=now()-interval '30 minutes' THEN 'directory' END
   WHEN o.status='queued' THEN NULL
   WHEN o.last_error='receiver_certificate_status_revoked' THEN 'revoked'
   WHEN o.last_error='crl_missing_encrypted_send_stopped' THEN 'crl'
   WHEN o.last_error ~ '^(receiver_certificate_|certificate_trust_|certificate_missing$|ediel_cms_recipient_certificate_invalid|S/MIME|CMS recipientInfo|Publikt S/MIME-certifikat|Valt explicit certifikat|Certifikatet är spärrat|Sändning stoppad: .*(certifikat|S/MIME))'
    OR o.last_error ~ '^(prodat|utilts)_receiver_not_ready:.*missing_or_invalid_certificate' THEN 'unusable' END reason) h
 WHERE h.reason IS NOT NULL AND o.status IN ('queued','blocked','failed') AND o.sent_at IS NULL
  AND m.direction='outbound' AND upper(btrim(m.message_family)) IN ('PRODAT','UTILTS')
  AND m.status NOT IN ('sent','provider_accepted','delivered','acknowledged','cancelled')
  AND NOT EXISTS(SELECT FROM public.ediel_outbox n WHERE n.ediel_message_id=o.ediel_message_id AND n.id<>o.id AND (n.sent_at IS NOT NULL OR n.status IN ('sent','delivery_uncertain')))
  AND NOT EXISTS(SELECT FROM public.ediel_outbound_requeues q WHERE q.original_outbox_id=o.id)
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.certificate_alarms_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1() RETURNS TABLE(event_key text,kind text,company_id uuid,company_name text,
 environment text,occurred_at timestamptz,due_at timestamptz,link_path text,outbox_company_id uuid,recipient_email text,urgent boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 -- Ett gemensamt certifikat har inget eget bolag i raden. Då visas de bolag som berörs.
 SELECT b.event_key,b.kind,b.company_id,CASE WHEN b.kind='certificate_expiring' AND b.company_id IS NULL
   THEN gridex_certificate_trust.affected_company_names_v1(split_part(b.event_key,':',2)::uuid) ELSE b.company_name END,
  b.environment,b.occurred_at,b.due_at,b.link_path,b.outbox_company_id,b.recipient_email,b.urgent FROM public.gridex_ops_alarm_mail_queue_base_v1() b
 UNION ALL
 -- Spärrlistan gäller hela plattformen. Larmet går därför till driften och nämner inget bolag.
 SELECT a.event_key,a.kind,NULL::uuid,NULL::text,a.environment,a.occurred_at,a.due_at,'/admin/ediel/certificate-trust/certificates'::text,s.sending_company_id,s.recipient_email,true
 FROM gridex_certificate_trust.crl_alarms_v1() a LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=a.event_key)
 UNION ALL
 -- Mottagaren väljs som för övriga larm: den ansvariga, bolagets driftkontakt, driftens adress.
 SELECT a.event_key,a.kind,a.company_id,CASE WHEN a.company_id IS NULL THEN gridex_certificate_trust.affected_company_names_v1(a.certificate_id) ELSE c.name END,
  a.environment,a.occurred_at,a.due_at,a.link_path,coalesce(a.company_id,s.sending_company_id),
  coalesce(public.gridex_ops_alarm_staff_email_v1(a.responsible,a.company_id),
   CASE WHEN a.company_id IS NOT NULL THEN public.gridex_ops_alarm_staff_email_v1(
    public.gridex_company_operations_contact_user_v1(a.company_id,coalesce(a.environment,'production')),a.company_id) END,s.recipient_email),
  -- Hållna meddelanden samlas som andra larm, så att ett avbrott inte ger ett mejl per meddelande.
  a.kind NOT LIKE 'held%'
 FROM gridex_certificate_trust.certificate_alarms_v1() a LEFT JOIN public.companies c ON c.id=a.company_id LEFT JOIN public.ops_alarm_mail_settings s ON s.id
 WHERE NOT EXISTS(SELECT FROM public.ops_alarm_mails m WHERE m.event_key=a.event_key)
$$;
REVOKE ALL ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ops_alarm_mail_queue_v1() TO service_role;
-- Meddelanden som redan var stoppade när larmet infördes mejlas inte. De gås igenom för sig. Köas ett om larmar det på nytt.
INSERT INTO public.ops_alarm_mails(event_key,kind,company_id)
SELECT a.event_key,a.kind,a.company_id FROM gridex_certificate_trust.certificate_alarms_v1() a WHERE a.kind LIKE 'held%' ON CONFLICT DO NOTHING;
RESET lock_timeout;
