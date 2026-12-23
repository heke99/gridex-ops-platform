-- QB23 (avtalsmallar-plan avsnitt 7): personal kan skicka kunden en kopia av det
-- arkiverade signerade avtalet, och en signerad PDF som personal laddar upp
-- mejlas till kunden en gång. Kopian är ett eget kundmejl, contract.copy_sent,
-- med exakt de arkiverade byten som bilaga.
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
    ($tpl$contract.copy_sent$tpl$, $tpl$Kopia av signerat avtal$tpl$, $tpl$Kopia av ditt signerade avtal {{contract_name}} ({{contract_number}})$tpl$,
     $tpl$<h2>Kopia av signerat avtal: {{contract_name}} ({{contract_number}})</h2><p>Hej {{customer_name}},</p><p>Här är en kopia av ditt signerade avtal hos {{company_name}}. Det signerade avtalet är samma fil som vi har arkiverat.</p><p>{{agreement_pdf_note}}</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
     $tpl$Kopia av signerat avtal: {{contract_name}} ({{contract_number}}). Hej {{customer_name}}, här är en kopia av ditt signerade avtal hos {{company_name}}. Det signerade avtalet är samma fil som vi har arkiverat. {{agreement_pdf_note}} Frågor: {{support_email}}.$tpl$)
 ) as d(template_key, name, subject, body_html, body_text)
on conflict (company_id, template_key, language) do nothing;

insert into public.email_event_rules (company_id, event_key, template_key, enabled, is_active)
select c.id, r.key, r.key, true, true
  from public.companies c
 cross join (values ('contract.copy_sent')) as r(key)
on conflict (company_id, event_key, template_key) do nothing;

commit;
