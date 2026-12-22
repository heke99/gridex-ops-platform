-- N11/N14 (samlad åtgärdsplan 2026-12-22): ny standardtext för beskeden före och efter bindningstiden.
-- Ellagen (1997:857) 9 kap. 18 b §: nytt pris, skäl, villkor och rätten att säga upp avtalet och hur;
-- EIFS 2024:2 3 kap. 8 §: en avtalssammanfattning skild från övrig text, en uppgift per rad.
-- Samma text som CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES i lib/email/contractRenewalEmails.ts.
-- En sparad bolagsrad ändras bara om den fortfarande är exakt den tidigare standardtexten
-- (20261222791000); en rad bolaget har ändrat lämnas orörd. Inga nya variabler används.
begin;
set local lock_timeout = '3s';

update public.company_email_templates t
   set name = $tpl$Information inför bindningstidens slut$tpl$,
       subject = $tpl$Bindningstiden för ditt elavtal hos {{company_name}} löper ut {{term_end_date}}$tpl$,
       body_html = $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p><h3>Pris och villkor efter bindningstiden</h3><p>{{price_after_term}}</p><p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p><h3>Din rätt att säga upp avtalet</h3><p>{{termination_text}}</p><h3>Om du inte gör något</h3><p>{{after_term_text}}</p><h3>Avtalssammanfattning</h3><p style="white-space:pre-line">{{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}},

Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut {{term_end_date}}. Här är vad det innebär för dig.

PRIS OCH VILLKOR EFTER BINDNINGSTIDEN
{{price_after_term}}
Avtalsform: {{contract_form_text}}
Bindningstid: {{binding_text}}
Uppsägningstid: {{notice_period_text}}

DIN RÄTT ATT SÄGA UPP AVTALET
{{termination_text}}

OM DU INTE GÖR NÅGOT
{{after_term_text}}

AVTALSSAMMANFATTNING
{{terms_summary_text}}

Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$,
       updated_at = now()
 where t.template_key = $tpl$contract.renewal_information$tpl$
   and t.language = 'sv'
   and t.name = $tpl$Information inför bindningstidens slut$tpl$
   and t.subject = $tpl$Bindningstiden för ditt elavtal hos {{company_name}} löper ut {{term_end_date}}$tpl$
   and t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut <strong>{{term_end_date}}</strong>. Här är vad det innebär för dig.</p><p><strong>Avtalsform:</strong> {{contract_form_text}}<br><strong>Bindningstid:</strong> {{binding_text}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}<br><strong>Pris efter bindningstiden:</strong> {{price_after_term}}</p><p><strong>Vad händer sedan?</strong> {{after_term_text}}</p><p>{{termination_text}}</p><p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$
   and t.body_text = $tpl$Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löper ut {{term_end_date}}. Avtalsform: {{contract_form_text}} Bindningstid: {{binding_text}} Uppsägningstid: {{notice_period_text}} Pris efter bindningstiden: {{price_after_term}} Vad händer sedan? {{after_term_text}} {{termination_text}} Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$;

update public.company_email_templates t
   set name = $tpl$Avtalet fortsätter efter bindningstiden$tpl$,
       subject = $tpl$Ditt elavtal {{contract_name}} hos {{company_name}} fortsätter att gälla$tpl$,
       body_html = $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}</p><p><strong>Pris:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p><h3>Så säger du upp avtalet</h3><p>{{termination_text}}</p><h3>Avtalssammanfattning</h3><p style="white-space:pre-line">{{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}},

Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}

Pris: {{price_after_term}}
Uppsägningstid: {{notice_period_text}}

SÅ SÄGER DU UPP AVTALET
{{termination_text}}

AVTALSSAMMANFATTNING
{{terms_summary_text}}

Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$,
       updated_at = now()
 where t.template_key = $tpl$contract.renewal_confirmation$tpl$
   and t.language = 'sv'
   and t.name = $tpl$Avtalet fortsätter efter bindningstiden$tpl$
   and t.subject = $tpl$Ditt elavtal {{contract_name}} hos {{company_name}} fortsätter att gälla$tpl$
   and t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}}</p><p><strong>Pris:</strong> {{price_after_term}}<br><strong>Uppsägningstid:</strong> {{notice_period_text}}</p><p>{{termination_text}}</p><p><strong>Sammanfattning av avtalets viktigaste villkor:</strong> {{terms_summary_text}}</p><p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>$tpl$
   and t.body_text = $tpl$Hej {{customer_name}}, bindningstiden för ditt elavtal {{contract_name}} ({{contract_number}}) hos {{company_name}} löpte ut {{term_end_date}}. {{after_term_text}} Pris: {{price_after_term}} Uppsägningstid: {{notice_period_text}} {{termination_text}} Sammanfattning av avtalets viktigaste villkor: {{terms_summary_text}} Har du frågor når du oss på {{customer_service_contact}}. Med vänlig hälsning, {{company_name}}$tpl$;

commit;
