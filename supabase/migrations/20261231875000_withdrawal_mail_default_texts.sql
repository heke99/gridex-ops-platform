-- Kundtexter i lagrade standardmallar (lag 2005:59 2 kap. 2 a, 4, 10 a och 12 §§).
-- Framåtmigrering. Bara en rad som fortfarande är exakt en tidigare standardtext
-- får den nya; bolagens egna texter ändras inte. Mejlets bilaga har alltid den
-- fullständiga ångerinformationen, blanketten och länken, även med egen mall.
--
-- ORDNING: körs när koden som känner till {{withdrawal_url}} är i drift. Äldre kod
-- avvisar en mall med en okänd variabel.
set lock_timeout = '5s';
set statement_timeout = '60s';

update public.company_email_templates t
   set body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}. Du behöver inte ange något skäl.</p><p>Du kan ångra avtalet på webben utan att logga in: <a href="{{withdrawal_url}}">Ångra avtalet här</a>. Då får du ett kvitto med tidpunkten. Funktionen finns också på Mina sidor under Mina avtal.</p><p>Du kan också lämna eller skicka ett tydligt meddelande till oss. Använd gärna ångerblanketten, men du måste inte göra det. Fullständig information om ångerrätten och ångerblanketten bifogas som PDF. Spara filen.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}. Du behöver inte ange något skäl. Du kan ångra avtalet på webben utan att logga in, med funktionen Ångra avtalet här: {{withdrawal_url}} Då får du ett kvitto med tidpunkten. Funktionen finns också på Mina sidor under Mina avtal. Du kan också lämna eller skicka ett tydligt meddelande till oss. Fullständig information om ångerrätten och ångerblanketten bifogas som PDF. Spara filen. Frågor: {{support_email}}.$tpl$,
       updated_at = now()
 where t.template_key = 'contract.cooling_off_sent'
   and ((t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$ and t.body_text is not distinct from $tpl$Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}.$tpl$)
     or (t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Ångerfristen gäller till {{cancellation_deadline}}.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$ and t.body_text is not distinct from $tpl$Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Ångerfristen gäller till {{cancellation_deadline}}.$tpl$)
     or (t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om ångerrätten för ditt avtal hos {{company_name}}.</p><p>Ångerfristen gäller till {{cancellation_deadline}}.</p><p>Frågor: {{support_email}}.</p>$tpl$ and t.body_text is not distinct from $tpl$Hej {{customer_name}}, ångerfristen för ditt avtal hos {{company_name}} gäller till {{cancellation_deadline}}.$tpl$));

-- Mejlet om en för sen ånger påstod att 14 dagar alltid är slutet på rätten. Det
-- skickas nu bara när det är visat att rätten har upphört och anger den dagen.
update public.company_email_templates t
   set name = $tpl$Ångerrätten har upphört$tpl$,
       subject = $tpl$Om din ånger av avtalet hos {{company_name}}$tpl$,
       body_html = $tpl$<p>Hej {{customer_name}},</p><p>Vi har sett att du försökte ångra avtalet {{contract_name}}, som du tecknade {{signed_at}}. Rätten att ångra avtalet gällde till och med {{cancellation_deadline}}, så din ånger har inte registrerats.</p><p>Vill du avsluta avtalet, har du frågor eller anser du att du inte har fått information om ångerrätten? Kontakta vår kundtjänst: {{customer_service_contact}}.</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, vi har sett att du försökte ångra avtalet {{contract_name}}, som du tecknade {{signed_at}}. Rätten att ångra avtalet gällde till och med {{cancellation_deadline}}, så din ånger har inte registrerats. Vill du avsluta avtalet, har du frågor eller anser du att du inte har fått information om ångerrätten? Kontakta vår kundtjänst: {{customer_service_contact}}.$tpl$,
       updated_at = now()
 where t.template_key = 'withdrawal.portal_late_notice'
   and t.subject = $tpl$Ångerfristen för ditt avtal hos {{company_name}} har gått ut$tpl$
   and t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Vi har sett att du försökte ångra avtalet {{contract_name}} i kundportalen. Ångerfristen är 14 dagar från den dag du tecknade avtalet ({{signed_at}}) och gick ut {{cancellation_deadline}}. Avtalet kan därför inte ångras i kundportalen.</p><p>Vill du avsluta avtalet eller har du frågor, kontakta vår kundtjänst: {{customer_service_contact}}.</p>$tpl$
   and t.body_text is not distinct from $tpl$Hej {{customer_name}}, vi har sett att du försökte ångra avtalet {{contract_name}} i kundportalen. Ångerfristen är 14 dagar från den dag du tecknade avtalet ({{signed_at}}) och gick ut {{cancellation_deadline}}. Avtalet kan därför inte ångras i kundportalen. Vill du avsluta avtalet eller har du frågor, kontakta vår kundtjänst: {{customer_service_contact}}.$tpl$;
