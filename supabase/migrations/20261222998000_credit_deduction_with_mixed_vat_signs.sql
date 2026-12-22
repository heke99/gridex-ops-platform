-- Avdrag av en kreditnota där en momssats har motsatt tecken (samlad åtgärdsplan avsnitt 4, efter 20261222965000).
--
-- En ersättning på en faktura är en rad med negativt belopp, ofta med 0 % moms. När fakturan krediteras återtas även den,
-- så kreditnotans rad för den momssatsen är positiv medan övriga är negativa. Tidigare drogs en sådan kreditnota aldrig av:
-- kunden blev utan pengarna. Nu dras kreditnotans netto av på nästa faktura, med varje momssats för sig:
--   * raderna som ökar skulden följer med hela på den första fakturan, så att nettot alltid stämmer;
--   * räcker inte fakturan delas de övriga raderna och resten följer med till nästa faktura, som förut;
--   * summan av avräkningarna per kreditnota och momssats kan aldrig bli större än kreditnotans egen rad.
-- En kreditnota med bara negativa rader ger samma avdrag som tidigare.
--
-- Funktionerna ändras med minsta möjliga hunk i den kropp som gäller när migreringen körs. Varje ankare måste finnas exakt
-- en gång, annars avbryts migreringen. Urvalet av kreditnotor (avtal, godkännande, miljö) rörs inte.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function pg_temp.gridex_mixed_sign_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'mixed_sign_credit_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'mixed_sign_credit_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'mixed_sign_credit_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

alter table gridex_invoice_groups.single_credit_allocations
  drop constraint single_credit_allocations_amount_ex_vat_check,
  drop constraint single_credit_allocations_vat_amount_check,
  drop constraint single_credit_allocations_amount,
  add constraint single_credit_allocations_amount check (amount_inc_vat = amount_ex_vat + vat_amount and (amount_ex_vat <> 0 or vat_amount <> 0));

-- Avräknat per kreditnota och momssats ligger alltid mellan noll och kreditnotans egen rad, oavsett tecken.
select pg_temp.gridex_mixed_sign_patch_v1('gridex_invoice_groups.single_credit_allocations_within_note_v1()',
  array[$r$    WHERE note_row.ex IS NULL OR used.ex < note_row.ex OR used.vat < note_row.vat
$r$],
  array[$r$    WHERE note_row.ex IS NULL
      OR used.ex NOT BETWEEN least(note_row.ex, 0) AND greatest(note_row.ex, 0)
      OR used.vat NOT BETWEEN least(note_row.vat, 0) AND greatest(note_row.vat, 0)
$r$]);

-- En kreditnota kan aldrig höja det kunden ska betala: dess avräkningar på en faktura är tillsammans ett avdrag.
create function gridex_invoice_groups.single_credit_allocations_reduce_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if (select sum(a.amount_inc_vat) from gridex_invoice_groups.single_credit_allocations a
      where (a.company_id, a.credit_note_id, a.target_invoice_id) = (new.company_id, new.credit_note_id, new.target_invoice_id)
        and a.released_at is null) >= 0 then
    raise exception 'credit_allocation_must_reduce_invoice' using errcode = '23514';
  end if;
  return null;
end;
$body$;
revoke all on function gridex_invoice_groups.single_credit_allocations_reduce_v1() from public, anon, authenticated, service_role;
create constraint trigger single_credit_allocations_reduce after insert or update on gridex_invoice_groups.single_credit_allocations
  deferrable initially deferred for each row execute function gridex_invoice_groups.single_credit_allocations_reduce_v1();

select pg_temp.gridex_mixed_sign_patch_v1('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)',
  array[
$r$r.vat - u.vat AS avail_vat,
      bool_and(r.ex + r.vat < 0) OVER (PARTITION BY nt.note_id) AS all_negative
$r$, $r$  ), open_rows AS (
    SELECT *, -(avail_ex + avail_vat) AS avail FROM note_rows
    WHERE all_negative AND avail_ex <= 0 AND avail_vat <= 0 AND avail_ex + avail_vat < 0
  ), ordered AS (
    SELECT *, sum(avail) OVER (ORDER BY issued_at, note_id, ordinal) - avail AS before FROM open_rows
  ), taken AS (
    SELECT *, least(avail, payable - before) AS take FROM ordered WHERE payable - before > 0
  ), split AS (
    SELECT *, CASE WHEN take = avail THEN avail_ex
      ELSE least(greatest(round(-take * avail_ex / (avail_ex + avail_vat), 2), avail_ex), 0) END AS ex0
    FROM taken
  ), rows_out AS (
    SELECT *,
      CASE WHEN -take - ex0 < avail_vat THEN -take - avail_vat ELSE ex0 END AS take_ex,
      CASE WHEN -take - ex0 < avail_vat THEN avail_vat ELSE -take - ex0 END AS take_vat
    FROM split
$r$],
  array[
$r$r.vat - u.vat AS avail_vat
$r$, $r$  ), open_rows AS (
    -- En rad kan delas mellan fakturor när den bara minskar skulden. Övriga (en återtagen ersättning) följer med hel, först.
    SELECT *, -(avail_ex + avail_vat) AS avail, avail_ex <= 0 AND avail_vat <= 0 AS divisible
    FROM note_rows WHERE avail_ex <> 0 OR avail_vat <> 0
  ), open_notes AS (
    -- Kreditnotan dras av med sitt netto, aldrig mer än det som är kvar att betala på fakturan.
    SELECT *, least(net, payable - sum(net) OVER (ORDER BY issued_at, note_id) + net) AS note_take
    FROM (SELECT note_id, issued_at, payable, sum(avail) AS net, coalesce(sum(avail) FILTER (WHERE NOT divisible), 0) AS whole
      FROM open_rows GROUP BY note_id, issued_at, payable) x
    WHERE net > 0
  ), ordered AS (
    SELECT o.*, n.note_take - n.whole AS budget,
      coalesce(sum(o.avail) FILTER (WHERE o.divisible) OVER (PARTITION BY o.note_id ORDER BY o.ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
    FROM open_rows o JOIN open_notes n ON n.note_id = o.note_id
    WHERE n.note_take > 0 AND n.note_take >= n.whole
  ), taken AS (
    SELECT *, CASE WHEN divisible THEN least(avail, budget - before) ELSE avail END AS take
    FROM ordered WHERE NOT divisible OR budget - before > 0
  ), split AS (
    SELECT *, CASE WHEN take = avail THEN avail_ex
      ELSE least(greatest(round(-take * avail_ex / (avail_ex + avail_vat), 2), avail_ex), 0) END AS ex0
    FROM taken
  ), rows_out AS (
    SELECT *,
      CASE WHEN divisible AND -take - ex0 < avail_vat THEN -take - avail_vat ELSE ex0 END AS take_ex,
      CASE WHEN divisible AND -take - ex0 < avail_vat THEN avail_vat ELSE -take - ex0 END AS take_vat
    FROM split
$r$]);

-- Fakturafil och samlingsfaktura avräknade bara minskande rader; den återtagna ersättningen måste med för att nettot ska stämma.
select pg_temp.gridex_mixed_sign_patch_v1(f.signature, array[$r$(r->>'amountExVat')::numeric + (r->>'vatAmount')::numeric < 0$r$],
  array[$r$((r->>'amountExVat')::numeric <> 0 OR (r->>'vatAmount')::numeric <> 0)$r$])
  from (values ('gridex_invoice_groups.allocate_invoice_file_credit_v2()'),
               ('gridex_invoice_groups.deduct_credits_on_group_invoice_v1(uuid,uuid)')) f(signature);

drop function pg_temp.gridex_mixed_sign_patch_v1(text, text[], text[]);

commit;
