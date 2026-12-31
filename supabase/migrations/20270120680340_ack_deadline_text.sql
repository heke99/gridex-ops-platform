-- Ändra bara texten i nya aviseringar. Svarstyp, nyckel, tidsfrist och ansvarig är oförändrade.
begin;
set local lock_timeout='5s';
do $patch$
declare
  body text := pg_get_functiondef('public.gridex_notify_ediel_ack_deadline_v1()'::regprocedure);
  old_title constant text := $s$CASE WHEN v_expired THEN 'Svarstiden har passerat: ' ELSE 'Svarstiden hotas: ' END || v_answer || ' är inte sänd'$s$;
  old_description constant text := $s$'Svaret på ' || concat_ws(' ', v_message.message_family, v_message.message_code) || ' ska vara sänt senast '$s$;
begin
  if position(old_title in body)=0 or position(old_description in body)=0 then
    raise exception 'ack_deadline_text_source_changed';
  end if;
  body := replace(body,old_title,$s$CASE WHEN v_expired THEN 'Svarstiden har gått ut. ' ELSE 'Svarstiden går snart ut. ' END
      || CASE WHEN v_answer = 'APERAK' THEN 'Beskedet om meddelandets innehåll har inte skickats' ELSE 'Mottagningskvittot har inte skickats' END$s$);
  body := replace(body,old_description,$s$CASE WHEN v_message.message_family = 'UTILTS' THEN 'Svaret på mätvärdesmeddelandet' ELSE 'Svaret' END || ' ska skickas senast '$s$);
  execute body;
end
$patch$;
commit;
