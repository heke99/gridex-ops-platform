-- Standardmallar per bolag för tre nya kundmejl. Rad 3v (samlad åtgärdsplan
-- 2026-12-19, avsnitt 13): mallen withdrawal.portal_late_notice visades som en
-- saknad valfri mall i automationsberedskapen tills varje bolag sparade om sina
-- mallar. AVT-021/AVT-088: avtalets sammanfattning (contract.summary_sent) och
-- det fullständiga paketet (contract.package_sent) är egna utskick bredvid
-- bekräftelsen (contract.confirmation_sent).
--
-- Så som andra standardmallar fungerar har varje bolag en egen rad per mall och
-- en regel per händelse (seedDefaultEmailTemplates/seedDefaultEmailEventRules när
-- bolaget skapas). Den här migrationen lägger till de rader som saknas för
-- befintliga bolag, med samma text som DEFAULT_EMAIL_TEMPLATES i
-- lib/email/emailTemplates.ts. ON CONFLICT DO NOTHING: en mall eller regel som
-- bolaget redan har sparat, också en avstängd, skrivs aldrig över.
begin;
set local lock_timeout = '3s';

insert into public.company_email_templates (company_id, template_key, name, subject, body_html, body_text, language, is_active)
select c.id, d.template_key, d.name, d.subject, d.body_html, d.body_text, 'sv', true
  from public.companies c
 cross join (values
    ($tpl$withdrawal.portal_late_notice$tpl$, $tpl$Ångerfristen har gått ut$tpl$, $tpl$Ångerfristen för ditt avtal hos {{company_name}} har gått ut$tpl$,
     $tpl$<p>Hej {{customer_name}},</p><p>Vi har sett att du försökte ångra avtalet {{contract_name}} i kundportalen. Ångerfristen är 14 dagar från den dag du tecknade avtalet ({{signed_at}}) och gick ut {{cancellation_deadline}}. Avtalet kan därför inte ångras i kundportalen.</p><p>Vill du avsluta avtalet eller har du frågor, kontakta vår kundtjänst: {{customer_service_contact}}.</p>$tpl$,
     $tpl$Hej {{customer_name}}, vi har sett att du försökte ångra avtalet {{contract_name}} i kundportalen. Ångerfristen är 14 dagar från den dag du tecknade avtalet ({{signed_at}}) och gick ut {{cancellation_deadline}}. Avtalet kan därför inte ångras i kundportalen. Vill du avsluta avtalet eller har du frågor, kontakta vår kundtjänst: {{customer_service_contact}}.$tpl$),
    ($tpl$contract.summary_sent$tpl$, $tpl$Avtalssammanfattning$tpl$, $tpl$Sammanfattning av ditt avtal {{contract_name}} ({{contract_number}})$tpl$,
     $tpl$<h2>Sammanfattning: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är en kort sammanfattning av de viktigaste villkoren i ditt avtal hos {{company_name}}. Det fullständiga avtalet och bekräftelsen kommer i två separata mejl.</p><p>Avtal: {{contract_name}}<br>Avtalsnummer: {{contract_number}}<br>Kundnummer: {{customer_number}}<br>Önskat startdatum: {{start_date}}</p><p>Pris: {{price_summary}}</p><p>Villkor och information: {{legal_versions_summary}}</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
     $tpl$Sammanfattning: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är en kort sammanfattning av de viktigaste villkoren i ditt avtal hos {{company_name}}. Det fullständiga avtalet och bekräftelsen kommer i två separata mejl. Avtal: {{contract_name}}. Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Önskat startdatum: {{start_date}}. Pris: {{price_summary}}. Villkor och information: {{legal_versions_summary}}. Frågor: {{support_email}}.$tpl$),
    ($tpl$contract.package_sent$tpl$, $tpl$Fullständigt avtal och villkor$tpl$, $tpl$Ditt avtal och dina villkor: {{contract_name}} ({{contract_number}})$tpl$,
     $tpl$<h2>Avtal: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är ditt fullständiga avtal hos {{company_name}}. Spara mejlet och filerna.</p><p>{{agreement_pdf_note}}</p><h2>Villkor och information</h2><p>{{legal_versions_summary}}</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
     $tpl$Avtal: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är ditt fullständiga avtal hos {{company_name}}. Spara mejlet och filerna. {{agreement_pdf_note}} Villkor och information: {{legal_versions_summary}}. Frågor: {{support_email}}.$tpl$)
 ) as d(template_key, name, subject, body_html, body_text)
on conflict (company_id, template_key, language) do nothing;

insert into public.email_event_rules (company_id, event_key, template_key, enabled, is_active)
select c.id, r.key, r.key, true, true
  from public.companies c
 cross join (values ('withdrawal.portal_late_notice'), ('contract.summary_sent'), ('contract.package_sent')) as r(key)
on conflict (company_id, event_key, template_key) do nothing;

commit;
