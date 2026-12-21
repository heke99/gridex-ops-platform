-- QB23 (owner request 2026-12-20): renewal and end notices (12 kap. 11 och 15 §§ SFS 2026:1281).
-- Standardmallar per bolag för tre nya kundmejl: contract.renewal_information (före
-- bindningstidens slut för ett avtal som förlängs automatiskt), contract.term_end_reminder
-- (valfri påminnelse) och contract.renewal_confirmation (avtalet fortsätter efter
-- bindningstiden). Samma text som CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES i
-- lib/email/contractRenewalEmails.ts; ON CONFLICT DO NOTHING, så en mall eller regel som
-- bolaget redan har sparat, också en avstängd, skrivs aldrig över.
--
-- contract.end_information får ny standardtext med avtalsform, bindningstid, uppsägningstid
-- och pris efter avtalets slut. En sparad bolagsrad uppdateras bara om den fortfarande är
-- exakt den tidigare standardtexten (namn, ämne, html och text); en ändrad rad lämnas orörd.
begin;
set local lock_timeout = '3s';

insert into public.company_email_templates (company_id, template_key, name, subject, body_html, body_text, language, is_active)
select c.id, d.template_key, d.name, d.subject, d.body_html, d.body_text, 'sv', true
  from public.companies c
 cross join (values
    ($tpl$contract.renewal_information$tpl$, $tpl$Information inför bindningstidens slut$tpl$, $tpl$Bindningstiden för ditt elavtal hos {{company_name}} löper ut {{term_end_date}}$tpl$,
     $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p><p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}<br><strong>Pris efter bindningstiden:</strong> {{price_after_term}}</p><p><strong>Vad händer sedan?</strong> {{after_term_text}}</p><p>{{termination_text}}</p><p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
     $tpl$Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut {{term_end_date}}. Avtalsform: {{contract_form_text}} Bindningstid: {{binding_text}} Uppsägningstid: {{notice_period_text}} Pris efter bindningstiden: {{price_after_term}} Vad händer sedan? {{after_term_text}} {{termination_text}} Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$),
    ($tpl$contract.term_end_reminder$tpl$, $tpl$Påminnelse inför avtalets slut$tpl$, $tpl$Påminnelse om ditt elavtal {{contract_name}} hos {{company_name}}$tpl$,
     $tpl$<p>Hej {{customer_name}},</p><p>Vi påminner om att {{term_end_text}}</p><p><strong>Vad händer sedan?</strong> {{after_term_text}}</p><p><strong>Pris därefter:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p><p>{{termination_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
     $tpl$Hej {{customer_name}}, vi påminner om att {{term_end_text}} Vad händer sedan? {{after_term_text}} Pris därefter: {{price_after_term}} Uppsägningstid: {{notice_period_text}} {{termination_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$),
    ($tpl$contract.renewal_confirmation$tpl$, $tpl$Avtalet fortsätter efter bindningstiden$tpl$, $tpl$Ditt elavtal {{contract_name}} hos {{company_name}} fortsätter att gälla$tpl$,
     $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}</p><p><strong>Pris:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p><p>{{termination_text}}</p><p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
     $tpl$Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}} Pris: {{price_after_term}} Uppsägningstid: {{notice_period_text}} {{termination_text}} Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$)
 ) as d(template_key, name, subject, body_html, body_text)
on conflict (company_id, template_key, language) do nothing;

insert into public.email_event_rules (company_id, event_key, template_key, enabled, is_active)
select c.id, r.key, r.key, true, true
  from public.companies c
 cross join (values ('contract.renewal_information'), ('contract.term_end_reminder'), ('contract.renewal_confirmation')) as r(key)
on conflict (company_id, event_key, template_key) do nothing;

update public.company_email_templates t
   set name = $tpl$Information inför avtalets slut$tpl$,
       subject = $tpl$Ditt tidsbestämda elavtal hos {{company_name}} gäller till och med {{term_end_date}}$tpl$,
       body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt tidsbestämda elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} gäller till och med <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p><p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br><strong>Uppsägningstid efter avtalets slut:</strong> {{notice_period_text}}<br><strong>Pris efter avtalets slut:</strong> {{price_after_term}}</p><p><strong>Vad händer sedan?</strong> {{after_term_text}}</p><p>{{termination_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, ditt tidsbestämda elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} gäller till och med {{term_end_date}}. Avtalsform: {{contract_form_text}} Bindningstid: {{binding_text}} Uppsägningstid efter avtalets slut: {{notice_period_text}} Pris efter avtalets slut: {{price_after_term}} Vad händer sedan? {{after_term_text}} {{termination_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$,
       updated_at = now()
 where t.template_key = 'contract.end_information'
   and t.language = 'sv'
   and t.name = $tpl$Information inför avtalets slut$tpl$
   and t.subject = $tpl$Ditt elavtal hos {{company_name}} upphör {{contract_end_date}}$tpl$
   and t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt tidsbestämda elavtal hos {{company_name}} upphör <strong>{{contract_end_date}}</strong>.</p><p>Om du inte tecknar ett nytt avtal fortsätter leveransen enligt villkoren för avtalets upphörande, vanligtvis till ett tillsvidarepris som kan vara högre. Du kan välja ett nytt avtal hos oss i kundportalen: {{portal_url}}, eller hos en annan elleverantör.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$
   and t.body_text = $tpl$Hej {{customer_name}}, ditt tidsbestämda elavtal hos {{company_name}} upphör {{contract_end_date}}. Om du inte tecknar ett nytt avtal fortsätter leveransen enligt villkoren för avtalets upphörande, vanligtvis till ett tillsvidarepris som kan vara högre. Välj nytt avtal i kundportalen: {{portal_url}}, eller hos en annan elleverantör. Frågor: {{support_email}}.$tpl$;

commit;
